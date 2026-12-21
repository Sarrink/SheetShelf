import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { ScoreAnnotations } from "../types";

function hexToRgb(hex: string) {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0,
    Number.isFinite(g) ? g : 0,
    Number.isFinite(b) ? b : 0
  );
}

export async function exportAnnotatedPdf(
  pdfBuffer: ArrayBuffer,
  annotations: ScoreAnnotations,
  filename: string
): Promise<void> {
  const pdfDoc = await PDFDocument.load(pdfBuffer.slice(0));
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const visibleLayers = new Set(
    annotations.layers.filter((l) => l.visible).map((l) => l.id)
  );
  const pages = pdfDoc.getPages();

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const pageData = annotations.pages[pageNum];
    if (!pageData) continue;
    const page = pages[i];
    const { width, height } = page.getSize();

    for (const stroke of pageData.strokes) {
      if (!visibleLayers.has(stroke.layerId)) continue;
      if (stroke.points.length < 2) continue;
      const color = hexToRgb(stroke.color);
      const isHighlighter = stroke.tool === "highlighter";
      const thickness = Math.max(
        1,
        stroke.size * width * (isHighlighter ? 2.4 : 1)
      );
      const opacity = isHighlighter ? 0.32 : 0.95;

      for (let j = 1; j < stroke.points.length; j++) {
        const [x0, y0] = stroke.points[j - 1];
        const [x1, y1] = stroke.points[j];
        page.drawLine({
          start: { x: x0 * width, y: (1 - y0) * height },
          end: { x: x1 * width, y: (1 - y1) * height },
          thickness,
          color,
          opacity,
        });
      }
    }

    for (const note of pageData.notes) {
      if (!visibleLayers.has(note.layerId)) continue;
      if (!note.text.trim()) continue;
      const size = Math.max(7, note.fontSize * width);
      page.drawText(note.text, {
        x: note.x * width,
        y: (1 - note.y) * height - size,
        size,
        font,
        color: hexToRgb(note.color),
      });
    }
  }

  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
