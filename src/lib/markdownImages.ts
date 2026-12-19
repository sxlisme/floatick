import { saveImage } from "./attachments";
import type { Editor, EditorEvents } from "@tiptap/core";
import { api } from "./api";

export const embeddedImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/i;

export function imagePreview(markdown: string) {
  return markdown.replace(/!\[[^\]]*\]\((?:data:image\/|assets\/images\/)[^)]*\)/gi, "[图片]");
}

export function chooseImages(editor: Editor) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/gif,image/webp";
  input.multiple = true;
  // Keep the panel visible while the system file picker has focus.
  void api.setAutoHideSuspended(true);
  const resume = () => void api.setAutoHideSuspended(false);
  input.oncancel = resume;
  input.onchange = () => {
    resume();
    void insertImages(editor, Array.from(input.files ?? []));
  };
  try {
    input.showPicker();
  } catch {
    resume();
    window.alert("无法打开图片选择器，请直接粘贴或拖入图片。");
  }
}

// Attachment writes finish asynchronously. Preserve paste order and follow the
// original cell through edits instead of using the cursor at completion time.
const pending = new WeakMap<Editor, Promise<void>>();

export async function waitForImages(editor: Editor) {
  while (pending.has(editor)) await pending.get(editor);

  // Pasting HTML or Markdown may supply embedded images without clipboard files.
  const sources = new Set<string>();
  editor.state.doc.descendants(node => {
    if (node.type.name === "image" && embeddedImage.test(node.attrs.src)) sources.add(node.attrs.src);
  });
  if (!sources.size) return;
  const paths = new Map<string, string>();
  for (const src of sources) {
    try {
      paths.set(src, await saveImage(await (await fetch(src)).blob()));
    } catch {
      // Preserve the original inline image if it could not be externalized.
      console.warn("Could not store inline image as an attachment");
    }
  }
  if (editor.isDestroyed) return;
  const tr = editor.state.tr;
  editor.state.doc.descendants((node, pos) => {
    const path = node.type.name === "image" && paths.get(node.attrs.src);
    if (path) tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: path });
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
}

export function insertImages(editor: Editor, files: File[], position?: number) {
  if (!files.length) return;
  let from = position ?? editor.state.selection.from;
  let to = position ?? editor.state.selection.to;
  const track = ({ transaction }: EditorEvents["transaction"]) => {
    from = transaction.mapping.map(from);
    to = transaction.mapping.map(to);
  };
  editor.on("transaction", track);
  const previous = pending.get(editor);
  const task = (async () => {
    try {
      await previous;
      if (editor.isDestroyed) return;
      const sources: string[] = [];
      for (const file of files) sources.push(await saveImage(file));
      if (editor.isDestroyed) return;
      const images = sources.map(src => ({ type: "image", attrs: { src, alt: "图片" } }));
      const selection = editor.state.selection;
      const atCursor = position !== undefined || (selection.from === from && selection.to === to);
      const chain = editor.chain();
      if (atCursor) chain.focus();
      chain.insertContentAt({ from, to }, images, { updateSelection: atCursor }).run();
    } catch {
      if (!editor.isDestroyed) window.alert("图片保存失败，请检查磁盘空间并选择 PNG、JPEG、GIF 或 WebP 文件。");
    } finally {
      editor.off("transaction", track);
    }
  })();
  pending.set(editor, task);
  void task.finally(() => {
    if (pending.get(editor) === task) pending.delete(editor);
  });
  return task;
}
