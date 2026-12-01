import { describe, it, expect } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { parseResumeBuffer } from '../lib/resumeParser';
import { renderPdfPage } from '../lib/pdfRenderer';
import { verifyCvContent } from '../lib/cvVerifier';

function renderTextImage(lines: string[]): Buffer {
  const canvas = createCanvas(1000, 600);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 1000, 600);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 28px Arial';
  let y = 80;
  for (const line of lines) {
    ctx.fillText(line, 60, y);
    y += 55;
  }
  return canvas.toBuffer('image/png');
}

describe('Scanned Multi-Page PDF OCR (Real Tesseract + @napi-rs/canvas)', () => {
  it('renders a 2-page raster-only PDF and extracts both page markers via OCR', async () => {
    const img1 = renderTextImage([
      'VIKRAMADITYA RAO',
      'Email: vikram.rao@example.com',
      'Phone: +91 9822011223',
      'Work Experience: Senior Software Engineer',
      'PAGE_ONE_MARKER_ALPHA',
    ]);
    const img2 = renderTextImage([
      'Education: B.Tech Computer Science, NIT Surathkal',
      'Skills: TypeScript, React, Node.js, PostgreSQL',
      'Projects: Cloud Pipeline',
      'PAGE_TWO_MARKER_OMEGA',
    ]);

    const pdfDoc = await PDFDocument.create();
    for (const imgBytes of [img1, img2]) {
      const png = await pdfDoc.embedPng(imgBytes);
      const page = pdfDoc.addPage([1000, 600]);
      page.drawImage(png, { x: 0, y: 0, width: 1000, height: 600 });
    }
    const pdfBytes = Buffer.from(await pdfDoc.save());

    const parsed = await parseResumeBuffer(pdfBytes, 'scanned_cv.pdf');
    expect(parsed.totalPages).toBe(2);
    expect(parsed.ocrApplied).toBe(true);
    expect(parsed.text).toContain('ALPHA');
    expect(parsed.text).toContain('OMEGA');

    const verification = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(verification.isCv).toBe(true);
    expect(verification.status).toBe('cv_verified');
  }, 60000);

  it('handles corrupt PDF bytes safely in renderPdfPage without crashing', async () => {
    const result = await renderPdfPage(Buffer.from('not-a-valid-pdf'), 1);
    expect(result).not.toBeNull();
    expect(result?.imageBuffer.length).toBe(0);
    expect(result?.error).toBeTruthy();
  });
});
