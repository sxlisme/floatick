import { MaximizedContext, useMaximized } from "@/components/common/MaximizeButton";
import { getCurrentWindow } from "@tauri-apps/api/window";
import React, { useEffect, useRef, useState } from "react";
import { Header } from "@/components/layout/Header";
import { ContentSwitcher } from "@/components/layout/ContentSwitcher";
import { TodoPanel } from "@/components/todos/TodoPanel";
import { NotePanel } from "@/components/notes/NotePanel";
import { ClipboardPanel } from "@/components/clipboard/ClipboardPanel";
import { SettingsDrawer } from "@/components/settings/SettingsDrawer";
import { TagDrawer } from "@/components/tags/TagDrawer";
import { TodoEditorDrawer } from "@/components/todos/TodoEditorDrawer";
import { NoteEditorDrawer } from "@/components/notes/NoteEditorDrawer";
import { ExtensionSettingsDrawer } from "@/components/extensions/ExtensionSettingsDrawer";
import { ExtensionViewer } from "@/components/extensions/ExtensionViewer";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { useTodoStore } from "@/stores/useTodoStore";
import { useTagStore } from "@/stores/useTagStore";
import { useNoteStore } from "@/stores/useNoteStore";
import { useClipboardStore } from "@/stores/useClipboardStore";
import { useExtensionStore } from "@/stores/useExtensionStore";
import { api } from "@/lib/api";
import { FloatickBrandMark } from "@/components/common/FloatickBrandMark";
import type { MainTab } from "@/types";

const enforceExtensionBackgroundLimit = (
  ids: string[],
  activeId: string | null,
  limit: number
): string[] => {
  const backgroundLimit = Math.max(0, Math.round(limit));
  if (backgroundLimit === 0) {
    return activeId && ids.includes(activeId) ? [activeId] : [];
  }

  const backgroundIds = ids.filter((id) => id !== activeId);
  const keptBackgroundIds = new Set(backgroundIds.slice(-backgroundLimit));
  return ids.filter((id) => id === activeId || keptBackgroundIds.has(id));
};

export const App: React.FC = () => {
  const [windowLabel, setWindowLabel] = useState<"main" | "ball" | null>(null);
  const maximized = useMaximized(windowLabel === "main");
  const [activeTab, setActiveTab] = useState<MainTab>("todos");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExtensionSettingsOpen, setIsExtensionSettingsOpen] = useState(false);
  const [activeExtensionId, setActiveExtensionId] = useState<string | null>(null);
  const [openExtensionIds, setOpenExtensionIds] = useState<string[]>([]);
  const [isTagDrawerOpen, setIsTagDrawerOpen] = useState(false);
  const [tagDrawerMode, setTagDrawerMode] = useState<"filter" | "assignment" | "manage">("filter");
  const [tagDrawerTargetTodoId, setTagDrawerTargetTodoId] = useState<string | null>(null);
  const ballPointerStart = useRef<{ x: number; y: number } | null>(null);
  const ballDragStarted = useRef(false);

  const handleOpenTagFilter = () => {
    setTagDrawerMode("filter");
    setTagDrawerTargetTodoId(null);
    setIsTagDrawerOpen(true);
  };

  const handleOpenTagAssignment = (todoId: string) => {
    setTagDrawerMode("assignment");
    setTagDrawerTargetTodoId(todoId);
    setIsTagDrawerOpen(true);
  };

  const isTodoEditorOpen = useTodoStore((s) => s.isEditorOpen);
  const setIsTodoEditorOpen = useTodoStore((s) => s.setIsEditorOpen);
  const editingTodoId = useTodoStore((s) => s.editingTodoId);

  const isNoteEditorOpen = useNoteStore((s) => s.isEditorOpen);
  const setIsNoteEditorOpen = useNoteStore((s) => s.setIsEditorOpen);
  const editingNoteId = useNoteStore((s) => s.editingNoteId);

  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const loadTodos = useTodoStore((s) => s.loadTodos);
  const loadTags = useTagStore((s) => s.loadTags);
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const loadClipboardItems = useClipboardStore((s) => s.loadClipboardItems);
  const extensionBackgroundLimit = useSettingsStore(
    (s) => s.settings.extensionBackgroundLimit
  );
  const extensions = useExtensionStore((s) => s.extensions);
  const loadExtensions = useExtensionStore((s) => s.loadExtensions);
  const activeExtension = extensions.find((extension) => extension.id === activeExtensionId) || null;
  const openExtensions = openExtensionIds.flatMap((id) => {
    const extension = extensions.find((candidate) => candidate.id === id);
    return extension ? [extension] : [];
  });

  useEffect(() => {
    api.getWindowLabel()
      .then((label) => setWindowLabel(label === "ball" ? "ball" : "main"))
      .catch(() => setWindowLabel("main"));

    // Initial data hydration from ~/.floatick
    loadSettings();
    loadTodos();
    loadTags();
    loadNotes();
    loadClipboardItems();
    void loadExtensions();

    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get("tab");
    if (initialTab === "notes" || initialTab === "clipboard") {
      setActiveTab(initialTab);
    }
    if (params.get("mock") === "editor") {
      setTimeout(() => {
        useTodoStore.getState().setEditingTodoId("mock-todo-1");
        useTodoStore.getState().setEditorMode("edit");
        useTodoStore.getState().setIsEditorOpen(true);
      }, 150);
    }
    if (params.get("mock") === "settings") {
      setTimeout(() => {
        setIsSettingsOpen(true);
      }, 150);
    }
    if (params.get("mock") === "tags") {
      setTimeout(() => {
        setTagDrawerMode("manage");
        setIsTagDrawerOpen(true);
      }, 150);
    }
  }, [loadSettings, loadTodos, loadTags, loadNotes, loadClipboardItems, loadExtensions]);

  useEffect(() => {
    if (activeExtensionId && !extensions.some((extension) => extension.id === activeExtensionId)) {
      setActiveExtensionId(null);
    }
    setOpenExtensionIds((current) => {
      const installedIds = new Set(extensions.map((extension) => extension.id));
      const installed = current.filter((id) => installedIds.has(id));
      const next = enforceExtensionBackgroundLimit(
        installed,
        activeExtensionId,
        extensionBackgroundLimit
      );
      return next.length === current.length && next.every((id, index) => id === current[index])
        ? current
        : next;
    });
  }, [activeExtensionId, extensionBackgroundLimit, extensions]);

  const handleOpenExtension = (id: string) => {
    setIsSettingsOpen(false);
    setIsExtensionSettingsOpen(false);
    setIsTagDrawerOpen(false);
    setIsTodoEditorOpen(false);
    setIsNoteEditorOpen(false);
    setOpenExtensionIds((current) => (current.includes(id) ? current : [...current, id]));
    setActiveExtensionId(id);
  };

  const handleCloseExtension = (id: string) => {
    setOpenExtensionIds((current) => current.filter((candidate) => candidate !== id));
    setActiveExtensionId((current) => (current === id ? null : current));
  };

  // Global Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Esc closes drawers first, then hides window
      if (e.key === "Escape") {
        if (isExtensionSettingsOpen) {
          setIsExtensionSettingsOpen(false);
          return;
        }
        if (isSettingsOpen) {
          setIsSettingsOpen(false);
          return;
        }
        if (isTagDrawerOpen) {
          setIsTagDrawerOpen(false);
          return;
        }
        if (isTodoEditorOpen) {
          setIsTodoEditorOpen(false);
          return;
        }
        if (isNoteEditorOpen) {
          setIsNoteEditorOpen(false);
          return;
        }
        if (activeExtensionId) {
          setActiveExtensionId(null);
          return;
        }
        api.hideWindow();
      }

      // Cmd+1 -> Todos, Cmd+2 -> Notes
      if ((e.metaKey || e.ctrlKey) && e.key === "1") {
        e.preventDefault();
        setActiveTab("todos");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "2") {
        e.preventDefault();
        setActiveTab("notes");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "3") {
        e.preventDefault();
        setActiveTab("clipboard");
      }

      // Cmd+, -> Settings
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setIsSettingsOpen(true);
      }

      // Cmd+F -> Focus Search input
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const searchInput = document.querySelector('input[type="text"]') as HTMLInputElement | null;
        searchInput?.focus();
      }

      // Cmd+N -> New Item
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (
          isSettingsOpen ||
          isExtensionSettingsOpen ||
          isTagDrawerOpen ||
          isTodoEditorOpen ||
          isNoteEditorOpen ||
          activeExtensionId
        ) return;
        window.dispatchEvent(new CustomEvent("floatick:new-item"));
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isSettingsOpen,
    isExtensionSettingsOpen,
    isTagDrawerOpen,
    isTodoEditorOpen,
    isNoteEditorOpen,
    activeExtensionId,
  ]);

  const isScreenshotMode =
    typeof window !== "undefined" &&
    window.location.search.includes("screenshot");

  const handleBallPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    ballPointerStart.current = { x: event.screenX, y: event.screenY };
    ballDragStarted.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleBallPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = ballPointerStart.current;
    if (!start || ballDragStarted.current) return;

    const distance = Math.hypot(event.screenX - start.x, event.screenY - start.y);
    if (distance >= 4) {
      ballDragStarted.current = true;
      void api.startWindowDrag();
    }
  };

  const handleBallPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!ballPointerStart.current) return;

    ballPointerStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (!ballDragStarted.current) {
      void api.showMainWindow();
    }
  };

  const handleBallPointerCancel = () => {
    ballPointerStart.current = null;
    ballDragStarted.current = false;
  };

  if (windowLabel === null) {
    return null;
  }

  if (windowLabel === "ball") {
    return (
      <div className="floatick-ball-root">
        <div
          role="button"
          tabIndex={0}
          onPointerDown={handleBallPointerDown}
          onPointerMove={handleBallPointerMove}
          onPointerUp={handleBallPointerUp}
          onPointerCancel={handleBallPointerCancel}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              void api.showMainWindow();
            }
          }}
          className="floatick-ball flex items-center justify-center select-none cursor-pointer tactile-btn"
          title="Floatick"
        >
          <FloatickBrandMark size={32} glyphOnly />
        </div>
      </div>
    );
  }

  return (
    <MaximizedContext.Provider value={maximized}>
    <div
      className="w-full h-full flex flex-col items-center justify-center select-none bg-transparent font-sans"
    >
      <div
        className={`w-full h-full flex flex-col ${
          maximized ? "" : isScreenshotMode ? "rounded-[16px]" : "rounded-[14px]"
        } overflow-hidden floatick-panel relative`}
      >
        {/* Panel Header */}
        <Header
          activeTab={activeTab}
          extensions={extensions}
          activeExtensionId={activeExtensionId}
          openExtensionIds={openExtensionIds}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenExtensionSettings={() => setIsExtensionSettingsOpen(true)}
          onOpenExtension={handleOpenExtension}
        />

        {/* Content Switcher Tabs */}
        {!activeExtension && (
          <ContentSwitcher
            selected={activeTab}
            onSelected={setActiveTab}
          />
        )}

        {/* Main Content Panels */}
        {!activeExtension &&
          (activeTab === "todos" ? (
            <TodoPanel
              onOpenTagFilter={handleOpenTagFilter}
              onOpenTagAssignment={handleOpenTagAssignment}
            />
          ) : activeTab === "notes" ? (
            <NotePanel onOpenTagFilter={handleOpenTagFilter} />
          ) : (
            <ClipboardPanel />
          ))}

        {/* Keep visited extension iframes mounted so switching does not reset their state. */}
        {openExtensions.map((extension) => {
          const isActive = extension.id === activeExtensionId;
          return (
            <div
              key={extension.id}
              aria-hidden={!isActive}
              className={`${isActive ? "flex" : "hidden"} flex-1 min-h-0 flex-col`}
            >
              <ExtensionViewer
                extension={extension}
                onClose={() => setActiveExtensionId(null)}
                onTerminate={() => handleCloseExtension(extension.id)}
              />
            </div>
          );
        })}

        {/* Settings Drawer */}
        <SettingsDrawer
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
        />

        <ExtensionSettingsDrawer
          isOpen={isExtensionSettingsOpen}
          onClose={() => setIsExtensionSettingsOpen(false)}
          onOpenExtension={handleOpenExtension}
        />

        {/* Todo Editor Full Subview */}
        <TodoEditorDrawer
          todoId={editingTodoId}
          isOpen={isTodoEditorOpen}
          onClose={() => setIsTodoEditorOpen(false)}
        />

        {/* Note Editor Full Subview */}
        <NoteEditorDrawer
          noteId={editingNoteId}
          isOpen={isNoteEditorOpen}
          onClose={() => setIsNoteEditorOpen(false)}
        />

        {/* Tag Drawer */}
        <TagDrawer
          isOpen={isTagDrawerOpen}
          initialMode={tagDrawerMode}
          targetTodoId={tagDrawerTargetTodoId}
          onClose={() => setIsTagDrawerOpen(false)}
        />
      </div>
      {!maximized && <WindowResizeHandles />}
    </div>
    </MaximizedContext.Provider>
  );
};

const resizeHandles = [
  ["North", "top-0 inset-x-4 h-[5px] cursor-ns-resize"],
  ["South", "bottom-0 inset-x-4 h-[5px] cursor-ns-resize"],
  ["West", "left-0 inset-y-4 w-[5px] cursor-ew-resize"],
  ["East", "right-0 inset-y-4 w-[5px] cursor-ew-resize"],
  ["NorthWest", "top-0 left-0 size-4 cursor-nwse-resize"],
  ["NorthEast", "top-0 right-0 size-4 cursor-nesw-resize"],
  ["SouthWest", "bottom-0 left-0 size-4 cursor-nesw-resize"],
  ["SouthEast", "bottom-0 right-0 size-4 cursor-nwse-resize"],
] as const;

function WindowResizeHandles() {
  return resizeHandles.map(([direction, classes]) => (
    <div
      key={direction}
      aria-hidden="true"
      className={"fixed z-[9999] " + classes}
      onMouseDown={(event) => {
        if (event.button !== 0 || !("__TAURI_INTERNALS__" in window)) return;
        event.preventDefault();
        void getCurrentWindow().startResizeDragging(direction);
      }}
    />
  ));
}
