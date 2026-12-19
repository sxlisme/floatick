import { createContext, useContext, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Square, CopySimple } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "./Tooltip";

export const MaximizedContext = createContext(false);

export function useMaximized(enabled: boolean) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!enabled || !("__TAURI_INTERNALS__" in window)) return;
    const current = getCurrentWindow();
    const sync = async () => setMaximized(await current.isMaximized());
    const listener = current.onResized(sync);
    void sync();
    return () => { void listener.then(stop => stop()); };
  }, [enabled]);
  return maximized;
}

export function MaximizeButton() {
  const maximized = useContext(MaximizedContext);
  const { t } = useTranslation();
  const Icon = maximized ? CopySimple : Square;
  return (
    <Tooltip content={t(maximized ? "restoreWindow" : "maximizeWindow")}>
      <button
        type="button"
        className="size-7 rounded-lg grid place-items-center text-[var(--color-text-secondary)] hover:bg-[var(--color-hover-overlay)] cursor-pointer tactile-btn"
        onMouseDown={event => event.stopPropagation()}
        onClick={() => {
          if ("__TAURI_INTERNALS__" in window) void getCurrentWindow().toggleMaximize();
        }}
      >
        <Icon size={16} />
      </button>
    </Tooltip>
  );
}
