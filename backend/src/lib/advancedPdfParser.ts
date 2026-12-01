// backend/src/lib/advancedPdfParser.ts
// Complete PDF parsing with OCR, multi-page support, and page classification

import { logger } from '../logger';
import { renderPdfPages } from './pdfRenderer';
import { extractTextFromImages } from './ocrService';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pathToFileURL } from 'url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
).href;

export interface PDFPageContent {
  pageNumber: number;
  text: string;
  wordCount: number;
  hasSelectableText: boolean;
  ocrApplied: boolean;
  ocrConfidence?: number;
  pageType?: 'resume' | 'certificate' | 'marksheet' | 'experience_letter' | 'other' | 'unknown';
  extractionSource: 'text' | 'ocr' | 'both';
}

export interface AdvancedPDFParseResult {
  pages: PDFPageContent[];
  combinedText: string;
  totalPages: number;
  pagesWithText: number;
  pagesRequiringOCR: number;
  wordCount: number;
  isScanned: boolean;
  error?: string;
}

const TEXT_THRESHOLD = 50;

/**
 * Extract text from a specific PDF page using PDF.js
 */
async function extractPageText(pdfDoc: any, pageNumber: number): Promise<string> {
  try {
    const page = await pdfDoc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const text = textContent.items.map((item: any) => item.str).join(' ');
    return text;
  } catch (err: any) {
    logger.warn({ pageNumber, err: err.message }, 'Page text extraction failed');
    return '';
  }
}

/**
 * Parse PDF with complete multi-page analysis and OCR fallback
 */
export async function parseAdvancedPDF(buffer: Buffer): Promise<AdvancedPDFParseResult> {
  try {
    logger.info({ size: buffer.length }, 'Starting advanced PDF parsing');

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    });

    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;

    logger.info({ totalPages }, 'PDF loaded');

    const pageContents: PDFPageContent[] = [];
    const pagesToRender: number[] = [];

    // Extract text from each page
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const pageText = await extractPageText(pdfDoc, pageNum);
      const cleanText = pageText.trim();
      const hasSelectableText = cleanText.length > TEXT_THRESHOLD;
      const wordCount = cleanText.split(/\s+/).filter(w => w).length;

      pageContents.push({
        pageNumber: pageNum,
        text: cleanText,
        wordCount,
        hasSelectableText,
        ocrApplied: false,
        extractionSource: hasSelectableText ? 'text' : 'ocr',
      });

      if (!hasSelectableText) {
        pagesToRender.push(pageNum);
      }
    }

    await (pdfDoc as any).destroy?.();

    // Apply OCR to pages lacking text
    const pagesRequiringOCR = pagesToRender.length;

    if (pagesRequiringOCR > 0) {
      logger.info({ pagesRequiringOCR }, 'Applying OCR');

      try {
        const renderedPages = await renderPdfPages(buffer, pagesToRender, { scale: 2.0 });
        const imageBuffers = renderedPages
          .filter(rp => rp.imageBuffer.length > 0)
          .map(rp => rp.imageBuffer);

        if (imageBuffers.length > 0) {
          const ocrResults = await extractTextFromImages(imageBuffers);

          let ocrIndex = 0;
          for (const pageNum of pagesToRender) {
            const pageContent = pageContents.find(p => p.pageNumber === pageNum);
            if (pageContent && ocrIndex < ocrResults.length) {
              const ocrResult = ocrResults[ocrIndex];
              pageContent.text = ocrResult.text || '';
              pageContent.wordCount = pageContent.text.split(/\s+/).filter(w => w).length;
              pageContent.ocrApplied = true;
              pageContent.ocrConfidence = ocrResult.confidence;
              pageContent.hasSelectableText = pageContent.wordCount > 10;
              pageContent.extractionSource = 'ocr';
              ocrIndex++;
            }
          }
        }
      } catch (ocrErr: any) {
        logger.warn({ err: ocrErr.message }, 'OCR failed');
      }
    }

    // Classify pages
    for (const page of pageContents) {
      page.pageType = classifyPage(page.text);
    }

    const combinedText = pageContents
      .map(p => `=== PAGE ${p.pageNumber} (${p.pageType}) ===\n${p.text}`)
      .join('\n\n');

    const totalWordCount = pageContents.reduce((sum, p) => sum + p.wordCount, 0);
    const pagesWithText = pageContents.filter(p => p.wordCount > 10).length;
    const isScanned = pagesWithText < totalPages / 2;

    logger.info({ totalPages, pagesWithText, pagesRequiringOCR, isScanned }, 'PDF parsing completed');

    return {
      pages: pageContents,
      combinedText,
      totalPages,
      pagesWithText,
      pagesRequiringOCR,
      wordCount: totalWordCount,
      isScanned,
    };
  } catch (err: any) {
    logger.error({ err: err.message }, 'Advanced PDF parsing failed');
    return {
      pages: [],
      combinedText: '',
      totalPages: 0,
      pagesWithText: 0,
      pagesRequiringOCR: 0,
      wordCount: 0,
      isScanned: false,
      error: err.message,
    };
  }
}

function classifyPage(text: string): PDFPageContent['pageType'] {
  const lowerText = text.toLowerCase();

  if (
    (lowerText.includes('certificate') || lowerText.includes('certify')) &&
    (lowerText.includes('awarded') || lowerText.includes('hereby') || lowerText.includes('completion'))
  ) {
    return 'certificate';
  }

  if (
    (lowerText.includes('marksheet') || lowerText.includes('transcript')) &&
    (lowerText.includes('semester') || lowerText.includes('grade') || lowerText.includes('marks'))
  ) {
    return 'marksheet';
  }

  if (
    (lowerText.includes('experience') || lowerText.includes('employment')) &&
    (lowerText.includes('certify') || lowerText.includes('worked') || lowerText.includes('employed'))
  ) {
    return 'experience_letter';
  }

  if (
    (lowerText.includes('resume') || lowerText.includes('curriculum vitae')) &&
    (lowerText.includes('education') || lowerText.includes('experience') || lowerText.includes('skills'))
  ) {
    return 'resume';
  }

  const resumeKeywords = ['education', 'experience', 'skills', 'projects'];
  const matchedKeywords = resumeKeywords.filter(kw => lowerText.includes(kw)).length;

  if (matchedKeywords >= 3) return 'resume';
  if (text.length > 200) return 'other';

  return 'unknown';
}

export async function parseImageWithOCR(buffer: Buffer): Promise<string> {
  try {
    const { extractTextFromImage } = await import('./ocrService');
    const ocrResult = await extractTextFromImage(buffer);
    return ocrResult.text;
  } catch (err: any) {
    logger.error({ err: err.message }, 'Image OCR failed');
    return '';
  }
}
