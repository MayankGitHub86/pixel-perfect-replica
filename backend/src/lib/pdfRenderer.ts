// backend/src/lib/pdfRenderer.ts
// PDF page rendering using PDF.js and napi-rs/canvas

import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pathToFileURL } from 'url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
).href;
import { createCanvas } from '@napi-rs/canvas';
import { logger } from '../logger';

// Polyfill canvas for pdfjs-dist in Node.js environment
// pdfjs-dist looks for 'canvas' module, so we provide a shim
if (typeof global !== 'undefined') {
  // @ts-ignore
  global.canvas = { createCanvas };
}

// Configure PDF.js worker
// For Node.js environment, we don't need the worker
(pdfjsLib as any).GlobalWorkerOptions.workerSrc = '';

/**
 * Custom CanvasFactory for pdfjs-dist v3 using @napi-rs/canvas so pdfjs-dist
 * never falls back to `require('canvas')` when rendering embedded images/masks.
 */
class NapiCanvasFactory {
  create(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const canvas = createCanvas(w, h);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(canvasAndContext: { canvas: any; context: any }, width: number, height: number) {
    canvasAndContext.canvas.width = Math.max(1, Math.floor(width));
    canvasAndContext.canvas.height = Math.max(1, Math.floor(height));
  }

  destroy(canvasAndContext: { canvas: any; context: any }) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

export interface RenderedPage {
  pageNumber: number;
  imageBuffer: Buffer;
  width: number;
  height: number;
  error?: string;
}

/**
 * Render a specific PDF page to an image buffer
 */
export async function renderPdfPage(
  pdfBuffer: Buffer,
  pageNumber: number,
  options: { scale?: number } = {}
): Promise<RenderedPage | null> {
  const scale = options.scale || 2.0; // Higher scale = better OCR quality

  let pdfDoc: any = null;
  try {
    // Load the PDF document with @napi-rs/canvas factory
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
      useSystemFonts: true,
      canvasFactory: new NapiCanvasFactory(),
    } as any);

    pdfDoc = await loadingTask.promise;

    // Get the specific page
    const page = await pdfDoc.getPage(pageNumber);

    // Get viewport with scale
    const viewport = page.getViewport({ scale });

    // Create canvas
    const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
    const context = canvas.getContext('2d');

    // Render the page
    const renderContext = {
      canvasContext: context as any,
      viewport: viewport,
    };

    await page.render(renderContext).promise;

    // Convert canvas to buffer
    const imageBuffer = canvas.toBuffer('image/png');

    logger.info(
      {
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        bufferSize: imageBuffer.length,
      },
      'PDF page rendered successfully'
    );

    return {
      pageNumber,
      imageBuffer,
      width: viewport.width,
      height: viewport.height,
    };
  } catch (err: any) {
    logger.error({ pageNumber, err: err.message }, 'PDF page rendering failed');
    return {
      pageNumber,
      imageBuffer: Buffer.alloc(0),
      width: 0,
      height: 0,
      error: err.message,
    };
  } finally {
    if (pdfDoc) {
      try {
        await (pdfDoc as any).destroy?.();
      } catch {
        // ignore cleanup error
      }
    }
  }
}

/**
 * Render multiple PDF pages to image buffers
 */
export async function renderPdfPages(
  pdfBuffer: Buffer,
  pageNumbers: number[],
  options: { scale?: number; maxConcurrent?: number } = {}
): Promise<RenderedPage[]> {
  const maxConcurrent = options.maxConcurrent || 3;
  const results: RenderedPage[] = [];

  logger.info({ count: pageNumbers.length }, 'Rendering multiple PDF pages');

  // Process in batches to avoid memory issues
  for (let i = 0; i < pageNumbers.length; i += maxConcurrent) {
    const batch = pageNumbers.slice(i, i + maxConcurrent);
    const batchResults = await Promise.all(
      batch.map((pageNum) => renderPdfPage(pdfBuffer, pageNum, options))
    );
    results.push(...batchResults.filter((r): r is RenderedPage => r !== null));
  }

  logger.info({ rendered: results.length }, 'Batch rendering completed');

  return results;
}

/**
 * Get PDF page count
 */
export async function getPdfPageCount(pdfBuffer: Buffer): Promise<number> {
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(pdfBuffer),
    });

    const pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    await (pdfDoc as any).destroy?.();

    return pageCount;
  } catch (err: any) {
    logger.error({ err: err.message }, 'Failed to get PDF page count');
    return 0;
  }
}
