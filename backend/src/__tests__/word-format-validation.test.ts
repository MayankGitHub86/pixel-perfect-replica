import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parseResumeBuffer } from '../lib/resumeParser';
import { verifyCvContent } from '../lib/cvVerifier';

async function buildDocxBuffer(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`
  );
  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`)
    .join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>${bodyXml}</w:body>
    </w:document>`
  );
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
}

describe('Word Format (DOCX & Legacy DOC) + Strict CV Validation', () => {
  it('accepts a genuine DOCX resume', async () => {
    const buf = await buildDocxBuffer([
      'Aarav Sharma',
      'Email: aarav.sharma@example.com | Phone: +91 9876543210',
      'Work Experience: Senior Software Engineer at CloudTech (2021-Present)',
      'Education: B.Tech Computer Science, IIT Madras',
      'Skills: TypeScript, React, Node.js, PostgreSQL, Docker',
    ]);
    const parsed = await parseResumeBuffer(buf, 'aarav_resume.docx');
    expect(parsed.format).toBe('docx');
    const res = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(res.isCv).toBe(true);
    expect(res.status).toBe('cv_verified');
  });

  it('rejects a DOCX invoice even when named Candidate_CV.docx', async () => {
    const buf = await buildDocxBuffer([
      'TAX INVOICE',
      'Invoice No: INV-2026-555',
      'Bill To: Global Corp',
      'Subtotal: $2,500.00 | Amount Due: $2,500.00',
      'Payment Terms: Net 30 | GSTIN: 27AABCU9603R1ZM',
    ]);
    const parsed = await parseResumeBuffer(buf, 'Candidate_CV.docx');
    expect(parsed.format).toBe('docx');
    const res = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
  });

  it('rejects a DOCX restaurant menu even when named Resume.docx', async () => {
    const buf = await buildDocxBuffer([
      'BISTRO MENU - Dine-In & Takeaway',
      'Appetizers: Garlic Bread, Bruschetta',
      'Main Course: Grilled Salmon, Pasta Alfredo',
      'Desserts: Tiramisu | Beverages: Espresso',
    ]);
    const parsed = await parseResumeBuffer(buf, 'Resume.docx');
    expect(parsed.format).toBe('docx');
    const res = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
  });

  it('rejects corrupt DOCX bytes safely', async () => {
    const corrupt = Buffer.from('PK\x03\x04corrupt-zip-data');
    const parsed = await parseResumeBuffer(corrupt, 'corrupt.docx');
    expect(parsed.error).toBeTruthy();
    const res = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(res.isCv).toBe(false);
  });

  it('explicitly rejects legacy binary .doc as unsupported instead of treating it as DOCX', async () => {
    // OLE2 Compound File Binary Format magic bytes: D0 CF 11 E0 A1 B1 1A E1
    const legacyDoc = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const parsed = await parseResumeBuffer(legacyDoc, 'legacy_resume.doc');
    expect(parsed.format).toBe('doc');
    expect(parsed.text).toBe('');
    expect(parsed.error).toContain('unsupported');
    const res = verifyCvContent(parsed.text, parsed.pages, parsed.error);
    expect(res.isCv).toBe(false);
  });

  it('does NOT falsely reject a genuine CV that includes a Certifications section', () => {
    const cvWithCerts = `
      Karan Malhotra
      Email: karan.malhotra@example.com | Phone: +91 9811122334
      Work Experience:
      Cloud Architect at InfraScale (2020 - Present)
      Education:
      B.Tech in Electronics, DTU (2019)
      Skills:
      AWS, Kubernetes, Terraform, TypeScript, Node.js
      Certifications:
      - AWS Certified Solutions Architect
      - Certified Kubernetes Administrator (CKA)
      - Certificate of Excellence in Cloud Security
    `;
    const res = verifyCvContent(cvWithCerts);
    expect(res.isCv).toBe(true);
    expect(res.status).toBe('cv_verified');
  });
});
