/**
 * Multi-signal CV Verification Engine.
 *
 * Inspects actual extracted document text and page structure (never email subject
 * or attachment filename) to determine whether a document is a genuine CV/resume,
 * a non-CV (invoice, menu, receipt, brochure, offer letter, etc.), corrupt/encrypted,
 * or contains multiple distinct candidate CVs.
 */

export type VerificationStatus =
  | 'cv_verified'
  | 'rejected_not_cv'
  | 'rejected_invalid_file'
  | 'manual_review_required';

export interface PageText {
  pageNumber: number;
  text: string;
}

export interface CvSegment {
  startPage: number;
  endPage: number;
  text: string;
}

export interface CvVerificationResult {
  isCv: boolean;
  status: VerificationStatus;
  confidence: number; // 0..1
  reason: string;
  signals: {
    hasContactInfo: boolean;
    hasExperience: boolean;
    hasEducation: boolean;
    hasSkills: boolean;
    hasSummaryOrProjects: boolean;
    negativeMatches: string[];
  };
  segments: CvSegment[];
}

const NEGATIVE_PATTERNS: Array<{ label: string; regex: RegExp; weight: number }> = [
  {
    label: 'invoice',
    regex: /\b(invoice\s*(?:no|number|#|:)|tax\s+invoice|bill\s+to|subtotal|amount\s+due|payment\s+terms|gstin|vat\s+no)\b/i,
    weight: 0.45,
  },
  {
    label: 'receipt',
    regex: /\b(receipt\s*(?:no|#)|total\s+paid|change\s+due|cashier|thank\s+you\s+for\s+your\s+purchase)\b/i,
    weight: 0.45,
  },
  {
    label: 'menu',
    regex: /\b(appetizers|main\s+course|desserts|beverages|starters|chef'?s\s+special|dine[\s-]in|takeaway)\b/i,
    weight: 0.45,
  },
  {
    label: 'offer_letter',
    regex: /\b(we\s+are\s+pleased\s+to\s+offer\s+you|offer\s+of\s+employment|joining\s+date|ctc\s+per\s+annum|acceptance\s+of\s+offer)\b/i,
    weight: 0.4,
  },
  {
    label: 'certificate',
    regex: /\b(certificate\s+of\s+(?:completion|achievement|participation|appreciation)|this\s+is\s+to\s+certify\s+that|has\s+successfully\s+completed)\b/i,
    weight: 0.45,
  },
];

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_REGEX = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4}/;
const EXPERIENCE_REGEX =
  /\b(work\s+experience|professional\s+experience|employment\s+history|experience|internships?|software\s+engineer|developer|analyst|manager|consultant|worked\s+at|responsibilities)\b/i;
const EDUCATION_REGEX =
  /\b(education|academic\s+background|qualification|bachelor|master|b\.?tech|m\.?tech|b\.?e\.?|b\.?sc|m\.?sc|bca|mca|mba|ph\.?d|university|college|institute|cgpa|gpa)\b/i;
const SKILLS_REGEX =
  /\b(skills|technical\s+skills|core\s+competencies|technologies|programming\s+languages|frameworks|tools|typescript|javascript|python|java|react|node\.?js|sql|aws|docker)\b/i;
const SUMMARY_PROJECTS_REGEX =
  /\b(summary|objective|profile|about\s+me|projects|certifications|achievements|publications|languages)\b/i;

/**
 * Checks whether a parser error indicates a corrupt or password-protected file.
 */
export function classifyParserError(errorMessage?: string): VerificationStatus | null {
  if (!errorMessage) return null;
  const lower = errorMessage.toLowerCase();
  if (
    lower.includes('password') ||
    lower.includes('encrypted') ||
    lower.includes('corrupt') ||
    lower.includes('invalid pdf') ||
    lower.includes('bad xref') ||
    lower.includes('unexpected end') ||
    lower.includes('empty')
  ) {
    return 'rejected_invalid_file';
  }
  return 'manual_review_required';
}

/**
 * Verifies whether extracted document text represents a genuine CV/resume.
 */
export function verifyCvContent(
  text: string,
  pages?: PageText[],
  parserError?: string
): CvVerificationResult {
  const errStatus = classifyParserError(parserError);
  if (errStatus && (!text || text.trim().length < 50)) {
    return {
      isCv: false,
      status: errStatus,
      confidence: 0,
      reason: parserError || 'Invalid or unreadable document',
      signals: {
        hasContactInfo: false,
        hasExperience: false,
        hasEducation: false,
        hasSkills: false,
        hasSummaryOrProjects: false,
        negativeMatches: [],
      },
      segments: [],
    };
  }

  const trimmed = (text || '').trim();
  if (trimmed.length < 50) {
    return {
      isCv: false,
      status: 'rejected_invalid_file',
      confidence: 0,
      reason: 'Document text is empty or too short (< 50 chars)',
      signals: {
        hasContactInfo: false,
        hasExperience: false,
        hasEducation: false,
        hasSkills: false,
        hasSummaryOrProjects: false,
        negativeMatches: [],
      },
      segments: [],
    };
  }

  const hasEmail = EMAIL_REGEX.test(trimmed);
  const hasPhone = PHONE_REGEX.test(trimmed);
  const hasContactInfo = hasEmail || hasPhone;
  const hasExperience = EXPERIENCE_REGEX.test(trimmed);
  const hasEducation = EDUCATION_REGEX.test(trimmed);
  const hasSkills = SKILLS_REGEX.test(trimmed);
  const hasSummaryOrProjects = SUMMARY_PROJECTS_REGEX.test(trimmed);

  let score = 0;
  if (hasContactInfo) score += 0.25;
  if (hasExperience) score += 0.25;
  if (hasEducation) score += 0.2;
  if (hasSkills) score += 0.2;
  if (hasSummaryOrProjects) score += 0.1;

  const negativeMatches: string[] = [];
  for (const neg of NEGATIVE_PATTERNS) {
    if (neg.regex.test(trimmed)) {
      negativeMatches.push(neg.label);
      score -= neg.weight;
    }
  }

  const confidence = Math.max(0, Math.min(1, Number(score.toFixed(2))));

  // Require at least 2 positive CV signals AND confidence >= 0.45 AND no dominant negative signal
  const positiveCount = [
    hasContactInfo,
    hasExperience,
    hasEducation,
    hasSkills,
    hasSummaryOrProjects,
  ].filter(Boolean).length;

  if (negativeMatches.length > 0 && confidence < 0.55) {
    return {
      isCv: false,
      status: 'rejected_not_cv',
      confidence,
      reason: `Document matched non-CV pattern(s): ${negativeMatches.join(', ')}`,
      signals: {
        hasContactInfo,
        hasExperience,
        hasEducation,
        hasSkills,
        hasSummaryOrProjects,
        negativeMatches,
      },
      segments: [],
    };
  }

  if ((!hasContactInfo && positiveCount < 3) || positiveCount < 2 || confidence < 0.45) {
    return {
      isCv: false,
      status: 'rejected_not_cv',
      confidence,
      reason: `Insufficient CV signals (signals=${positiveCount}, confidence=${confidence})`,
      signals: {
        hasContactInfo,
        hasExperience,
        hasEducation,
        hasSkills,
        hasSummaryOrProjects,
        negativeMatches,
      },
      segments: [],
    };
  }

  // Detect multiple CVs in one multi-page document if pages are provided
  const segments = splitMultiCvPages(pages, trimmed);

  return {
    isCv: true,
    status: 'cv_verified',
    confidence,
    reason: `Verified CV (signals=${positiveCount}, confidence=${confidence})`,
    signals: {
      hasContactInfo,
      hasExperience,
      hasEducation,
      hasSkills,
      hasSummaryOrProjects,
      negativeMatches,
    },
    segments,
  };
}

/**
 * Splits multi-page documents into separate CV segments when distinct candidate
 * emails appear on different pages.
 */
function splitMultiCvPages(pages: PageText[] | undefined, fullText: string): CvSegment[] {
  if (!pages || pages.length <= 1) {
    return [{ startPage: 1, endPage: pages?.length || 1, text: fullText }];
  }

  const segments: CvSegment[] = [];
  let currentStart = pages[0].pageNumber;
  let currentTexts: string[] = [];
  let currentEmail: string | null = null;

  for (const page of pages) {
    const emailMatch = page.text.match(EMAIL_REGEX);
    const pageEmail = emailMatch ? emailMatch[0].toLowerCase() : null;

    if (pageEmail && currentEmail && pageEmail !== currentEmail && currentTexts.length > 0) {
      segments.push({
        startPage: currentStart,
        endPage: page.pageNumber - 1,
        text: currentTexts.join('\n\n'),
      });
      currentStart = page.pageNumber;
      currentTexts = [page.text];
      currentEmail = pageEmail;
    } else {
      if (pageEmail && !currentEmail) {
        currentEmail = pageEmail;
      }
      currentTexts.push(page.text);
    }
  }

  if (currentTexts.length > 0) {
    segments.push({
      startPage: currentStart,
      endPage: pages[pages.length - 1].pageNumber,
      text: currentTexts.join('\n\n'),
    });
  }

  return segments;
}
