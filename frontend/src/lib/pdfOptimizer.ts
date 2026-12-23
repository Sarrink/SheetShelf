import { getPdfjsWasmUrl, pdfjsLib } from "./pdfjsSetup";
import {
  PDFDocument,
  PDFName,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from "pdf-lib";

const BW_TARGET_DPI = 300;
const BW_MAX_EDGE_PX = 3600;
const JPEG_TARGET_DPI = 200;
const JPEG_MAX_EDGE_PX = 2400;
const JPEG_QUALITY = 0.72;
const VECTOR_RASTER_PIXEL_THRESHOLD = 250_000;
const VECTOR_RASTER_DIM_THRESHOLD = 600;

export interface OptimizePdfOptions {
  /** Force every page to 300 DPI 1-bit B&W using Otsu's adaptive threshold. */
  convertToBw?: boolean;
}

export interface OptimizePdfResult {
  buffer: ArrayBuffer;
  originalBytes: number;
  optimizedBytes: number;
  pageCount: number;
  bwPages: number;
  colorPages: number;
  vectorPages: number;
  skippedVector: boolean;
}

function canvasToJpegBytes(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error("Failed to encode page image as JPEG."));
          return;
        }
        try {
          resolve(new Uint8Array(await blob.arrayBuffer()));
        } catch (err) {
          reject(err);
        }
      },
      "image/jpeg",
      quality
    );
  });
}

function computeOtsuThreshold(hist: Uint32Array, totalPixels: number): number {
  let acc = 0;
  let p01 = 0;
  let p90 = 255;
  const target01 = totalPixels * 0.01;
  const target90 = totalPixels * 0.9;
  let found01 = false;
  let found90 = false;

  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (!found01 && acc >= target01) {
      p01 = i;
      found01 = true;
    }
    if (!found90 && acc >= target90) {
      p90 = i;
      found90 = true;
    }
  }

  // Guard blank or very low-contrast pages so paper stays cleanly white
  if (p90 - p01 < 40) {
    return Math.max(80, Math.min(180, p90 - 20));
  }

  let sum = 0;
  for (let t = 0; t < 256; t++) {
    sum += t * hist[t];
  }

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestThreshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = totalPixels - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);

    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestThreshold = t;
    }
  }

  const lower = Math.max(80, p01 + 20);
  const upper = Math.min(220, p90 - 15);
  if (lower >= upper) {
    return Math.max(80, Math.min(220, bestThreshold));
  }
  return Math.max(lower, Math.min(upper, bestThreshold));
}

/**
 * Packs 8-bit luminance values into MSB-first 1-bit PDF DeviceGray scanlines
 * (1 = white, 0 = black), byte-aligned per row.
 */
function pack1BitGray(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number
): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const out = new Uint8Array(rowBytes * height);

  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const dstRow = y * rowBytes;
    for (let x = 0; x < width; x++) {
      if (gray[srcRow + x] >= threshold) {
        out[dstRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return out;
}

async function deflateZlib(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") return null;
  try {
    const cs = new CompressionStream("deflate");
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy);
    void writer.close();
    const compressed = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(compressed);
  } catch {
    return null;
  }
}

function isValidPosDim(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val > 0;
}

/**
 * Checks whether a PDF page contains substantial embedded raster images
 * (full-page or tiled scans). Pure vector typeset pages (with at most small
 * logos/icons) return false so they can be kept untouched.
 */
async function pageHasSubstantialRaster(
  page: pdfjsLib.PDFPageProxy
): Promise<boolean> {
  const opList = await page.getOperatorList();
  const { fnArray, argsArray } = opList;
  const {
    paintImageXObject,
    paintImageMaskXObject,
    paintInlineImageXObject,
    paintImageXObjectRepeat,
    paintImageMaskXObjectRepeat,
  } = pdfjsLib.OPS;

  let totalImagePixels = 0;
  let maxImageDim = 0;

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | undefined;

    if (fn === paintImageXObject || fn === paintImageXObjectRepeat) {
      const w = args?.[1];
      const h = args?.[2];
      if (!isValidPosDim(w) || !isValidPosDim(h)) {
        return true;
      }
      totalImagePixels += w * h;
      maxImageDim = Math.max(maxImageDim, w, h);
    } else if (
      fn === paintImageMaskXObject ||
      fn === paintInlineImageXObject ||
      fn === paintImageMaskXObjectRepeat
    ) {
      const imgObj = args?.[0] as
        | { width?: unknown; height?: unknown }
        | undefined;
      const w = imgObj?.width;
      const h = imgObj?.height;
      if (!isValidPosDim(w) || !isValidPosDim(h)) {
        return true;
      }
      totalImagePixels += w * h;
      maxImageDim = Math.max(maxImageDim, w, h);
    }

    if (
      totalImagePixels >= VECTOR_RASTER_PIXEL_THRESHOLD ||
      maxImageDim >= VECTOR_RASTER_DIM_THRESHOLD
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Re-encodes scanned PDF pages for fast browser rendering and small file size,
 * while automatically detecting and preserving pure vector pages untouched:
 * - Pure vector PDFs (MuseScore, LilyPond, Dorico, Sibelius, etc.):
 *   returned unmodified (`skippedVector: true`).
 * - Raster / scanned B&W pages (or all raster pages when convertToBw is true):
 *   300 DPI 1-bit FlateDecode with Otsu adaptive thresholding.
 * - Raster color or shaded pages:
 *   200 DPI baseline JPEG (Q0.72).
 * Exact original page dimensions (in PDF points) are preserved so normalized
 * annotations remain aligned.
 */
export async function optimizePdf(
  inputBuffer: ArrayBuffer,
  options?: OptimizePdfOptions,
  onProgress?: (current: number, total: number) => void
): Promise<OptimizePdfResult> {
  const originalBytes = inputBuffer.byteLength;
  const wasmUrl = getPdfjsWasmUrl();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(inputBuffer.slice(0)),
    wasmUrl,
    useWasm: true,
  });

  // Never call getContext("2d") on renderCanvas — PDF.js v6 transfers it to RendererWorker
  const renderCanvas = document.createElement("canvas");
  const readCanvas = document.createElement("canvas");
  const jpegCanvas = document.createElement("canvas");
  const readCtx = readCanvas.getContext("2d", { willReadFrequently: true });
  const jpegCtx = jpegCanvas.getContext("2d");

  try {
    if (!readCtx || !jpegCtx) {
      throw new Error(
        "Could not initialize 2D canvas context for optimization."
      );
    }

    const srcDoc = await loadingTask.promise;
    const total = srcDoc.numPages;

    let outDoc: PDFDocument | null = null;
    let srcPdfLibDoc: PDFDocument | null = null;
    const pendingVectorPageIndices: number[] = [];
    let bwPages = 0;
    let colorPages = 0;
    let vectorPages = 0;

    const rasterizePageToOutDoc = async (
      page: pdfjsLib.PDFPageProxy,
      targetDoc: PDFDocument
    ) => {
      const vp1 = page.getViewport({ scale: 1 });
      const maxPt = Math.max(1, vp1.width, vp1.height);
      const scale = Math.min(BW_TARGET_DPI / 72, BW_MAX_EDGE_PX / maxPt);
      const viewport = page.getViewport({ scale });

      const w = Math.max(1, Math.floor(viewport.width));
      const h = Math.max(1, Math.floor(viewport.height));
      renderCanvas.width = w;
      renderCanvas.height = h;

      // Omit canvasContext so PDF.js v6 renders inside RendererWorker off the main thread
      await page.render({
        canvas: renderCanvas,
        viewport,
        background: "#ffffff",
      }).promise;

      readCanvas.width = w;
      readCanvas.height = h;
      readCtx.drawImage(renderCanvas, 0, 0);
      const rgba = readCtx.getImageData(0, 0, w, h).data;
      const totalPixels = w * h;
      const gray = new Uint8Array(totalPixels);
      const hist = new Uint32Array(256);
      let colorPixels = 0;
      let midtonePixels = 0;

      for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
        const r = rgba[p];
        const g = rgba[p + 1];
        const b = rgba[p + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        gray[i] = lum;
        hist[lum]++;

        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        if (maxC - minC > 28) colorPixels++;
        if (lum >= 60 && lum <= 215) midtonePixels++;
      }

      const useBw =
        Boolean(options?.convertToBw) ||
        (colorPixels / totalPixels < 0.01 &&
          midtonePixels / totalPixels < 0.08);

      if (useBw) {
        const threshold = computeOtsuThreshold(hist, totalPixels);
        const packed = pack1BitGray(gray, w, h, threshold);
        const deflated = await deflateZlib(packed);
        const imageStream = deflated
          ? targetDoc.context.stream(deflated, {
              Type: "XObject",
              Subtype: "Image",
              Width: w,
              Height: h,
              ColorSpace: "DeviceGray",
              BitsPerComponent: 1,
              Filter: "FlateDecode",
            })
          : targetDoc.context.flateStream(packed, {
              Type: "XObject",
              Subtype: "Image",
              Width: w,
              Height: h,
              ColorSpace: "DeviceGray",
              BitsPerComponent: 1,
            });
        const imageRef = targetDoc.context.register(imageStream);
        const outPage = targetDoc.addPage([vp1.width, vp1.height]);
        outPage.node.setXObject(PDFName.of("Im0"), imageRef);
        outPage.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(vp1.width, 0, 0, vp1.height, 0, 0),
          drawObject("Im0"),
          popGraphicsState()
        );
        bwPages++;
      } else {
        const downRatio = Math.min(
          1,
          JPEG_TARGET_DPI / 72 / scale,
          JPEG_MAX_EDGE_PX / Math.max(w, h)
        );
        const jw = Math.max(1, Math.round(w * downRatio));
        const jh = Math.max(1, Math.round(h * downRatio));
        jpegCanvas.width = jw;
        jpegCanvas.height = jh;
        jpegCtx.imageSmoothingEnabled = true;
        jpegCtx.imageSmoothingQuality = "high";
        jpegCtx.drawImage(renderCanvas, 0, 0, jw, jh);

        const jpgBytes = await canvasToJpegBytes(jpegCanvas, JPEG_QUALITY);
        const embedded = await targetDoc.embedJpg(jpgBytes);
        const outPage = targetDoc.addPage([vp1.width, vp1.height]);
        outPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: vp1.width,
          height: vp1.height,
        });
        colorPages++;
      }
    };

    const appendVectorPage = async (
      pageIndex: number,
      targetDoc: PDFDocument
    ) => {
      if (srcPdfLibDoc) {
        try {
          const [copied] = await targetDoc.copyPages(srcPdfLibDoc, [pageIndex]);
          targetDoc.addPage(copied);
          vectorPages++;
          return;
        } catch {
          // Fall back to rasterizing if pdf-lib cannot copy this page
        }
      }
      const fallbackPage = await srcDoc.getPage(pageIndex + 1);
      try {
        await rasterizePageToOutDoc(fallbackPage, targetDoc);
      } finally {
        fallbackPage.cleanup();
      }
    };

    const initMixedDocs = async (): Promise<PDFDocument> => {
      const nextDoc = await PDFDocument.create();
      try {
        srcPdfLibDoc = await PDFDocument.load(inputBuffer, {
          ignoreEncryption: true,
        });
      } catch {
        srcPdfLibDoc = null;
      }
      for (const idx of pendingVectorPageIndices) {
        await appendVectorPage(idx, nextDoc);
      }
      pendingVectorPageIndices.length = 0;
      return nextDoc;
    };

    for (let pageNum = 1; pageNum <= total; pageNum++) {
      onProgress?.(pageNum, total);

      const page = await srcDoc.getPage(pageNum);
      const isRaster = await pageHasSubstantialRaster(page);

      if (!isRaster) {
        if (!outDoc) {
          pendingVectorPageIndices.push(pageNum - 1);
          page.cleanup();
          continue;
        }
        page.cleanup();
        await appendVectorPage(pageNum - 1, outDoc);
        continue;
      }

      if (!outDoc) {
        outDoc = await initMixedDocs();
      }
      await rasterizePageToOutDoc(page, outDoc);
      page.cleanup();
    }

    if (!outDoc) {
      return {
        buffer: inputBuffer,
        originalBytes,
        optimizedBytes: originalBytes,
        pageCount: total,
        bwPages: 0,
        colorPages: 0,
        vectorPages: total,
        skippedVector: true,
      };
    }

    const savedBytes = await outDoc.save();
    return {
      buffer: savedBytes.buffer as ArrayBuffer,
      originalBytes,
      optimizedBytes: savedBytes.byteLength,
      pageCount: total,
      bwPages,
      colorPages,
      vectorPages,
      skippedVector: false,
    };
  } finally {
    renderCanvas.width = 0;
    renderCanvas.height = 0;
    readCanvas.width = 0;
    readCanvas.height = 0;
    jpegCanvas.width = 0;
    jpegCanvas.height = 0;
    await loadingTask.destroy();
  }
}
