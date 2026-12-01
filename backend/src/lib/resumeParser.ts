// backend/src/lib/resumeParser.ts
// Universal resume text extraction with OCR, multi-page PDF support, and image processing

import { PDFParse } from 'pdf-parse';
import mammoth from 'mammoth';
import path from 'path';
import { logger } from '../logger';
import { detectFileType } from './fileTypeDetector';
import { parseAdvancedPDF, parseImageWithOCR, PDFPageContent } from './advancedPdfParser';

export interface ResumeParseResult {
  text: string;
  isScanned: boolean;
  wordCount: number;
  format: 'pdf' | 'docx' | 'doc' | 'image' | 'unknown';
  error?: string;
  pages?: PDFPageContent[];
  totalPages?: number;
  ocrApplied?: boolean;
  confidence?: number;
}

const SCANNED_TEXT_THRESHOLD_CHARS = 50;

/**
 * Sanitize text to ensure valid UTF-8 encoding for PostgreSQL.
 * Removes invalid UTF-8 sequences and control characters.
 */
function sanitizeUtf8(text: string): string {
  if (!text) return '';
  
  // Remove null bytes and other problematic control characters
  let sanitized = text.replace(/\x00/g, ''); // Remove NULL bytes
  
  // Remove invalid UTF-8 sequences by encoding and decoding
  const buffer = Buffer.from(sanitized, 'utf8');
  sanitized = buffer.toString('utf8');
  
  // Remove or replace common problematic characters
  sanitized = sanitized
    .replace(/\uFFFD/g, '') // Remove replacement character
    .replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F]/g, '') // Remove control chars except \t, \n, \r
    .trim();
  
  return sanitized;
}

/**
 * Extract plain text from PDF buffer with advanced OCR support
 */
export async function parsePdfBuffer(buffer: Buffer): Promise<ResumeParseResult> {
  try {
    logger.info({ size: buffer.length }, 'Parsing PDF with advanced features');

    // Use advanced PDF parser with OCR
    const advancedResult = await parseAdvancedPDF(buffer);

    if (advancedResult.error) {
      throw new Error(advancedResult.error);
    }

    const sanitizedText = sanitizeUtf8(advancedResult.combinedText);
    const ocrPagesCount = advancedResult.pages.filter(p => p.ocrApplied).length;

    return {
      text: sanitizedText,
      isScanned: advancedResult.isScanned,
      wordCount: advancedResult.wordCount,
      format: 'pdf',
      pages: advancedResult.pages,
      totalPages: advancedResult.totalPages,
      ocrApplied: ocrPagesCount > 0,
    };
  } catch (err: any) {
    logger.warn({ err: err.message }, 'Advanced PDF parsing failed, falling back to basic parser');

    // Fallback to basic parsing
    let parser: PDFParse | null = null;
    try {
      parser = new PDFParse({ data: buffer });
      const textResult = await parser.getText();
      const rawText = textResult.text || '';
      const sanitizedText = sanitizeUtf8(rawText);
      const trimmedText = sanitizedText.trim();
      const wordCount = trimmedText ? trimmedText.split(/\s+/).length : 0;
      const numPages = textResult.total || 0;

      const isScanned = numPages > 0 && trimmedText.length < SCANNED_TEXT_THRESHOLD_CHARS;

      return {
        text: trimmedText,
        isScanned,
        wordCount,
        format: 'pdf',
        totalPages: numPages,
      };
    } catch (fallbackErr: any) {
      logger.error({ err: fallbackErr.message }, 'PDF parsing completely failed');
      return {
        text: '',
        isScanned: false,
        wordCount: 0,
        format: 'pdf',
        error: `PDF parse failure: ${fallbackErr.message}`,
      };
    } finally {
      if (parser) {
        await parser.destroy().catch(() => {});
      }
    }
  }
}

/**
 * Extract plain text from DOCX buffer.
 */
export async function parseDocxBuffer(buffer: Buffer): Promise<ResumeParseResult> {
  try {
    const result = await mammoth.extractRawText({ buffer });
    const rawText = result.value || '';
    const sanitizedText = sanitizeUtf8(rawText);
    const trimmedText = sanitizedText.trim();
    const wordCount = trimmedText ? trimmedText.split(/\s+/).length : 0;

    return {
      text: trimmedText,
      isScanned: false,
      wordCount,
      format: 'docx',
    };
  } catch (err: any) {
    logger.warn({ err: err.message }, 'Failed to parse DOCX resume buffer');
    return {
      text: '',
      isScanned: false,
      wordCount: 0,
      format: 'docx',
      error: `DOCX parse failure: ${err.message}`,
    };
  }
}

/**
 * Extract plain text from image buffer with OCR
 */
export async function parseImageBuffer(buffer: Buffer): Promise<ResumeParseResult> {
  try {
    logger.info({ size: buffer.length }, 'Parsing image with OCR');

    const text = await parseImageWithOCR(buffer);
    const sanitizedText = sanitizeUtf8(text);
    const wordCount = sanitizedText.split(/\s+/).filter(w => w).length;

    return {
      text: sanitizedText,
      isScanned: true, // All images require OCR
      wordCount,
      format: 'image',
      ocrApplied: true,
      confidence: wordCount > 50 ? 0.8 : 0.5, // Basic confidence estimate
    };
  } catch (err: any) {
    logger.error({ err: err.message }, 'Image parsing failed');
    return {
      text: '',
      isScanned: true,
      wordCount: 0,
      format: 'image',
      error: `Image parse failure: ${err.message}`,
    };
  }
}

/**
 * Generic resume buffer parser with intelligent format detection
 */
export async function parseResumeBuffer(
  buffer: Buffer,
  filename: string
): Promise<ResumeParseResult> {
  // Detect actual file type by magic bytes
  const fileType = await detectFileType(buffer, filename);

  logger.info(
    { detectedType: fileType.detectedType, confidence: fileType.confidence },
    'File type detected'
  );

  if (!fileType.isSupported) {
    return {
      text: '',
      isScanned: false,
      wordCount: 0,
      format: 'unknown',
      error: `Unsupported file type: ${fileType.detectedType}`,
    };
  }

  // Route to appropriate parser
  if (fileType.detectedType === 'pdf') {
    return parsePdfBuffer(buffer);
  } else if (fileType.detectedType === 'docx') {
    return parseDocxBuffer(buffer);
  } else if (fileType.detectedType === 'doc') {
    return {
      text: '',
      format: 'doc',
      isScanned: false,
      wordCount: 0,
      error: 'Legacy binary .doc format is unsupported; please convert to .docx or .pdf',
    };
  } else if (fileType.isImage) {
    return parseImageBuffer(buffer);
  }

  return {
    text: '',
    isScanned: false,
    wordCount: 0,
    format: 'unknown',
    error: `Unsupported resume file type: ${fileType.detectedType}`,
  };
}
