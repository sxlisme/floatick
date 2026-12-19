import { imageUrl } from "./attachments";
import MarkdownIt from "markdown-it";
import { toCanvas } from "html-to-image";
import { PDFDocument, PageSizes } from "pdf-lib";

const width = 720;
const margin = 40;
const [pageWidth, pageHeight] = PageSizes.A4;
const scale = (pageWidth - margin * 2) / width;
const height = Math.floor((pageHeight - margin * 2) / scale);

// Break between lines and keep images and table rows together when they fit.
function pageEnds(body: HTMLElement) {
  const origin = body.getBoundingClientRect().top;
  const boxes = Array.from(body.querySelectorAll("img, tr"), el => el.getBoundingClientRect());
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode);
    boxes.push(...range.getClientRects());
  }
  const ends: number[] = [];
  for (let start = 0; start < body.scrollHeight;) {
    let end = Math.min(start + height, body.scrollHeight);
    for (const box of boxes) {
      const top = Math.floor(box.top - origin);
      if (top > start && top < end && box.bottom - origin > end) end = top;
    }
    ends.push(end);
    start = end;
  }
  return ends;
}

export async function renderPdf(title: string, markdown: string) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;left:-9999px;top:0;pointer-events:none";
  const page = document.createElement("div");
  page.style.cssText = "width:720px;overflow:hidden;background:white;color:#182329;font:16px/1.65 system-ui,sans-serif;overflow-wrap:anywhere";
  const body = document.createElement("article");
  body.className = "pdf-content";
  if (title.trim()) {
    const heading = document.createElement("h1");
    heading.textContent = title;
    body.append(heading);
  }
  const parser = new MarkdownIt({ html: false });
  // Keep table line breaks without enabling HTML input.
  const renderText = parser.renderer.rules.text!;
  parser.renderer.rules.text = (...args) => renderText(...args).replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  const renderImage = parser.renderer.rules.image!;
  parser.renderer.rules.image = (tokens, index, ...args) => {
    const token = tokens[index];
    token.attrSet("src", imageUrl(String(token.attrGet("src") ?? "")));
    return renderImage(tokens, index, ...args);
  };
  const html = parser.render(markdown);
  body.insertAdjacentHTML("beforeend", html);
  for (const li of body.querySelectorAll("li")) {
    const text = li.querySelector(":scope > p")?.firstChild ?? li.firstChild;
    if (text?.nodeType === Node.TEXT_NODE && /^\[[ xX]\] /.test(text.textContent ?? "")) {
      li.style.listStyle = "none";
      text.textContent = text.textContent!.replace(/^\[([ xX])\] /, (_, check) => check === " " ? "☐ " : "☑ ");
    }
  }
  page.append(body);
  frame.append(page);
  document.body.append(frame);
  try {
    await Promise.all(Array.from(body.querySelectorAll("img"), image => image.decode()));
    const ends = pageEnds(body);
    let start = 0;
    for (const end of ends.length ? ends : [1]) {
      page.style.height = (end - start) + "px";
      body.style.transform = "translateY(-" + start + "px)";
      const canvas = await toCanvas(page, { pixelRatio: 2, skipFonts: true, backgroundColor: "#fff" });
      const image = await pdf.embedPng(canvas.toDataURL("image/png"));
      const h = (end - start) * scale;
      pdf.addPage(PageSizes.A4).drawImage(image, {
        x: margin, y: pageHeight - margin - h, width: width * scale, height: h,
      });
      start = end;
    }
    return await pdf.save();
  } finally {
    frame.remove();
  }
}
