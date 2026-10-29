/** @vitest-environment jsdom */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchField } from "./SearchField";

let host: HTMLDivElement;
let root: Root;
let change: ReturnType<typeof vi.fn>;
let external: (value: string) => void;
const options = [{ value: "all", label: "All" }];

function Probe() {
  const [value, setValue] = useState("");
  external = setValue;
  return <SearchField value={value} onChange={next => { change(next); setValue(next); }} scope="all"
    onScopeChange={() => {}} options={options} label="Search" scopeLabel="Scope" />;
}

const input = () => host.querySelector("input")!;
const type = (value: string) => { act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
  input().dispatchEvent(new Event("input", { bubbles: true }));
}); };
const advance = (ms: number) => { act(() => { vi.advanceTimersByTime(ms); }); };

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  change = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Probe />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows typing immediately and submits only the final consecutive query", () => {
  type("j"); advance(50); type("jay"); advance(50); type("jay chou");
  expect(input().value).toBe("jay chou");
  expect(change).not.toHaveBeenCalled();
  advance(150);
  expect(change.mock.calls).toEqual([["jay chou"]]);
});

it("does not submit IME intermediate text or clear it on IME Escape", () => {
  act(() => { input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  type("zhou"); advance(500);
  act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })); });
  expect(input().value).toBe("zhou");
  expect(change).not.toHaveBeenCalled();
  type("周");
  act(() => { input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "周" })); });
  advance(150);
  expect(change.mock.calls).toEqual([["周"]]);
});

it("external changes replace a pending draft and cancel its query", () => {
  type("pending");
  act(() => external("other playlist"));
  expect(input().value).toBe("other playlist");
  advance(500);
  expect(change).not.toHaveBeenCalled();
});

it("Enter submits immediately and Escape cancels a pending query", () => {
  type("first");
  act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(change.mock.calls).toEqual([["first"]]);
  type("second");
  act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(input().value).toBe("");
  advance(500);
  expect(change.mock.calls).toEqual([["first"], [""]]);
});

it("does not submit a delayed query after unmount", () => {
  type("pending");
  act(() => root.render(null));
  advance(500);
  expect(change).not.toHaveBeenCalled();
});
