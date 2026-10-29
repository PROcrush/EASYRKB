/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Localization } from ".";
import { DEFAULT_PREFERENCES, savePreferences } from "@/lib/preferences";
import chinese from "../../public/locales/zh-CN.json";

let root: Root;
let host: HTMLDivElement;

const settle = async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  savePreferences({ ...DEFAULT_PREFERENCES, view: { ...DEFAULT_PREFERENCES.view, locale: "zh-CN" } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(chinese) }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Chinese localization", () => {
  it("translates controls and their labels but preserves user metadata and native language names", async () => {
    act(() => root.render(<Localization>
      <button title="Beat grid" aria-label="Beat grid" aria-valuetext="Both decks" aria-description="Edit the beat grid">Beat grid</button>
      <span data-i18n-ignore><span title="Collection" aria-label="Collection">Collection</span></span>
    </Localization>));
    await settle();
    expect(host.querySelector("button")?.textContent).toBe("节拍网格");
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("节拍网格");
    expect(host.querySelector("button")?.getAttribute("aria-valuetext")).toBe("两个播放器");
    expect(host.querySelector("button")?.getAttribute("aria-description")).toBe("编辑节拍网格");
    const metadata = host.querySelector("[data-i18n-ignore] span");
    expect(metadata?.textContent).toBe("Collection");
    expect(metadata?.getAttribute("title")).toBe("Collection");
    expect(metadata?.getAttribute("aria-label")).toBe("Collection");
  });

  it("restores English when switching language without changing a matching track title", async () => {
    act(() => root.render(<Localization>
      <button title="Collection">Collection</button><span data-i18n-ignore>Collection</span>
    </Localization>));
    await settle();
    expect(host.querySelector("button")?.textContent).toBe("收藏夹");
    act(() => {
      savePreferences(DEFAULT_PREFERENCES);
      window.dispatchEvent(new Event("rbl-preferences"));
    });
    await settle();
    expect(host.querySelector("button")?.textContent).toBe("Collection");
    expect(host.querySelector("[data-i18n-ignore]")?.textContent).toBe("Collection");
    const walk = vi.spyOn(document, "createTreeWalker");
    host.append(document.createTextNode("Collection"));
    await settle();
    expect(walk).not.toHaveBeenCalled();
    // Reuse the same text node and element: old source caches must not undo
    // changes made while English had no mutation observer.
    const button = host.querySelector("button")!;
    button.firstChild!.textContent = "Beat grid";
    button.title = "Beat grid";
    act(() => {
      savePreferences({ ...DEFAULT_PREFERENCES, view: { ...DEFAULT_PREFERENCES.view, locale: "zh-CN" } });
      window.dispatchEvent(new Event("rbl-preferences"));
    });
    await settle();
    expect(button.textContent).toBe("节拍网格");
    expect(button.title).toBe("节拍网格");
    expect(host.querySelector("[data-i18n-ignore]")?.textContent).toBe("Collection");
  });

  it("does not scan dynamic DOM in an English profile", async () => {
    savePreferences(DEFAULT_PREFERENCES);
    act(() => root.render(<Localization><button>Collection</button></Localization>));
    await settle();
    const walk = vi.spyOn(document, "createTreeWalker");
    const button = host.querySelector("button")!;
    button.textContent = "Beat grid";
    button.setAttribute("title", "Beat grid");
    host.append(document.createTextNode("Collection"));
    await settle();
    expect(walk).not.toHaveBeenCalled();
    expect(button.textContent).toBe("Beat grid");
    expect(button.title).toBe("Beat grid");
  });

  it("translates newly added controls while pruning protected metadata descendants", async () => {
    act(() => root.render(<Localization><div /></Localization>));
    await settle();
    const added = document.createElement("div");
    added.innerHTML = '<button title="Beat grid">Collection</button><div data-i18n-ignore><span><button title="Beat grid">Collection</button></span></div>';
    const protectedButton = added.querySelector("[data-i18n-ignore] button")!;
    const closest = vi.spyOn(protectedButton, "closest");
    host.append(added);
    await settle();
    expect(added.querySelector("button")?.textContent).toBe("收藏夹");
    expect(added.querySelector("button")?.title).toBe("节拍网格");
    expect(protectedButton.textContent).toBe("Collection");
    expect(protectedButton.getAttribute("title")).toBe("Beat grid");
    expect(closest).not.toHaveBeenCalled();
  });

  it("skips text, attribute and child mutations below an ignored ancestor", async () => {
    act(() => root.render(<Localization>
      <div data-i18n-ignore><section><button title="Collection">Collection</button></section></div>
    </Localization>));
    await settle();
    const walk = vi.spyOn(document, "createTreeWalker");
    const button = host.querySelector("button")!;
    button.firstChild!.textContent = "Beat grid";
    button.setAttribute("title", "Beat grid");
    const added = document.createElement("span");
    added.textContent = "Collection";
    host.querySelector("section")!.append(added);
    await settle();
    expect(button.textContent).toBe("Beat grid");
    expect(button.title).toBe("Beat grid");
    expect(added.textContent).toBe("Collection");
    expect(walk).not.toHaveBeenCalled();
  });
});
