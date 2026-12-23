import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import pdfRendererUrl from "pdfjs-dist/build/pdf.renderer.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
pdfjsLib.GlobalWorkerOptions.rendererSrc = pdfRendererUrl;

export function getPdfjsWasmUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}pdfjs-wasm/`, window.location.origin)
    .href;
}

export { pdfjsLib };
