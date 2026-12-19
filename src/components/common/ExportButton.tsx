import { useState } from "react";
import { DownloadSimple, FilePdf, FileMd, SpinnerGap } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "./Tooltip";
import { api } from "@/lib/api";

export function ExportButton({ title, content }: { title: string; content: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save(format: "pdf" | "md") {
    setOpen(false);
    setBusy(true);
    try {
      await api.setAutoHideSuspended(true);
      const { exportDocument } = await import("@/lib/exportDocument");
      await exportDocument(title, content, format);
    } catch (error) {
      window.alert(t("exportError") + " · " + String(error));
    } finally {
      setBusy(false);
      await api.setAutoHideSuspended(false);
    }
  }
  return (
    <div className="relative" onMouseDown={event => event.stopPropagation()}>
      <Tooltip content={t("exportFile")}>
        <button type="button" disabled={busy || !(title.trim() || content.trim())}
          className="size-7 grid place-items-center cursor-pointer rounded-lg hover:bg-[var(--color-hover-overlay)] disabled:opacity-40"
          onClick={() => setOpen(!open)}>
          {busy ? <SpinnerGap className="animate-spin" /> : <DownloadSimple size={17} />}
        </button>
      </Tooltip>
      {open && <>
        <div className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
        <div className="absolute right-0 top-full mt-1 z-50 w-48 rounded-xl border border-[var(--color-border-panel)] shadow-xl bg-[var(--color-bg-drawer)] p-1 text-xs cursor-default">
          <button type="button" onClick={() => save("pdf")} className="flex items-center gap-2 w-full p-2 rounded-lg hover:bg-[var(--color-hover-overlay)] cursor-pointer">
            <FilePdf size={18} />PDF
          </button>
          <button type="button" onClick={() => save("md")} className="flex items-center gap-2 w-full p-2 rounded-lg hover:bg-[var(--color-hover-overlay)] cursor-pointer">
            <FileMd size={18} /><span className="text-left">Markdown<small className="block text-[var(--color-text-subtle)]">{t("zipHint")}</small></span>
          </button>
        </div>
      </>}
    </div>
  );
}
