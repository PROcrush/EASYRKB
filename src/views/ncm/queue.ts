import type { NcmConverted } from "@/ipc/types";
import { errorMessage } from "@/lib/errorMessage";

export type NcmItem = { source: string; status: "pending" | "converting" | "success" | "failed"; output?: string; error?: string };
export interface NcmSnapshot {
  sources: readonly string[];
  succeeded: number;
  failed: number;
  busy: boolean;
  stopping: boolean;
  revision: number;
}

/** Item changes are O(1); subscribers render only the visible queue window. */
export class NcmQueue {
  private items = new Map<string, NcmItem>();
  private listeners = new Set<() => void>();
  private state: NcmSnapshot = { sources: [], succeeded: 0, failed: 0, busy: false, stopping: false, revision: 0 };
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.state;
  getItem = (source: string) => this.items.get(source);
  private publish(change: Partial<NcmSnapshot>) {
    this.state = { ...this.state, ...change, revision: this.state.revision + 1 };
    this.listeners.forEach(listener => listener());
  }
  add(paths: readonly string[]) {
    if (this.state.busy) return;
    const added: string[] = [];
    for (const source of paths) {
      if (this.items.has(source) || !/\.ncm$/i.test(source)) continue;
      this.items.set(source, { source, status: "pending" });
      added.push(source);
    }
    if (added.length) this.publish({ sources: [...this.state.sources, ...added] });
  }
  clear() {
    if (this.state.busy) return;
    this.items.clear();
    this.publish({ sources: [], succeeded: 0, failed: 0 });
  }
  stop = () => { if (this.state.busy) this.publish({ stopping: true }); };
  outputs() { return [...this.items.values()].flatMap(item => item.output ? [item.output] : []); }
  async run(directory: string, convert: (source: string, directory: string) => Promise<NcmConverted>) {
    if (this.state.busy || !directory) return;
    this.publish({ busy: true, stopping: false });
    try {
      for (const source of this.state.sources) {
        if (this.state.stopping) break;
        const previous = this.items.get(source);
        if (!previous || previous.status === "success") continue;
        this.items.set(source, { source, status: "converting" });
        this.publish({ failed: this.state.failed - Number(previous.status === "failed") });
        try {
          const result = await convert(source, directory);
          this.items.set(source, { source, status: "success", output: result.outputPath });
          this.publish({ succeeded: this.state.succeeded + 1 });
        } catch (error) {
          this.items.set(source, { source, status: "failed", error: errorMessage(error) });
          this.publish({ failed: this.state.failed + 1 });
        }
      }
    } finally { this.publish({ busy: false, stopping: false }); }
  }
}
