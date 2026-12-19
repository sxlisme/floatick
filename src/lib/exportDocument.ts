import { imageUrl, attachmentPath } from "./attachments";
import { fromMarkdown } from "mdast-util-from-markdown";
import { visit } from "unist-util-visit";
import { strToU8, zipSync } from "fflate";
import { invoke } from "@tauri-apps/api/core";

export async function markdownFile(name: string, markdown: string) {
  const tree = fromMarkdown(markdown);
  const refs = new Set<string>();
  visit(tree, "imageReference", node => { refs.add(node.identifier); });
  const replacements: { start: number; end: number; url: string; title?: string | null }[] = [];
  visit(tree, node => {
    if (node.type !== "image" && !(node.type === "definition" && refs.has(node.identifier))) return;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start !== undefined && end !== undefined) replacements.push({ start, end, url: node.url, title: node.title });
  });
  if (!replacements.length) return { name: name + ".md", bytes: strToU8(markdown) };

  const files: Record<string, Uint8Array> = {};
  const paths = new Map<string, string>();
  for (const { url } of replacements) {
    if (paths.has(url)) continue;
    if (!attachmentPath.test(url) && !/^(data:image\/|https?:\/\/)/i.test(url)) throw new Error("无法读取相对路径图片，请重新插入图片");
    const response = await fetch(imageUrl(url), { credentials: "omit", signal: AbortSignal.timeout(20000) });
    const blob = await response.blob();
    if (!response.ok || !/^image\/(png|jpeg|webp|gif|avif|bmp)$/i.test(blob.type)) {
      throw new Error("图片无法下载或格式不受支持");
    }
    const path = "images/image-" + (paths.size + 1) + "." + blob.type.slice(6).replace("jpeg", "jpg");
    files[path] = new Uint8Array(await blob.arrayBuffer());
    paths.set(url, path);
  }
  for (const { start, end, url, title } of replacements.reverse()) {
    const source = markdown.slice(start, end);
    const offset = source.startsWith("![") ? source.lastIndexOf("](") : source.indexOf("]:");
    const inline = source.startsWith("![");
    const caption = title ? " " + JSON.stringify(title) : "";
    const updated = source.slice(0, offset + 2) + (inline ? "" : " ") + paths.get(url) + caption + (inline ? ")" : "");
    markdown = markdown.slice(0, start) + updated + markdown.slice(end);
  }
  files[name + ".md"] = strToU8(markdown);
  return { name: name + ".zip", bytes: zipSync(files, { level: 0 }) };
}

export async function exportDocument(title: string, content: string, format: "pdf" | "md") {
  const name = Array.from(title.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "_"))
    .slice(0, 80).join("").replace(/[. ]+$/, "") || "Floatick";
  const markdown = title.trim() ? "# " + title.trim() + "\n\n" + content : content;
  const file = format === "md"
    ? await markdownFile(name, markdown)
    : { name: name + ".pdf", bytes: await (await import("./exportPdf")).renderPdf(title, content) };
  if ("__TAURI_INTERNALS__" in window) {
    await invoke("export_document", file.bytes, { headers: { "x-filename": encodeURIComponent(file.name) } });
  } else {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([new Uint8Array(file.bytes)]));
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
