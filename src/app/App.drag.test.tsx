/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { __setBackend } from "@/ipc/client";
import { createMockBackend } from "@/ipc/backend-mock";
import type { RowDto } from "@/ipc/types";
import type { TrackDrag, TrackTableProps } from "@/views/browser/TrackTable";
import type { PlayerProps } from "@/views/player/Player";

let payload: TrackDrag;
let manual: RowDto;
vi.mock("@/views/browser/TrackTable", () => ({
  TrackTable: ({ onDragTracks, onLoadTrack }: TrackTableProps) => <>
    <button onClick={() => onDragTracks?.(payload)}>Drag selection</button>
    <button onClick={() => onLoadTrack?.("a", manual)}>Load another track</button>
  </>,
}));
vi.mock("@/views/player/Player", () => ({
  Player: ({ deck = "a", track, onDropTrack, onEject }: PlayerProps) => <div data-deck={deck} data-track={track?.id ?? ""}>
    <button onClick={onDropTrack}>Drop on {deck}</button>
    <button onClick={onEject}>Eject {deck}</button>
  </div>,
}));
vi.mock("@/views/statusbar/LinkDeckStrip", () => ({
  LinkDeckStrip: ({ onDropToPlayer }: { onDropToPlayer: (player: number) => void }) =>
    <button onClick={() => onDropToPlayer(1)}>Drop on LINK</button>,
}));
vi.mock("@/views/tree/TreeView", () => ({ TreeView: () => null }));
vi.mock("@/views/topbar/TopBar", () => ({ ConnectedTopBar: () => null }));
vi.mock("@/views/statusbar/StatusBar", () => ({ StatusBar: () => null }));
vi.mock("@/views/browser/RightRail", () => ({ RightRail: () => null }));
vi.mock("@/views/player/MixerStrip", () => ({ MixerStrip: () => null }));
vi.mock("@/views/topbar/AppCost", () => ({ AppCost: () => null }));

import { App } from "./App";

let host: HTMLDivElement;
let root: Root;
let first: RowDto;
let grabbed: RowDto;
let resolve: (row: RowDto | undefined) => void;
const loadOnLink = vi.fn().mockResolvedValue(undefined);

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  loadOnLink.mockClear();
  const backend = createMockBackend({ trackCount: 3, latencyMs: 0 });
  const view = await backend.openView({ source: { kind: "collection" }, sort: "trackNo", descending: false, query: "" });
  const rows = await backend.fetchRows(view.viewId, 0, 3, []);
  first = rows[0]!; grabbed = rows[1]!; manual = rows[2]!;
  const pending = new Promise<RowDto | undefined>(done => { resolve = done; });
  payload = { ids: [grabbed.id, first.id], row: grabbed, resolveRow: () => pending };
  __setBackend({ ...backend, loadTrackOnLink: loadOnLink });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<App />); await Promise.resolve(); });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  __setBackend(null);
  localStorage.clear();
});

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label);
  expect(button).toBeDefined();
  await act(async () => { button!.click(); await Promise.resolve(); });
}
const deck = () => host.querySelector('[data-deck="a"]')?.getAttribute("data-track");

it("waits for the first selected row before loading a fast drop", async () => {
  await click("Drag selection");
  await click("Drop on a");
  expect(deck()).toBe("");
  await act(async () => { resolve(first); await Promise.resolve(); });
  expect(deck()).toBe(first.id);
});

it("sends the resolved first row to LINK instead of the grabbed row", async () => {
  await click("Drag selection");
  await click("Drop on LINK");
  expect(loadOnLink).not.toHaveBeenCalled();
  await act(async () => { resolve(first); await Promise.resolve(); });
  expect(loadOnLink).toHaveBeenCalledWith(1, first.id);
});

it("does not let a slow drop replace a later manually loaded track", async () => {
  await click("Drag selection");
  await click("Drop on a");
  await click("Load another track");
  expect(deck()).toBe(manual.id);
  await act(async () => { resolve(first); await Promise.resolve(); });
  expect(deck()).toBe(manual.id);
});

it("does not load a pending drop after the deck is ejected", async () => {
  await click("Drag selection");
  await click("Drop on a");
  await click("Eject a");
  await act(async () => { resolve(first); await Promise.resolve(); });
  expect(deck()).toBe("");
});

it("does not let a slow LINK drop replace a newer drop", async () => {
  await click("Drag selection");
  await click("Drop on LINK");
  payload = { ids: [manual.id], row: manual };
  await click("Drag selection");
  await click("Drop on LINK");
  await act(async () => { resolve(first); await Promise.resolve(); });
  expect(loadOnLink.mock.calls).toEqual([[1, manual.id]]);
});
