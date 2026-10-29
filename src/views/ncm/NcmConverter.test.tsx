/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NcmConverter } from "./NcmConverter";
import { Localization } from "@/i18n";
import { DEFAULT_PREFERENCES, savePreferences } from "@/lib/preferences";
import chinese from "../../../public/locales/zh-CN.json";

const backend = vi.hoisted(() => ({ ncmSelectFiles: vi.fn(), ncmSelectOutput: vi.fn(), ncmConvertFile: vi.fn(), ncmOpenOutput: vi.fn() }));
vi.mock("@/ipc/client", () => ({ getBackend: () => Promise.resolve(backend) }));
let host: HTMLDivElement;
let root: Root;
const close = vi.fn();
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  vi.resetAllMocks();
  backend.ncmSelectFiles.mockResolvedValue(["/music/one.ncm", "/music/broken.ncm", "/music/one.ncm", "/music/other.mp3"]);
  backend.ncmSelectOutput.mockResolvedValue("/converted");
  backend.ncmConvertFile.mockImplementation((source: string) => {
    if (source.includes("broken")) return Promise.reject(new Error("The NCM file is damaged or incomplete."));
    return Promise.resolve({ outputPath: source.replace("/music/", "/converted/").replace(/ncm$/i, "flac"), format: "flac", bytes: 1234 });
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); });
function button(text: string) { return [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!; }
async function click(text: string) { await act(async () => { button(text).click(); await Promise.resolve(); }); }
function render() { act(() => root.render(<NcmConverter onClose={close} />)); }

it("requires files and an output folder, deduplicates selection, and preserves cancelled picks", async () => {
  render(); expect(button("Start conversion").disabled).toBe(true);
  await click("Add NCM files");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(button("Start conversion").disabled).toBe(true);
  await click("Choose output folder");
  expect(button("Start conversion").disabled).toBe(false);
  backend.ncmSelectFiles.mockResolvedValue(null); backend.ncmSelectOutput.mockResolvedValue(null);
  await click("Add NCM files"); await click("Choose output folder");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(host.querySelector("input")?.value).toBe("/converted");
});

it("continues past a failed file and only retries unfinished files", async () => {
  backend.ncmSelectFiles.mockResolvedValue(["/music/broken.ncm", "/music/one.ncm"]);
  render(); await click("Add NCM files"); await click("Choose output folder"); await click("Start conversion");
  expect(backend.ncmConvertFile.mock.calls).toEqual([["/music/broken.ncm", "/converted"], ["/music/one.ncm", "/converted"]]);
  expect(host.querySelector('[data-status="failed"]')?.textContent).toContain("damaged or incomplete");
  expect(host.querySelector('[data-status="success"]')?.textContent).toContain("one.flac");
  backend.ncmConvertFile.mockResolvedValue({ outputPath: "/converted/broken.mp3", format: "mp3", bytes: 123 });
  await click("Retry unfinished files");
  expect(backend.ncmConvertFile).toHaveBeenCalledTimes(3);
  expect(host.querySelectorAll('[data-status="success"]')).toHaveLength(2);
  expect(button("Start conversion").disabled).toBe(true);
  await click("Open output folder"); expect(backend.ncmOpenOutput).toHaveBeenCalledWith("/converted");
});

it("keeps converting while hidden, restores the queue, and stops after the current file", async () => {
  let finish: (value: { outputPath: string }) => void = () => {};
  backend.ncmConvertFile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(); await click("Add NCM files"); await click("Choose output folder");
  await click("Start conversion");
  await click("Run in background");
  expect(close).toHaveBeenCalledTimes(1);
  act(() => root.render(<NcmConverter open={false} onClose={close} />));
  expect(backend.ncmConvertFile).toHaveBeenCalledTimes(1);
  act(() => root.render(<NcmConverter open onClose={close} />));
  expect(host.querySelector('[data-status="converting"]')).not.toBeNull();
  await click("Stop after current file");
  await act(async () => { finish({ outputPath: "/converted/one.flac" }); await Promise.resolve(); });
  expect(backend.ncmConvertFile).toHaveBeenCalledTimes(1);
  expect(host.querySelectorAll('[data-status="pending"]')).toHaveLength(1);
  expect(button("Close").disabled).toBe(false);
  await click("Close"); expect(close).toHaveBeenCalledTimes(2);
});

it("imports only converted outputs and respects library protection", async () => {
  const onImport = vi.fn().mockResolvedValue({ imported: 1, skipped: [], existing: [], tracks: ["1"] });
  act(() => root.render(<NcmConverter onClose={close} onImport={onImport} />));
  await click("Add NCM files"); await click("Choose output folder"); await click("Start conversion");
  await click("Import converted files");
  expect(onImport).toHaveBeenCalledWith(["/converted/one.flac"]);
  expect(host.textContent).toContain("Imported 1 files · 0 already in library · 0 skipped");
  expect(button("Import converted files").disabled).toBe(true);
  act(() => root.render(<NcmConverter onClose={close} onImport={onImport} readOnly />));
  expect(button("Import converted files").disabled).toBe(true);
});

it("shows an import failure in the dialog and allows retry", async () => {
  const onImport = vi.fn().mockRejectedValue(new Error("The library is read-only."));
  act(() => root.render(<NcmConverter onClose={close} onImport={onImport} />));
  await click("Add NCM files"); await click("Choose output folder"); await click("Start conversion");
  await click("Import converted files");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("The library is read-only.");
  expect(button("Import converted files").disabled).toBe(false);
});

it.each([
  { name: "some", imported: 1, skipped: ["/converted/two.flac: permission denied"] },
  { name: "all", imported: 0, skipped: ["/converted/one.flac: file missing", "/converted/two.flac: permission denied"] },
])("shows paths and reasons in collapsed details when $name files are skipped, and permits retry", async ({ imported, skipped }) => {
  backend.ncmSelectFiles.mockResolvedValue(["/music/one.ncm", "/music/two.ncm"]);
  const onImport = vi.fn().mockResolvedValue({
    imported, skipped, existing: [], tracks: imported ? [{ id: "1", title: "one" }] : [],
  });
  act(() => root.render(<NcmConverter onClose={close} onImport={onImport} />));
  await click("Add NCM files"); await click("Choose output folder"); await click("Start conversion");
  await click("Import converted files");
  expect(host.textContent).toContain(`Imported ${imported} files · 0 already in library · ${skipped.length} skipped`);
  const details = host.querySelector("details")!;
  expect(details.open).toBe(false);
  expect(details.querySelector("summary")?.textContent).toBe(`Skipped files (${skipped.length})`);
  act(() => details.querySelector("summary")!.click());
  expect(details.open).toBe(true);
  expect(details.querySelector("pre")?.textContent).toBe(skipped.join("\n"));
  expect(button("Import converted files").disabled).toBe(false);

  onImport.mockResolvedValue({ imported: skipped.length, skipped: [], existing: imported ? [{ id: "1", title: "one" }] : [], tracks: [] });
  await click("Import converted files");
  expect(onImport).toHaveBeenLastCalledWith(["/converted/one.flac", "/converted/two.flac"]);
  expect(host.querySelector("details")).toBeNull();
  expect(button("Import converted files").disabled).toBe(true);
});

it("renders a bounded window for thousands of files", async () => {
  backend.ncmSelectFiles.mockResolvedValue(Array.from({ length: 5000 }, (_, i) => "/music/" + i + ".ncm"));
  render(); await click("Add NCM files");
  expect(host.textContent).toContain("5000 files selected");
  expect(host.querySelectorAll("tr[data-status]").length).toBeLessThanOrEqual(20);
  const scroller = host.querySelector("table")!.parentElement!;
  act(() => { scroller.scrollTop = 66 * 4900; scroller.dispatchEvent(new Event("scroll", { bubbles: true })); });
  expect(host.textContent).toContain("4900.ncm");
  expect(host.querySelectorAll("tr[data-status]").length).toBeLessThanOrEqual(20);
});

it("shows the conversion workflow and backend errors in Simplified Chinese", async () => {
  savePreferences({ ...DEFAULT_PREFERENCES, view: { ...DEFAULT_PREFERENCES.view, locale: "zh-CN" } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(chinese) }));
  await act(async () => { root.render(<Localization><NcmConverter onClose={close} /></Localization>); await Promise.resolve(); });
  expect(host.querySelector("dialog")?.getAttribute("aria-label")).toBe("NCM 格式转换");
  await click("添加 NCM 文件"); await click("选择输出文件夹"); await click("开始转换");
  expect(host.textContent).toContain("NCM 文件已损坏或不完整。");
  expect(host.textContent).toContain("成功 1 个 · 失败 1 个 · 共 2 个");
});
