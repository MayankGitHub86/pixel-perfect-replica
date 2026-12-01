// backend/src/lib/fileTypeDetector.ts
// Detect file types by magic bytes/signatures, not just extensions

import path from 'path';

export interface FileTypeResult {
  detectedType: string; // 'pdf', 'docx', 'doc', 'jpg', 'png', etc.
  mimeType: string;
  isImage: boolean;
  isDocument: boolean;
  isSupported: boolean;
  confidence: 'high' | 'medium' | 'low';
}

const SUPPORTED_TYPES = new Set([
  'pdf',
  'docx',
  'doc',
  'jpg',
  'jpeg',
  'png',
  'tiff',
  'tif',
  'bmp',
  'webp',
  'heic',
  'heif',
]);

const IMAGE_TYPES = new Set([
  'jpg',
  'jpeg',
  'png',
  'tiff',
  'tif',
  'bmp',
  'webp',
  'heic',
  'heif',
]);

const DOCUMENT_TYPES = new Set(['pdf', 'docx', 'doc']);

/**
 * Detect file type using magic bytes (file signature)
 */
export async function detectFileType(
  buffer: Buffer,
  filename?: string
): Promise<FileTypeResult> {
  let detectedType: string;
  let mimeType: string;
  let confidence: 'high' | 'medium' | 'low' = 'medium';

  // Check magic bytes for common formats
  if (buffer.length > 4 && buffer.toString('utf8', 0, 4) === '%PDF') {
    // PDF signature
    detectedType = 'pdf';
    mimeType = 'application/pdf';
    confidence = 'high';
  } else if (
    buffer.length > 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    // ZIP-based format (DOCX, etc.)
    // Check for DOCX-specific content
    if (buffer.toString('utf8').includes('word/')) {
      detectedType = 'docx';
      mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      detectedType = 'docx'; // Assume DOCX for ZIP files
      mimeType = 'application/zip';
    }
    confidence = 'high';
  } else if (
    buffer.length > 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    // MS Office legacy format (DOC)
    detectedType = 'doc';
    mimeType = 'application/msword';
    confidence = 'high';
  } else if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    // JPEG
    detectedType = 'jpg';
    mimeType = 'image/jpeg';
    confidence = 'high';
  } else if (
    buffer.length > 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    // PNG
    detectedType = 'png';
    mimeType = 'image/png';
    confidence = 'high';
  } else if (buffer.length > 4 && buffer.toString('utf8', 0, 2) === 'BM') {
    // BMP
    detectedType = 'bmp';
    mimeType = 'image/bmp';
    confidence = 'high';
  } else if (
    buffer.length > 12 &&
    buffer.toString('utf8', 8, 12) === 'WEBP'
  ) {
    // WEBP
    detectedType = 'webp';
    mimeType = 'image/webp';
    confidence = 'high';
  } else if (
    buffer.length > 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    // TIFF
    detectedType = 'tif';
    mimeType = 'image/tiff';
    confidence = 'high';
  } else if (filename) {
    // Fallback to extension-based detection
    const ext = path.extname(filename).toLowerCase().replace('.', '');
    detectedType = ext;
    mimeType = getMimeTypeFromExtension(ext);
    confidence = 'low';
  } else {
    detectedType = 'unknown';
    mimeType = 'application/octet-stream';
    confidence = 'low';
  }

  // Normalize JPEG variations
  if (detectedType === 'jpeg') detectedType = 'jpg';
  if (detectedType === 'tiff') detectedType = 'tif';

  return {
    detectedType,
    mimeType,
    isImage: IMAGE_TYPES.has(detectedType),
    isDocument: DOCUMENT_TYPES.has(detectedType),
    isSupported: SUPPORTED_TYPES.has(detectedType),
    confidence,
  };
}

function getMimeTypeFromExtension(ext: string): string {
  const mimeMap: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    tiff: 'image/tiff',
    tif: 'image/tiff',
    bmp: 'image/bmp',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
  };

  return mimeMap[ext.toLowerCase()] || 'application/octet-stream';
}

/**
 * Check if buffer contains a valid CV/resume document
 */
export function isLikelyCV(filename: string, sizeBytes: number): boolean {
  const ext = path.extname(filename).toLowerCase();
  
  // Too small to be a real CV
  if (sizeBytes < 1000) return false;
  
  // Too large (> 25MB) - likely not a CV
  if (sizeBytes > 25 * 1024 * 1024) return false;
  
  // Check filename patterns
  const cvKeywords = /resume|cv|curriculum|vitae|profile|bio/i;
  if (cvKeywords.test(filename)) return true;
  
  // If it's a supported document type, assume it might be a CV
  const supportedExts = ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.tif', '.tiff'];
  return supportedExts.includes(ext);
}
