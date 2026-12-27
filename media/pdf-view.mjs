import { getDocument, GlobalWorkerOptions } from './pdfjs/pdf.mjs';

const assets = new URL('./pdfjs/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', assets).href;

export function openPdf(bytes) {
  return getDocument({
    data: bytes,
    cMapUrl: new URL('cmaps/', assets).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', assets).href,
    wasmUrl: new URL('wasm/', assets).href,
    iccUrl: new URL('iccs/', assets).href,
    enableXfa: false,
    isEvalSupported: false
  }).promise;
}

export async function renderPdfPage(pdf, pageIndex, zoom) {
  const page = await pdf.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const width = 768 * Math.max(1, zoom / 100) * Math.min(devicePixelRatio || 1, 2);
  const scale = Math.min(width / base.width, 4096 / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL('image/png');
  } finally {
    page.cleanup();
  }
}
