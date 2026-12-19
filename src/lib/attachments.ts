import { convertFileSrc, invoke } from "@tauri-apps/api/core";

const prefix = "assets/images/";
export const attachmentPath = /^assets\/images\/[0-9a-f]{64}\.(?:png|jpg|gif|webp)$/;
const native = "__TAURI_INTERNALS__" in window;
const mockFiles = new Map<string, string>();

export async function saveImage(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (native) return invoke<string>("store_image", bytes);

  // Match the desktop path layout in the in-memory browser demo.
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const id = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
  const path = prefix + id + "." + file.type.slice(6).replace("jpeg", "jpg");
  if (!mockFiles.has(path)) mockFiles.set(path, URL.createObjectURL(file));
  return path;
}

export function imageUrl(path: string, thumbnail = false): string {
  if (!attachmentPath.test(path)) return path;
  if (!native) return mockFiles.get(path) ?? path;
  return convertFileSrc((thumbnail ? "thumb-" : "") + path.slice(prefix.length), "floatick-img");
}

export function showOriginal(path: string, alt: string) {
  const dialog = document.createElement("dialog");
  dialog.className = "attachment-viewer";
  dialog.setAttribute("aria-label", alt || "图片");
  const image = document.createElement("img");
  image.src = imageUrl(path);
  image.alt = alt;
  dialog.append(image);
  dialog.onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
