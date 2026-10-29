import { expect, it, vi } from "vitest";
import { NcmQueue } from "./queue";
import type { NcmConverted } from "@/ipc/types";

it("coalesces concurrent starts and stops before the next file", async () => {
  const queue = new NcmQueue();
  queue.add(["/one.ncm", "/two.ncm"]);
  let finish!: (result: NcmConverted) => void;
  const convert = vi.fn(() => new Promise<NcmConverted>(resolve => { finish = resolve; }));
  const first = queue.run("/out", convert);
  await queue.run("/out", convert);
  expect(convert).toHaveBeenCalledTimes(1);
  queue.stop();
  finish({ outputPath: "/out/one.flac", format: "flac", bytes: 100 });
  await first;
  expect(convert).toHaveBeenCalledTimes(1);
  expect(queue.getSnapshot()).toMatchObject({ busy: false, succeeded: 1, failed: 0 });
  expect(queue.getItem("/two.ncm")?.status).toBe("pending");
});
