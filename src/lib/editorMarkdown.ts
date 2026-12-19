import { attachmentPath, imageUrl, showOriginal } from "./attachments";
import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import type { Node } from "@tiptap/pm/model";
import { Transform } from "@tiptap/pm/transform";

// tiptap-markdown skips table cells whose paragraph.textContent is empty.
// Give images a plain-text representation without adding text to the document.
export const MarkdownImage = Image.extend({
  // Keep the portable relative path in the document and clipboard.
  // Resolve a thumbnail only for the live DOM, never for serialized HTML.
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("img");
      const src = node.attrs.src as string;
      dom.alt = node.attrs.alt ?? "";
      dom.loading = "lazy";
      dom.decoding = "async";
      dom.src = imageUrl(src, true);
      if (attachmentPath.test(src)) {
        dom.className = "cursor-zoom-in";
        dom.onclick = () => showOriginal(src, dom.alt);
      }
      return { dom };
    };
  },
  extendNodeSchema(node) {
    return node.name === "image" ? { leafText: (image: Node) => image.attrs.alt?.trim() || "[图片]" } : {};
  },
});

export function serializeMarkdown(editor: Editor): string {
  const { doc, schema } = editor.state;
  const { markdown } = editor.storage as unknown as {
    markdown: { serializer: { serialize(doc: Node): string } };
  };
  // Multiple paragraphs trigger an HTML fallback for the entire table.
  // Join image paragraphs only in the copy used for Markdown serialization.
  const transform = new Transform(doc);
  doc.descendants((cell, pos) => {
    if (cell.type !== schema.nodes.tableCell && cell.type !== schema.nodes.tableHeader) return;
    const blocks = cell.content.content;
    if (blocks.length < 2 || !blocks.every(block => block.type === schema.nodes.paragraph)) return false;
    if (!blocks.some(block => block.content.content.some(node => node.type === schema.nodes.image))) return false;

    const inline = blocks.flatMap((block, i) => [
      ...(i ? [schema.nodes.hardBreak.create()] : []),
      ...block.content.content,
    ]);
    const start = transform.mapping.map(pos + 1);
    transform.replaceWith(start, start + cell.content.size, schema.nodes.paragraph.create(null, inline));
    return false;
  });
  return markdown.serializer.serialize(transform.doc);
}
