/**
 * Advanced Education Extraction
 * 
 * Extracts all formal educational qualifications from CV text
 * Supports: Bachelor's, Master's, M.Phil, PhD, and equivalent degrees
 */

export interface EducationQualification {
  degree: string;              // B.Tech, M.Sc., PhD, etc.
  specialization?: string;     // Computer Science, Data Science, etc.
  institution?: string;        // University or college name
  startYear?: number;          // When available
  completionYear?: number;     // Graduation year
  expectedYear?: number;       // For pursuing degrees
  status: 'completed' | 'pursuing' | 'discontinued' | 'unclear';
  confidence: number;          // 0.0 - 1.0
  sourceText: string;          // Supporting evidence
  pageNumber?: number;         // For multi-page PDFs
}

// Comprehensive degree patterns
const DEGREE_PATTERNS = {
  // Bachelor's degrees
  bachelors: [
    /\b(?:Bachelor(?:'s)?|B\.?)\s*(?:of|in)?\s*(?:Technology|Tech\.?|Engineering|Eng\.?|Science|Sc\.?|Computer\s+Applications?|Business\s+Administration|Arts?)\b/gi,
    /\bB\.?Tech\.?\b/gi,
    /\bB\.?E\.?\b/gi,
    /\bB\.?Sc\.?\b/gi,
    /\bBCA\b/gi,
    /\bBBA\b/gi,
    /\bBA\b(?!\s*(?:in|at|from))/gi, // BA but not "BA in" or "BA at"
  ],
  // Master's degrees
  masters: [
    /\b(?:Master(?:'s)?|M\.?)\s*(?:of|in)?\s*(?:Technology|Tech\.?|Engineering|Eng\.?|Science|Sc\.?|Computer\s+Applications?|Business\s+Administration|Arts?|Philosophy|Phil\.?)\b/gi,
    /\bM\.?Tech\.?\b/gi,
    /\bM\.?E\.?\b/gi,
    /\bM\.?Sc\.?\b/gi,
    /\bMCA\b/gi,
    /\bMBA\b/gi,
    /\bMA\b(?!\s*(?:in|at|from))/gi,
    /\bM\.?Phil\.?\b/gi,
  ],
  // Doctoral degrees
  phd: [
    /\b(?:Doctor\s+of\s+Philosophy|Ph\.?D\.?|Doctorate)\b/gi,
  ],
};

// Status indicators
const STATUS_PATTERNS = {
  pursuing: /\b(?:pursuing|current(?:ly)?|ongoing|in\s+progress|continuing|candidate|expected|tentative)\b/i,
  completed: /\b(?:completed|graduated|passed|finished|awarded|obtained|received)\b/i,
  discontinued: /\b(?:discontinued|dropped|left|incomplete)\b/i,
};

// Year extraction patterns
const YEAR_PATTERNS = [
  // "2020 - 2024", "2020-2024", "2020 – 2024"
  /(\d{4})\s*[-–—]\s*(\d{4})/,
  // "Expected 2027", "Graduation: 2025"
  /(?:expected|graduation|completion|passing|batch|class\s+of)\s*[:\-–—]?\s*(\d{4})/i,
  // "Graduated in 2024"
  /graduated\s+in\s+(\d{4})/i,
  // Standalone 4-digit year near education keywords
  /\b(19|20)\d{2}\b/,
];

/**
 * Extract all education qualifications from CV text
 */
export function extractEducation(
  text: string,
  pages?: Array<{ text: string; pageNumber: number }>
): EducationQualification[] {
  const qualifications: EducationQualification[] = [];

  // If we have page information, search each page
  const searchPages = pages || [{ text, pageNumber: 1 }];

  for (const page of searchPages) {
    // Find education section
    const eduSections = extractEducationSections(page.text);

    for (const section of eduSections) {
      // Extract degrees from this section
      const degrees = extractDegreesFromSection(section, page.pageNumber);
      qualifications.push(...degrees);
    }
  }

  // Deduplicate and sort by completion year (highest first)
  return deduplicateQualifications(qualifications);
}

/**
 * Extract education sections from text
 */
function extractEducationSections(text: string): string[] {
  const sections: string[] = [];

  // Pattern 1: Section with header
  const sectionPattern = /(?:^|\n)\s*(?:EDUCATION|ACADEMIC\s+(?:BACKGROUND|QUALIFICATIONS?|HISTORY)|ACADEMICS?|QUALIFICATIONS?)\s*[:\n]([\s\S]*?)(?=\n\s*(?:EXPERIENCE|WORK|EMPLOYMENT|PROJECTS?|SKILLS|CERTIFICATIONS?|ACHIEVEMENTS?|$))/gi;
  
  let match;
  while ((match = sectionPattern.exec(text)) !== null) {
    sections.push(match[1].trim());
  }

  // Pattern 2: If no section found, use full text
  if (sections.length === 0) {
    sections.push(text);
  }

  return sections;
}

/**
 * Extract degrees from a section of text
 */
function extractDegreesFromSection(
  sectionText: string,
  pageNumber: number
): EducationQualification[] {
  const qualifications: EducationQualification[] = [];

  // Split into logical blocks (by double newline or bullet points)
  const blocks = sectionText.split(/\n\s*\n|(?=\n\s*[•\-\*])/);

  for (const block of blocks) {
    const blockText = block.trim();
    if (!blockText) continue;

    // Try to find a degree in this block
    const degree = extractDegreeFromBlock(blockText, pageNumber);
    if (degree) {
      qualifications.push(degree);
    }
  }

  return qualifications;
}

/**
 * Extract a single degree from a block of text
 */
function extractDegreeFromBlock(
  blockText: string,
  pageNumber: number
): EducationQualification | null {
  let degreeName: string | null = null;
  let degreeType: 'bachelors' | 'masters' | 'phd' | null = null;

  // Find degree
  for (const [type, patterns] of Object.entries(DEGREE_PATTERNS)) {
    for (const pattern of patterns) {
      const match = blockText.match(pattern);
      if (match) {
        degreeName = match[0].trim();
        degreeType = type as any;
        break;
      }
    }
    if (degreeName) break;
  }

  if (!degreeName) return null;

  // Extract specialization (usually follows "in" or hyphen)
  const specializationMatch = blockText.match(/\b(?:in|of|-|–|—)\s+([A-Z][A-Za-z\s&,]+?)(?:\n|,|from|\(|$)/);
  const specialization = specializationMatch ? specializationMatch[1].trim() : undefined;

  // Extract institution
  const institution = extractInstitution(blockText);

  // Extract years
  const years = extractYears(blockText);

  // Determine status
  const status = determineStatus(blockText, years);

  // Calculate confidence
  const confidence = calculateConfidence(degreeName, institution, years, status);

  return {
    degree: degreeName,
    specialization,
    institution,
    startYear: years.start,
    completionYear: years.completion,
    expectedYear: years.expected,
    status,
    confidence,
    sourceText: blockText.substring(0, 200), // First 200 chars as evidence
    pageNumber,
  };
}

/**
 * Extract institution name
 */
function extractInstitution(text: string): string | undefined {
  // Common patterns
  const patterns = [
    // "from IIT Delhi", "at MIT"
    /(?:from|at)\s+([A-Z][A-Za-z\s,&]+?(?:University|Institute|College|School|IIT|IIM|NIT))/i,
    // Just the institution name
    /\b(Indian\s+Institute\s+of\s+Technology[,\s]+[A-Za-z]+|IIT[,\s]+[A-Za-z]+)\b/i,
    /\b([A-Z][A-Za-z\s,&]*(?:University|Institute|College|IIT|IIM|NIT))\b/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      let institution = match[1].trim();
      // Normalize IIT names
      if (institution.includes('Indian Institute of Technology')) {
        const city = institution.match(/Indian Institute of Technology[,\s]+([A-Za-z]+)/i);
        if (city) {
          institution = `IIT ${city[1]}`;
        }
      }
      return institution;
    }
  }

  return undefined;
}

/**
 * Extract years from text
 */
function extractYears(text: string): {
  start?: number;
  completion?: number;
  expected?: number;
} {
  const result: any = {};

  // Try range pattern first (2020-2024)
  const rangeMatch = text.match(/(\d{4})\s*[-–—]\s*(\d{4})/);
  if (rangeMatch) {
    const year1 = parseInt(rangeMatch[1], 10);
    const year2 = parseInt(rangeMatch[2], 10);
    
    if (year1 < year2) {
      result.start = year1;
      result.completion = year2;
    }
    return result;
  }

  // Try expected/graduation patterns
  const expectedMatch = text.match(/(?:expected|tentative|anticipated)\s*[:\-–—]?\s*(\d{4})/i);
  if (expectedMatch) {
    result.expected = parseInt(expectedMatch[1], 10);
    return result;
  }

  const gradMatch = text.match(/(?:graduation|graduated|completed|passing)\s*[:\-–—]?\s*(?:in|year)?\s*(\d{4})/i);
  if (gradMatch) {
    result.completion = parseInt(gradMatch[1], 10);
    return result;
  }

  // Extract standalone years
  const yearMatches = text.match(/\b(19|20)\d{2}\b/g);
  if (yearMatches) {
    const years = yearMatches.map(y => parseInt(y, 10))
      .filter(y => y >= 1980 && y <= 2035)
      .sort();
    
    if (years.length === 1) {
      result.completion = years[0];
    } else if (years.length >= 2) {
      result.start = years[0];
      result.completion = years[years.length - 1];
    }
  }

  return result;
}

/**
 * Determine degree status
 */
function determineStatus(
  text: string,
  years: { start?: number; completion?: number; expected?: number }
): 'completed' | 'pursuing' | 'discontinued' | 'unclear' {
  const lowerText = text.toLowerCase();

  if (STATUS_PATTERNS.pursuing.test(lowerText) || years.expected) {
    return 'pursuing';
  }

  if (STATUS_PATTERNS.completed.test(lowerText) || years.completion) {
    const currentYear = new Date().getFullYear();
    if (years.completion && years.completion <= currentYear) {
      return 'completed';
    }
    if (years.completion && years.completion > currentYear) {
      return 'pursuing';
    }
    return 'completed';
  }

  if (STATUS_PATTERNS.discontinued.test(lowerText)) {
    return 'discontinued';
  }

  return 'unclear';
}

/**
 * Calculate extraction confidence
 */
function calculateConfidence(
  degree: string,
  institution?: string,
  years?: any,
  status?: string
): number {
  let confidence = 0.5; // Base confidence

  if (degree) confidence += 0.2;
  if (institution) confidence += 0.15;
  if (years?.completion || years?.expected) confidence += 0.15;
  if (status && status !== 'unclear') confidence += 0.1;

  return Math.min(confidence, 1.0);
}

/**
 * Deduplicate and sort qualifications
 */
function deduplicateQualifications(
  qualifications: EducationQualification[]
): EducationQualification[] {
  // Remove duplicates based on degree + institution
  const seen = new Set<string>();
  const unique: EducationQualification[] = [];

  for (const qual of qualifications) {
    const key = `${qual.degree}|${qual.institution || 'unknown'}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(qual);
    }
  }

  // Sort: PhD > Masters > Bachelors, then by completion year (newest first)
  return unique.sort((a, b) => {
    const levelA = a.degree.match(/phd|doctor/i) ? 3 : a.degree.match(/master|m\./i) ? 2 : 1;
    const levelB = b.degree.match(/phd|doctor/i) ? 3 : b.degree.match(/master|m\./i) ? 2 : 1;
    
    if (levelA !== levelB) return levelB - levelA;
    
    const yearA = a.completionYear || a.expectedYear || 0;
    const yearB = b.completionYear || b.expectedYear || 0;
    return yearB - yearA;
  });
}

/**
 * Format education for Excel (existing graduationYear column)
 * 
 * Examples:
 * - "B.Tech - Computer Science (2021)"
 * - "B.Tech - CS (2021); M.Tech - Data Science (2023)"
 * - "PhD - Pursuing (Expected 2027)"
 */
export function formatEducationForExcel(
  qualifications: EducationQualification[]
): string {
  if (qualifications.length === 0) return '';

  return qualifications
    .filter(q => q.confidence >= 0.6) // Only include high-confidence
    .map(q => {
      let formatted = q.degree;
      
      if (q.specialization) {
        formatted += ` - ${q.specialization}`;
      }
      
      if (q.status === 'pursuing' && q.expectedYear) {
        formatted += ` (Pursuing, Expected ${q.expectedYear})`;
      } else if (q.completionYear) {
        formatted += ` (${q.completionYear})`;
      } else if (q.status === 'pursuing') {
        formatted += ' (Pursuing)';
      }
      
      return formatted;
    })
    .join('; ');
}

/**
 * Format degree names only for Excel degree column
 * 
 * Examples:
 * - "B.Tech - Computer Science"
 * - "B.Tech - CS; M.Tech - Data Science; PhD - AI"
 */
export function formatDegreeForExcel(
  qualifications: EducationQualification[]
): string {
  if (qualifications.length === 0) return '';

  return qualifications
    .filter(q => q.confidence >= 0.6)
    .map(q => {
      let formatted = q.degree;
      if (q.specialization) {
        formatted += ` - ${q.specialization}`;
      }
      return formatted;
    })
    .join('; ');
}

/**
 * Format college/institution names for Excel college column
 * 
 * Examples:
 * - "IIT Delhi"
 * - "IIT Delhi; IIT Bombay; Stanford University"
 * 
 * Note: Same institution repeated if multiple degrees from same place
 */
export function formatCollegeForExcel(
  qualifications: EducationQualification[]
): string {
  if (qualifications.length === 0) return '';

  return qualifications
    .filter(q => q.confidence >= 0.6)
    .map(q => q.institution || '')
    .join('; ');
}

/**
 * Format graduation years only for Excel graduationYear column
 * 
 * Examples:
 * - "2021"
 * - "2021; 2023; Expected 2027"
 */
export function formatGraduationYearForExcel(
  qualifications: EducationQualification[]
): string {
  if (qualifications.length === 0) return '';

  return qualifications
    .filter(q => q.confidence >= 0.6)
    .map(q => {
      if (q.status === 'pursuing' && q.expectedYear) {
        return `Expected ${q.expectedYear}`;
      } else if (q.completionYear) {
        return q.completionYear.toString();
      } else if (q.status === 'pursuing') {
        return 'Pursuing';
      }
      return '';
    })
    .join('; ');
}

/**
 * Get highest degree level for summary
 */
export function getHighestDegree(
  qualifications: EducationQualification[]
): string | null {
  if (qualifications.length === 0) return null;
  
  // Already sorted by level
  return qualifications[0].degree;
}
