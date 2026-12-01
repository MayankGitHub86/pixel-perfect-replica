import { describe, it, expect } from 'vitest';
import { verifyCvContent, classifyParserError } from '../lib/cvVerifier';

describe('Production Hardening: CV Verification Engine', () => {
  it('Case A: accepts a genuine 1-page CV with contact, experience, education, and skills', () => {
    const cvText = `
      Mayank Pandey
      Email: mayank@example.com | Phone: +91 9876543210
      Summary: Senior Full-Stack Developer with 4 years of experience.
      Work Experience:
      Software Engineer at TechCorp (2021 - Present)
      Education:
      B.Tech in Computer Science, IIT Delhi (2020)
      Skills: TypeScript, React, Node.js, PostgreSQL, Docker
    `;
    const res = verifyCvContent(cvText);
    expect(res.isCv).toBe(true);
    expect(res.status).toBe('cv_verified');
    expect(res.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('Case B: rejects an Invoice even if email subject claims it is a CV', () => {
    const invoiceText = `
      TAX INVOICE
      Invoice No: INV-2026-0042
      Bill To: Acme Corp
      Subtotal: $1,200.00
      Amount Due: $1,200.00
      Payment Terms: Net 30
      GSTIN: 27AABCU9603R1ZM
    `;
    const res = verifyCvContent(invoiceText);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
    expect(res.signals.negativeMatches).toContain('invoice');
  });

  it('Case C: rejects a restaurant menu even if filename is My_CV.pdf', () => {
    const menuText = `
      The Golden Spoon Bistro - Dine-In & Takeaway
      Appetizers: Garlic Bread, Bruschetta, Soup of the Day
      Main Course: Grilled Salmon, Pasta Alfredo, Paneer Tikka
      Desserts: Tiramisu, Chocolate Lava Cake
      Beverages: Fresh Lime Soda, Espresso
    `;
    const res = verifyCvContent(menuText);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
    expect(res.signals.negativeMatches).toContain('menu');
  });

  it('Case F: rejects an offer letter', () => {
    const offerText = `
      Dear Candidate,
      We are pleased to offer you the position of Software Engineer.
      Your joining date will be 1st July 2026.
      CTC per annum: 12,00,000 INR.
      Please sign below for acceptance of offer.
    `;
    const res = verifyCvContent(offerText);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
  });

  it('Case G: rejects empty or <50 char text as rejected_invalid_file', () => {
    const res = verifyCvContent('   short text   ');
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_invalid_file');
  });

  it('detects password-protected and corrupt PDFs from parser errors', () => {
    expect(classifyParserError('PDF parse failure: No password given / encrypted')).toBe('rejected_invalid_file');
    expect(classifyParserError('Invalid PDF structure: bad xref')).toBe('rejected_invalid_file');
    const res = verifyCvContent('', undefined, 'PDF is encrypted / password required');
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_invalid_file');
  });

  it('splits multiple distinct CVs inside one multi-page PDF', () => {
    const pages = [
      {
        pageNumber: 1,
        text: `
          Alice Johnson | alice@example.com | +1 555-111-2222
          Work Experience: Frontend Developer at WebCo
          Education: B.Sc Computer Science
          Skills: React, TypeScript, CSS
        `,
      },
      {
        pageNumber: 2,
        text: `
          Bob Smith | bob@example.com | +1 555-333-4444
          Work Experience: Backend Engineer at DataInc
          Education: M.Tech Software Engineering
          Skills: Python, PostgreSQL, AWS
        `,
      },
    ];
    const combined = pages.map((p) => p.text).join('\n\n');
    const res = verifyCvContent(combined, pages);
    expect(res.isCv).toBe(true);
    expect(res.segments.length).toBe(2);
    expect(res.segments[0].startPage).toBe(1);
    expect(res.segments[0].endPage).toBe(1);
    expect(res.segments[1].startPage).toBe(2);
    expect(res.segments[1].endPage).toBe(2);
  });

  it('rejects a certificate-only document', () => {
    const certText = `
      CERTIFICATE OF COMPLETION
      This is to certify that Rahul Sharma has successfully completed
      the Advanced Cloud Architecture Workshop on November 15, 2026.
      Issued by TechAcademy.
    `;
    const res = verifyCvContent(certText);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
    expect(res.signals.negativeMatches).toContain('certificate');
  });

  it('rejects a document with generic CV-like keywords but no genuine CV structure', () => {
    const genericText = `
      Welcome to our company portal. We value experience and skills in every team.
      Please review the annual handbook for more details on our policies.
    `;
    const res = verifyCvContent(genericText);
    expect(res.isCv).toBe(false);
    expect(res.status).toBe('rejected_not_cv');
  });

  it('accepts a fresh graduate CV with education, projects, and skills without employment history', () => {
    const gradCv = `
      Neha Patel
      Email: neha.patel@example.com | Phone: +91 9876501234
      Objective: Seeking an entry-level software engineering role.
      Education: B.Tech in Information Technology, NIT Surat (2026), CGPA 8.7
      Projects:
      - Smart Attendance System using React and Node.js
      - Distributed Task Queue in TypeScript
      Skills: TypeScript, JavaScript, React, Node.js, PostgreSQL, Git
    `;
    const res = verifyCvContent(gradCv);
    expect(res.isCv).toBe(true);
    expect(res.status).toBe('cv_verified');
  });
});
