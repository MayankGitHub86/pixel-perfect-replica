// backend/src/lib/ocrService.ts
// OCR service for extracting text from images and scanned PDFs

import * as Tesseract from 'tesseract.js';
import { logger } from '../logger';

export interface OCRResult {
  text: string;
  confidence: number;
  error?: string;
}

/**
 * Extract text from an image buffer using Tesseract OCR
 */
export async function extractTextFromImage(
  imageBuffer: Buffer,
  options: { lang?: string } = {}
): Promise<OCRResult> {
  const lang = options.lang || 'eng';
  
  try {
    logger.info({ lang, size: imageBuffer.length }, 'Starting OCR on image buffer');
    
    const worker = await Tesseract.createWorker(lang, 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          logger.debug({ progress: m.progress }, 'OCR progress');
        }
      },
    });

    const result = await worker.recognize(imageBuffer);
    
    await worker.terminate();

    const extractedText = result.data.text || '';
    const confidence = result.data.confidence || 0;

    logger.info(
      { confidence, textLength: extractedText.length },
      'OCR completed successfully'
    );

    return {
      text: extractedText,
      confidence,
    };
  } catch (err: any) {
    logger.error({ err: err.message }, 'OCR extraction failed');
    return {
      text: '',
      confidence: 0,
      error: err.message,
    };
  }
}

/**
 * Batch OCR for multiple images (e.g., PDF pages)
 */
export async function extractTextFromImages(
  imageBuffers: Buffer[],
  options: { lang?: string } = {}
): Promise<OCRResult[]> {
  const lang = options.lang || 'eng';
  
  logger.info({ count: imageBuffers.length, lang }, 'Starting batch OCR');

  const results: OCRResult[] = [];

  try {
    const worker = await Tesseract.createWorker(lang);

    for (let i = 0; i < imageBuffers.length; i++) {
      try {
        const result = await worker.recognize(imageBuffers[i]);
        results.push({
          text: result.data.text || '',
          confidence: result.data.confidence || 0,
        });
        logger.info({ page: i + 1, confidence: result.data.confidence }, 'OCR page completed');
      } catch (err: any) {
        logger.warn({ page: i + 1, err: err.message }, 'OCR page failed');
        results.push({
          text: '',
          confidence: 0,
          error: err.message,
        });
      }
    }

    await worker.terminate();
  } catch (err: any) {
    logger.error({ err: err.message }, 'Batch OCR worker initialization failed');
  }

  return results;
}
