import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getBackend } from "@/ipc/client";
import type { ImportReport } from "@/ipc/types";
import { useTranslation } from "@/i18n";
import { errorMessage } from "@/lib/errorMessage";
import { NcmQueue, type NcmSnapshot } from "./queue";
import styles from "./NcmConverter.module.css";

const filename = (path: string) => path.split(/[/\\]/).pop() ?? path;
const ROW_HEIGHT = 66;
const WINDOW_ROWS = 20;

export function NcmConverter({ open = true, onClose, onProgress, onImport, readOnly = false }: {
  open?: boolean;
  onClose: () => void;
  onProgress?: (progress: NcmSnapshot) => void;
  onImport?: (paths: string[]) => Promise<ImportReport>;
  readOnly?: boolean;
}) {
  const t = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [queue] = useState(() => new NcmQueue());
  const progress = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  const { sources, succeeded, failed, busy, stopping } = progress;
  const [directory, setDirectory] = useState("");
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [importResult, setImportResult] = useState<ImportReport | null>(null);
  const [first, setFirst] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; queue.stop(); };
  }, [queue]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);
  useEffect(() => { onProgress?.(progress); }, [onProgress, progress]);
  const choose = async (kind: "files" | "directory") => {
    setPicking(true); setError(""); setImportResult(null);
    try {
      const backend = await getBackend();
      if (kind === "files") {
        const paths = await backend.ncmSelectFiles();
        if (paths && alive.current) queue.add(paths);
      } else {
        const path = await backend.ncmSelectOutput();
        if (path && alive.current) setDirectory(path);
      }
    } catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally { if (alive.current) setPicking(false); }
  };
  const convert = async () => {
    setError(""); setImportResult(null);
    // The queue acquires its busy flag synchronously, before loading the bridge.
    await queue.run(directory, async (source, output) => (await getBackend()).ncmConvertFile(source, output));
  };
  const openOutput = async () => {
    try { await (await getBackend()).ncmOpenOutput(directory); }
    catch (e) { if (alive.current) setError(errorMessage(e)); }
  };
  const importOutput = async () => {
    if (!onImport || readOnly || busy || importing) return;
    setImporting(true); setError(""); setImportResult(null);
    try { const result = await onImport(queue.outputs()); if (alive.current) setImportResult(result); }
    catch (e) { if (alive.current) setError(errorMessage(e)); }
    finally { if (alive.current) setImporting(false); }
  };
  const disabled = busy || picking || importing;
  const labels = { pending: "Waiting", converting: "Converting…", success: "Converted", failed: "Conversion failed" };
  const start = Math.min(first, Math.max(0, sources.length - 1));
  const end = Math.min(sources.length, start + WINDOW_ROWS);
  return <dialog ref={dialog} className={styles.dialog} aria-label={t("NCM format conversion")}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); if (!picking) onClose(); }}>
    <header className={styles.header}>
      <div><span className={styles.badge}>NCM → MP3 / FLAC</span><h2>{t("NCM format conversion")}</h2></div>
      <button type="button" disabled={picking} onClick={onClose}>{t(busy ? "Run in background" : "Close")}</button>
    </header>
    <p className={styles.description}>{t("Convert local NetEase Cloud Music NCM files to their original MP3 or FLAC audio without re-encoding. Everything is processed on this computer.")}</p>
    <div className={styles.controls}>
      <button type="button" disabled={disabled} onClick={() => { void choose("files"); }}>{t("Add NCM files")}</button>
      <button type="button" disabled={disabled || sources.length === 0} onClick={() => { queue.clear(); setImportResult(null); setFirst(0); if (scroller.current) scroller.current.scrollTop = 0; }}>{t("Clear list")}</button>
      <span>{t("{count} files selected", { count: sources.length })}</span>
    </div>
    <div className={styles.output}>
      <label htmlFor="ncm-output">{t("Output folder")}</label>
      <div><input id="ncm-output" readOnly value={directory} placeholder={t("Choose a folder for converted audio")} /><button type="button" disabled={disabled} onClick={() => { void choose("directory"); }}>{t("Choose output folder")}</button></div>
      <small>{t("Original NCM files are kept. Existing output files are never overwritten; duplicate names receive a numbered suffix.")}</small>
    </div>
    <div ref={scroller} className={styles.queue} onScroll={e => setFirst(Math.max(0, Math.floor(e.currentTarget.scrollTop / ROW_HEIGHT) - 3))}>
      {sources.length ? <table aria-rowcount={sources.length + 1}><thead><tr><th>{t("Source file")}</th><th>{t("Status / output file")}</th></tr></thead>
        <tbody>
          {start > 0 ? <tr aria-hidden="true"><td colSpan={2} className={styles.spacer} style={{ height: start * ROW_HEIGHT }} /></tr> : null}
          {sources.slice(start, end).map((source, index) => {
            const item = queue.getItem(source);
            return item ? <tr key={source} data-status={item.status} aria-rowindex={start + index + 2} className={styles.item}>
              <td title={source} data-i18n-ignore><span>{filename(source)}</span></td>
              <td><span className={styles[item.status]}>{t(labels[item.status])}</span>
                {item.output ? <small title={item.output} data-i18n-ignore>{filename(item.output)}</small> : null}
                {item.error ? <small className={styles.failed} title={t(item.error)}>{t(item.error)}</small> : null}</td>
            </tr> : null;
          })}
          {end < sources.length ? <tr aria-hidden="true"><td colSpan={2} className={styles.spacer} style={{ height: (sources.length - end) * ROW_HEIGHT }} /></tr> : null}
        </tbody></table> : <div className={styles.empty}><strong>{t("Add NCM files to get started")}</strong><span>{t("Select one or more .ncm files, then choose where to save the audio.")}</span></div>}
    </div>
    {error ? <p role="alert" className={styles.failed}>{t(error)}</p> : null}
    {importResult ? <p role="status">{t("Imported {count} files · {existing} already in library · {skipped} skipped", { count: importResult.imported, existing: importResult.existing.length, skipped: importResult.skipped.length })}</p> : null}
    {importResult && importResult.skipped.length > 0 ? <details className={styles.importDetails}>
      <summary>{t("Skipped files ({count})", { count: importResult.skipped.length })}</summary>
      <pre data-i18n-ignore>{importResult.skipped.join("\n")}</pre>
    </details> : null}
    <footer className={styles.footer}>
      <p role="status" aria-live="polite">{busy ? t(stopping ? "Stopping after the current file…" : "Converting…") : t("Ready")}
        {sources.length ? " · " + t("{done} converted · {failed} failed · {total} total", { done: succeeded, failed, total: sources.length }) : ""}</p>
      <div className={styles.actions}>
        <button type="button" disabled={picking || !directory} onClick={() => { void openOutput(); }}>{t("Open output folder")}</button>
        {onImport ? <button type="button" disabled={disabled || readOnly || !succeeded || importResult?.skipped.length === 0} onClick={() => { void importOutput(); }}>{t(importing ? "Importing…" : "Import converted files")}</button> : null}
        {busy ? <button type="button" disabled={stopping} onClick={queue.stop}>{t("Stop after current file")}</button>
          : <button type="button" className={styles.primary} disabled={picking || importing || !directory || sources.length === 0 || succeeded === sources.length} onClick={() => { void convert(); }}>{t(failed ? "Retry unfinished files" : "Start conversion")}</button>}
      </div>
    </footer>
  </dialog>;
}
