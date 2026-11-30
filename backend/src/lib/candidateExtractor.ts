// backend/src/lib/candidateExtractor.ts
// Accurate rule-based and heuristic extraction of candidate profiles from resume text and email metadata.
// Strictly adheres to: "Never invent missing details. Use null for unavailable fields."

import { extractEducation, formatEducationForExcel, type EducationQualification } from './educationExtractor';

export interface ExtractedCandidate {
  name: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  skills: string[];
  degree: string | null;
  college: string | null;
  graduationYear: number | null;
  experienceYears: number | null;
  experience: string | null; // Full experience text description
  projects: string[];
  certifications: string[];
  appliedRole: string | null;
  confidence: number;
  reviewFields: string[];
  processingStatus: 'processed' | 'needs_review';
  // Advanced education extraction
  educationQualifications?: EducationQualification[];
}

const COMMON_SKILLS = [
  'JavaScript', 'TypeScript', 'React', 'Next.js', 'Vue', 'Angular', 'Node.js', 'Express',
  'Python', 'Django', 'Flask', 'FastAPI', 'Java', 'Spring Boot', 'C++', 'C#', '.NET',
  'Go', 'Golang', 'Rust', 'PHP', 'Ruby', 'Rails', 'Kotlin', 'Swift',
  'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Elasticsearch', 'DynamoDB',
  'AWS', 'Azure', 'GCP', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'Git', 'GitHub',
  'REST API', 'GraphQL', 'Microservices', 'Kafka', 'RabbitMQ', 'Linux',
  'Machine Learning', 'Data Science', 'Pandas', 'NumPy', 'TensorFlow', 'PyTorch',
  'Tailwind CSS', 'HTML', 'CSS', 'Jest', 'Vitest', 'Cypress', 'Playwright',
  'Power BI', 'DAX', 'Power Query', 'Advanced Excel', 'Excel', 'Requirement Analysis',
  'Tableau', 'MIS Reporting', 'Data Analytics', 'Business Analysis',
  // HR and Training Skills
  'Training', 'Learning & Development', 'L&D', 'HR Operations', 'Talent Management',
  'Performance Management', 'Employee Engagement', 'Onboarding', 'Compliance',
  'HRIS', 'Leadership Development', 'Coaching', 'Mentoring', 'Instructional Design',
  'Facilitation', 'Curriculum Development', 'Succession Planning', 'Change Management',
  'Organizational Development', 'Payroll', 'Recruitment', 'Talent Acquisition',
  'Employee Relations', 'Benefits Administration', 'HR Analytics', 'HRMS',
  'SAP HR', 'Workday', 'ADP', 'BambooHR', 'Oracle HCM',
  // Communication and Soft Skills
  'Communication', 'Presentation', 'Public Speaking', 'Team Leadership',
  'Project Management', 'Agile', 'Scrum', 'Strategic Planning',
];

const DEGREE_PATTERNS = [
  /\b(b\.?tech(?:nology)?|b\.?e\.?|bachelor of (?:technology|engineering|science|arts|business|commerce))\b/i,
  /\b(bachelor'?s (?:degree )?in (?:technology|engineering|science|arts|business|commerce|computer (?:science|applications)))\b/i,
  /\b(m\.?tech(?:nology)?|m\.?e\.?|master of (?:technology|engineering|science|arts|computer applications|business administration))\b/i,
  /\b(b\.?c\.?a\.?|m\.?c\.?a\.?|m\.?b\.?a\.?|b\.?sc|m\.?sc|b\.?com|m\.?com|ph\.?d\.?|pgdm)\b/i,
  /\b(bachelor'?s degree|master'?s degree|diploma|post\s*graduate\s*diploma)\b/i,
];

const COLLEGE_PATTERNS = [
  /(?:university of [a-zA-Z\s]+|[a-zA-Z\s]+ (?:university|institute of technology|college of engineering|polytechnic))/i,
  /\b(?:IIT|NIT|BITS|IIIT|MIT|Stanford|Harvard|Oxford|Cambridge)\b[a-zA-Z\s]*/i,
];

const ROLE_PATTERNS = [
  /\b(business\s*analyst|data\s*analyst|requirement\s*analyst|data\s*engineer|systems\s*analyst)\b/i,
  /\b(senior\s+|lead\s+|junior\s+)?(full\s*stack|frontend|backend|software|devops|cloud|data|qa|machine\s*learning|ai)\s*(engineer|developer|architect|specialist)\b/i,
  /\b(product\s*manager|project\s*manager|scrum\s*master|ui\/ux\s*designer)\b/i,
];

/**
 * Extract email address from text.
 */
export function extractEmail(text: string): string | null {
  const match = text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,7}\b/);
  return match ? match[0].toLowerCase().trim() : null;
}

/**
 * Extract phone number from text (supports international, US, and Indian 10-digit formats with or without spaces/dashes).
 */
export function extractPhone(text: string): string | null {
  const match = text.match(/(?:\+91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}\b|(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b|\b(?:\+91[-\s]?)?[6-9]\d{9}\b/);
  return match ? match[0].trim() : null;
}

/**
 * Extract candidate location / address if genuinely present in the text.
 * Priority: Personal/contact location first, NOT employment/internship locations.
 */
export function extractLocation(text: string): string | null {
  // CRITICAL: Extract header/contact section first (first 500 chars typically contain personal details)
  const headerSection = text.substring(0, 500);
  
  // Strategy 1: Look in header for location with Indian cities or "India"
  const headerLocationMatch = headerSection.match(/\b([A-Za-z0-9\s,.-]+[,]\s*(?:Ahmedabad|Mumbai|Pune|Bengaluru|Bangalore|Hyderabad|Delhi|Noida|Gurgaon|Gurugram|Chennai|Kolkata|Faridabad|Jaipur|Lucknow|Kanpur|Indore|Bhopal|Gujarat|Maharashtra|Karnataka|Tamil Nadu|Telangana|Uttar Pradesh|Haryana|Punjab|Rajasthan|Madhya Pradesh|India))\b/i);
  if (headerLocationMatch) {
    let clean = headerLocationMatch[0].trim().replace(/[\r\n]+/g, ' ');
    // Remove "link" artifact from PDF hyperlinks
    clean = clean.replace(/\blink\s+/gi, '').trim();
    // Exclude if it contains technical/job keywords (likely not personal address)
    if (clean.length <= 100 && !/\b(?:internship?|intern|software|development|engineer|position|role|company|organization|employer)\b/i.test(clean)) {
      return clean;
    }
  }
  
  // Strategy 2: Look for explicit location/address labels in header
  const labeledLocationMatch = headerSection.match(/\b(?:address|location|residence|city|based\s+in)[:\s]+([A-Za-z0-9\s,.-]+(?:India|Gujarat|Maharashtra|Karnataka|Haryana|Punjab))\b/i);
  if (labeledLocationMatch) {
    let clean = labeledLocationMatch[1].trim().replace(/[\r\n]+/g, ' ');
    clean = clean.replace(/\blink\s+/gi, '').trim();
    if (clean.length <= 100) {
      return clean;
    }
  }
  
  // Strategy 3: AVOID employment/experience section locations
  // Only search full text if header didn't have location, and exclude experience sections
  const experienceSection = text.match(/(?:EXPERIENCE|WORK\s+EXPERIENCE|PROFESSIONAL\s+EXPERIENCE|EMPLOYMENT|INTERNSHIPS?)\b[:\s]*([\s\S]*?)(?=(?:EDUCATION|PROJECTS?|SKILLS|CERTIFICATIONS?|$))/i);
  const expText = experienceSection ? experienceSection[1] : '';
  
  // Search in non-experience text for location
  const nonExpText = expText ? text.replace(expText, '') : text;
  
  const generalLocationMatch = nonExpText.match(/\b([A-Za-z0-9\s,.-]+[,]\s*(?:Ahmedabad|Mumbai|Pune|Bengaluru|Bangalore|Hyderabad|Delhi|Noida|Gurgaon|Gurugram|Chennai|Kolkata|Faridabad|India))\b/i);
  if (generalLocationMatch) {
    let candidate = generalLocationMatch[0].trim().replace(/[\r\n]+/g, ' ');
    candidate = candidate.replace(/\blink\s+/gi, '').trim();
    if (candidate.length <= 60 && candidate.length >= 5) {
      // Exclude if contains internship/employment keywords
      if (!/\b(?:internship?|intern|software|development|engineer|position|role|company|git|github|code|tools?|languages?|frameworks?|skills)\b/i.test(candidate)) {
        return candidate;
      }
    }
  }
  
  return null;
}

/**
 * Extract full candidate name.
 */
export function extractName(text: string, emailFrom?: string): string | null {
  // Check first 5 non-empty lines of resume
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  for (const line of lines.slice(0, 5)) {
    // Exclude header words and job titles
    if (/^(curriculum vitae|resume|profile|contact|summary|objective|page \d)/i.test(line)) {
      continue;
    }
    // Exclude common job titles that might appear before name
    if (/^(designer|developer|engineer|manager|analyst|consultant|specialist|coordinator|administrator|programmer|architect|lead|senior|junior|intern)\b/i.test(line)) {
      continue;
    }
    
    // Extract first 2-4 words from the line (name is usually at the start)
    const words = line.split(/\s+/);
    for (let wordCount = 2; wordCount <= Math.min(4, words.length); wordCount++) {
      const candidate = words.slice(0, wordCount).join(' ');
      
      // Clean name should be 2 to 4 capitalized words
      // Handle both "John Doe" and "JOHN DOE" formats
      if (/^[A-Z][A-Za-z'.]*(?:\s+[A-Z][A-Za-z'.]*){1,3}$/.test(candidate)) {
        return candidate;
      }
    }
  }

  // Fallback: check email sender display name if provided (e.g. "John Doe <john@doe.com>")
  if (emailFrom) {
    const fromClean = emailFrom.replace(/<.*>/, '').replace(/["']/g, '').trim();
    if (fromClean.length > 2 && /^[A-Za-z\s.'-]+$/.test(fromClean) && !fromClean.includes('@')) {
      return fromClean;
    }
  }

  return null;
}

/**
 * Extract recognized technical skills.
 */
export function extractSkills(text: string): string[] {
  const found = new Set<string>();
  const normalized = ` ${text.replace(/[\n\r,;()]/g, ' ')} `;

  for (const skill of COMMON_SKILLS) {
    const regex = new RegExp(`\\b${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (regex.test(normalized)) {
      found.add(skill);
    }
  }

  return Array.from(found);
}

/**
 * Extract degree qualification.
 */
export function extractDegree(text: string): string | null {
  for (const pattern of DEGREE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      return match[0].trim();
    }
  }
  return null;
}

/**
 * Extract college or university.
 */
export function extractCollege(text: string): string | null {
  for (const pattern of COLLEGE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      let clean = match[0].trim().replace(/[\r\n]+/g, ' ');
      // Strip leading section header words like "EDUCATION", "ACADEMIC", etc.
      clean = clean.replace(/^(?:education|academics?|qualifications?|background)\s+/i, '').trim();
      return clean;
    }
  }
  return null;
}

/**
 * Extract graduation year (handles ranges like "2022 – 2026", "Expected 2027", "Graduated in 2025" returning completion year).
 * Leaves field null when unsupported or ambiguous rather than guessing.
 */
export function extractGraduationYear(text: string): number | null {
  // 1. Explicit completion patterns anywhere in text
  const explicitPatterns = [
    /\b(?:expected(?:\s+graduation|\s+completion)?(?:\s+in)?|graduation(?:\s+year)?|batch|class\s+of|passing\s+year|year\s+of\s+passing|completion\s+year)\s*[:\-–—]?\s*(?:year\s*)?(\b(?:19|20)\d{2}\b)/i,
    /\bgraduated\s+in\s+(\b(?:19|20)\d{2}\b)/i,
    /\bgraduat(?:ed|ion)\s*[:\-–—]?\s*(\b(?:19|20)\d{2}\b)/i,
  ];

  for (const pat of explicitPatterns) {
    const m = text.match(pat);
    if (m) {
      const y = parseInt(m[1], 10);
      if (!isNaN(y) && y >= 1980 && y <= 2035) return y;
    }
  }

  // 2. Extract Education Section bounded by section header on its own line
  const eduSectionMatch = text.match(/(?:^|\r?\n)\s*(?:EDUCATION|ACADEMIC\s+BACKGROUND|ACADEMIC\s+QUALIFICATIONS?|ACADEMICS?)\b[:\s]*([\s\S]*?)(?=(?:\r?\n\s*(?:EXPERIENCE|WORK\s+EXPERIENCE|EMPLOYMENT|PROJECTS?|TECHNICAL\s+SKILLS|SKILLS|CERTIFICATIONS?|$)))/i);
  const eduText = eduSectionMatch ? eduSectionMatch[1] : '';

  const scanText = eduText || text;

  // Check explicit phrases in education section
  const eduExplicit = scanText.match(/\b(?:expected|graduat(?:ed|ion)?|completion)\s*(?:in\s*)?(\b(?:19|20)\d{2}\b)/i);
  if (eduExplicit) {
    const y = parseInt(eduExplicit[1], 10);
    if (!isNaN(y) && y >= 1980 && y <= 2035) return y;
  }

  // Look for degree line with range: e.g. "Bachelor... 2022 - 2026"
  const degreeKeywords = '(?:bachelor|master|b\\.?e\\.?|b\\.?tech|m\\.?tech|b\\.?s\\.?|m\\.?s\\.?|ph\\.?d|degree|engineering|university|college|institute)';
  const lines = scanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // First priority: degree line with range (excluding high-school HSC/SSC/10th/12th)
  for (const line of lines) {
    if (new RegExp(degreeKeywords, 'i').test(line) && !/\b(?:hsc|ssc|10th|12th|secondary)\b/i.test(line)) {
      const range = line.match(/(\b(?:19|20)\d{2}\b)\s*[-–—to]+\s*(\b(?:19|20)\d{2}\b)/i);
      if (range) {
        const endYear = parseInt(range[2], 10);
        if (!isNaN(endYear) && endYear >= 1980 && endYear <= 2035) return endYear;
      }
      // Check for "Present"/"Current" ONLY if no explicit end year found
      const presentMatch = line.match(/(\b(?:19|20)\d{2}\b)\s*[-–—to]+\s*(?:Present|Current|Ongoing|Now)/i);
      if (presentMatch) {
        // Only calculate expected graduation if we're in education section
        if (eduText) {
          const startYear = parseInt(presentMatch[1], 10);
          if (!isNaN(startYear) && startYear >= 1980 && startYear <= new Date().getFullYear()) {
            // Return null for ongoing education - don't fabricate future year
            // unless explicitly stated
            return null;
          }
        }
      }
      const singleYear = line.match(/\b(?:19|20)\d{2}\b/);
      if (singleYear && !line.includes('-') && !line.includes('–')) {
        const y = parseInt(singleYear[0], 10);
        if (!isNaN(y) && y >= 1980 && y <= 2035) return y;
      }
    }
  }

  // Second priority: any range in education section (excluding obvious 10th/12th lines)
  for (const line of lines) {
    if (!/\b(?:hsc|ssc|10th|12th|secondary)\b/i.test(line)) {
      const range = line.match(/(\b(?:19|20)\d{2}\b)\s*[-–—to]+\s*(\b(?:19|20)\d{2}\b)/i);
      if (range) {
        const endYear = parseInt(range[2], 10);
        if (!isNaN(endYear) && endYear >= 1980 && endYear <= 2035) return endYear;
      }
    }
  }

  return null;
}

/**
 * Extract project titles if explicitly mentioned.
 */
export function extractProjects(text: string): string[] {
  const projects: string[] = [];
  const projSection = text.match(/PROJECTS?\s*[:\n\r]([\s\S]*?)(?:SKILLS|CERTIFICATIONS|EXPERIENCE|EDUCATION|$)/i);
  if (projSection && projSection[1]) {
    const lines = projSection[1].split('\n').map(l => l.trim()).filter(l => l.length > 0);
    for (const line of lines) {
      const titleMatch = line.match(/^([A-Za-z0-9\s]+?)\s*[-–—]/);
      if (titleMatch && titleMatch[1].length < 50) {
        projects.push(titleMatch[1].trim());
      }
    }
  }
  return projects;
}

/**
 * Extract certification titles if explicitly mentioned.
 */
export function extractCertifications(text: string): string[] {
  const certs: string[] = [];
  const certSection = text.match(/CERTIFICATIONS?\s*[:\n\r]([\s\S]*?)(?:PROJECTS|SKILLS|EXPERIENCE|EDUCATION|$)/i);
  if (certSection && certSection[1]) {
    const lines = certSection[1].split('\n').map(l => l.trim()).filter(l => l.length > 0);
    for (const line of lines) {
      if (line.length > 3 && line.length < 100) {
        certs.push(line);
      }
    }
  }
  return certs;
}

interface DateInterval {
  start: Date;
  end: Date;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function parseDateBoundary(dateStr: string, isEnd: boolean, now: Date): Date | null {
  const str = dateStr.trim().toLowerCase();
  if (['present', 'currently working', 'current', 'till date', 'now', 'ongoing'].includes(str)) {
    return now;
  }

  // Month + Year: "Apr 2026" or "April 2026"
  const myMatch = str.match(/^([a-z]+)[.,\s]+(\d{4})$/);
  if (myMatch && MONTH_MAP[myMatch[1]] !== undefined) {
    const m = MONTH_MAP[myMatch[1]];
    const y = parseInt(myMatch[2], 10);
    if (y < 1980 || y > now.getFullYear() + 1) return null;
    if (isEnd) {
      return new Date(Date.UTC(y, m + 1, 0, 23, 59, 59));
    } else {
      return new Date(Date.UTC(y, m, 1, 0, 0, 0));
    }
  }

  // MM/YYYY or MM-YYYY
  const numMyMatch = str.match(/^(\d{1,2})[\/\-](\d{4})$/);
  if (numMyMatch) {
    const m = parseInt(numMyMatch[1], 10) - 1;
    const y = parseInt(numMyMatch[2], 10);
    if (y < 1980 || y > now.getFullYear() + 1) return null;
    if (m >= 0 && m <= 11) {
      if (isEnd) {
        return new Date(Date.UTC(y, m + 1, 0, 23, 59, 59));
      } else {
        return new Date(Date.UTC(y, m, 1, 0, 0, 0));
      }
    }
  }

  // Year only: "2022"
  const yMatch = str.match(/^(\d{4})$/);
  if (yMatch) {
    const y = parseInt(yMatch[1], 10);
    if (y < 1980 || y > now.getFullYear() + 1) return null;
    if (isEnd) {
      return new Date(Date.UTC(y, 11, 31, 23, 59, 59));
    } else {
      return new Date(Date.UTC(y, 0, 1, 0, 0, 0));
    }
  }

  return null;
}

export function mergeIntervals(intervals: DateInterval[]): DateInterval[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: DateInterval[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const prev = merged[merged.length - 1];

    if (current.start.getTime() <= prev.end.getTime()) {
      if (current.end.getTime() > prev.end.getTime()) {
        prev.end = current.end;
      }
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Extract total professional experience years from actual CV work history.
 * - Extracts distinct employment periods (internships, full-time, part-time).
 * - Merges overlapping calendar periods to prevent double counting.
 * - Excludes college education duration, academic projects, and student clubs (e.g. CESA).
 * - Excludes future or invalid date ranges.
 * - Divides total distinct days by 365.25 and rounds to 1 decimal place.
 */
export function extractExperienceYears(text: string, referenceDate: Date = new Date()): number | null {
  // 1. Find Experience / Work History Section
  const expSectionMatch = text.match(/(?:^|\r?\n)\s*(?:EXPERIENCE|WORK\s+EXPERIENCE|EMPLOYMENT\s+HISTORY|EMPLOYMENT|PROFESSIONAL\s+EXPERIENCE)\b[:\s]*([\s\S]*?)(?=(?:\r?\n\s*(?:EDUCATION|ACADEMIC|PROJECTS?|TECHNICAL\s+SKILLS|SKILLS|CERTIFICATIONS?|$)))/i);
  const expText = expSectionMatch ? expSectionMatch[1] : text;

  const MONTH_NAMES = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  const DATE_PART = `(?:(?:${MONTH_NAMES})[.,\\s]+\\d{4}|\\d{1,2}[\\/\\-]\\d{4}|\\b\\d{4}\\b)`;
  const DATE_RANGE_REGEX = new RegExp(`(${DATE_PART})\\s*[-–—to\\s]+\\s*(present|currently working|current|till date|now|${DATE_PART})`, 'i');

  const lines = expText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const intervals: DateInterval[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(DATE_RANGE_REGEX);
    if (match) {
      // Exclude student clubs, college associations, extracurricular leadership, volunteer work
      // If the current line is primarily just the date range (e.g. "2025 – 2026"), check previous line for title
      const isDateOnlyLine = line.replace(DATE_RANGE_REGEX, '').replace(/[()\-–—\s]/g, '').length < 3;
      const prevLine = i > 0 ? lines[i - 1] : '';
      const contextToCheck = isDateOnlyLine ? `${prevLine} ${line}` : line;
      if (/\b(?:student associations?|student clubs?|college clubs?|university clubs?|extracurricular|volunteer|student chapters?|academic projects?|acm chapters?|ieee student|developer student clubs?|cesa)\b/i.test(contextToCheck)) {
        continue;
      }

      const rawStart = match[1].trim();
      const rawEnd = match[2].trim();
      let start = parseDateBoundary(rawStart, false, referenceDate);
      let end = parseDateBoundary(rawEnd, true, referenceDate);

      // Conservative rule for year-only date ranges (e.g. "2022 – 2024"):
      // When month/day precision is missing on both ends, do not expand to Jan 1, Y1 -> Dec 31, Y2 (3 full years).
      // Instead, use the conservative year difference (Y2 - Y1) by anchoring both to Jan 1.
      const yStartMatch = rawStart.match(/^(\d{4})$/);
      const yEndMatch = rawEnd.match(/^(\d{4})$/);
      if (yStartMatch && yEndMatch) {
        const yStart = parseInt(yStartMatch[1], 10);
        const yEnd = parseInt(yEndMatch[1], 10);
        if (yEnd > yStart) {
          start = new Date(Date.UTC(yStart, 0, 1, 0, 0, 0));
          end = new Date(Date.UTC(yEnd, 0, 1, 0, 0, 0));
        }
      }

      // Validate date order and not completely in future
      if (start && end && end >= start && start.getTime() <= referenceDate.getTime()) {
        // Cap end date at referenceDate if it extends into future
        const cappedEnd = end.getTime() > referenceDate.getTime() ? referenceDate : end;
        intervals.push({ start, end: cappedEnd });
      }
    }
  }

  if (intervals.length > 0) {
    const merged = mergeIntervals(intervals);
    let totalDays = 0;
    for (const m of merged) {
      const diffDays = (m.end.getTime() - m.start.getTime()) / 86400000;
      if (diffDays > 0) totalDays += diffDays;
    }
    const years = totalDays / 365.25;
    // Round to one decimal place, e.g. 1.8 (or 0.5 for fractional experience)
    const rounded = Math.round(years * 10) / 10;
    return rounded;
  }

  // Fallback: explicit summary like "3 years of experience"
  const summaryMatch = text.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years|yrs)(?:\s+of)?\s+experience/i);
  if (summaryMatch) {
    const num = parseFloat(summaryMatch[1]);
    if (!isNaN(num) && num >= 0 && num <= 40) {
      return num;
    }
  }

  return null;
}

/**
 * Extract full experience section text from resume and create a refined summary.
 * Returns a concise, recruiter-friendly summary (not raw copy).
 */
export function extractExperienceText(text: string): string | null {
  // Match experience section
  const expMatch = text.match(/(?:^|\r?\n)\s*(?:EXPERIENCE|WORK\s+EXPERIENCE|PROFESSIONAL\s+EXPERIENCE|EMPLOYMENT|INTERNSHIPS?)\b[:\s]*([\s\S]*?)(?=(?:\r?\n\s*(?:EDUCATION|PROJECTS?|SKILLS|TECHNICAL\s+SKILLS|CERTIFICATIONS?|ACHIEVEMENTS?|AWARDS?|$)))/i);
  
  if (!expMatch || !expMatch[1]) return null;
  
  const expText = expMatch[1].trim();
  
  if (expText.length < 50) return null;
  
  // Parse experience entries
  const entries: string[] = [];
  const lines = expText.split('\n').map(line => line.trim()).filter(line => line.length > 0);
  
  let currentEntry: {company?: string, title?: string, dates?: string, details: string[]} | null = null;
  
  for (const line of lines) {
    // Detect company/title line (e.g., "Software Intern at Company A" or "Company A | Software Intern")
    const companyTitleMatch = line.match(/^(.+?)\s+(?:at|—|–|-|\|)\s+(.+?)(?:\s+[|\u2013\u2014-]\s+(.+?))?$/);
    
    if (companyTitleMatch) {
      // Save previous entry
      if (currentEntry && currentEntry.company) {
        entries.push(formatExperienceEntry(currentEntry));
      }
      
      // Start new entry
      const [, part1, part2, dates] = companyTitleMatch;
      
      // Determine which part is title vs company
      const isCompanyFirst = /(?:Ltd|Inc|Corp|Technologies|Systems|Solutions|Company|Group)\b/i.test(part2);
      
      currentEntry = {
        company: isCompanyFirst ? part2 : part1,
        title: isCompanyFirst ? part1 : part2,
        dates: dates || '',
        details: [],
      };
    } else if (currentEntry && (line.startsWith('•') || line.startsWith('-') || line.startsWith('*'))) {
      // Bullet point detail
      const detail = line.replace(/^[•\-*]\s*/, '').trim();
      if (detail.length > 10 && detail.length < 200) {
        currentEntry.details.push(detail);
      }
    } else if (currentEntry && /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Q\d|\d{4})/i.test(line)) {
      // Date line
      currentEntry.dates = line;
    }
  }
  
  // Save last entry
  if (currentEntry && currentEntry.company) {
    entries.push(formatExperienceEntry(currentEntry));
  }
  
  if (entries.length === 0) {
    // Fallback: return cleaned text if can't parse structure
    const cleaned = lines.slice(0, 15).join('\n'); // Max 15 lines
    return cleaned.length >= 50 && cleaned.length <= 1500 ? cleaned : null;
  }
  
  return entries.join('\n\n');
}

function formatExperienceEntry(entry: {company?: string, title?: string, dates?: string, details: string[]}): string {
  const parts: string[] = [];
  
  // Title and company
  if (entry.title && entry.company) {
    parts.push(`${entry.title} at ${entry.company}`);
  } else if (entry.company) {
    parts.push(entry.company);
  }
  
  // Dates
  if (entry.dates) {
    parts[0] += ` (${entry.dates})`;
  }
  
  // Add top 2-3 key details
  const keyDetails = entry.details.slice(0, 3);
  if (keyDetails.length > 0) {
    parts.push(...keyDetails.map(d => `• ${d}`));
  }
  
  return parts.join('\n');
}

/**
 * Extract applied role from subject or text.
 */
export function extractAppliedRole(text: string, subject?: string): string | null {
  const toScan = subject ? `${subject} ${text}` : text;
  for (const pattern of ROLE_PATTERNS) {
    const match = toScan.match(pattern);
    if (match) {
      return match[0].trim();
    }
  }
  return null;
}

/**
 * Main candidate extraction pipeline.
 */
export function extractCandidateInfo(
  resumeText: string,
  emailMetadata?: { subject?: string; from?: string; body?: string },
  pages?: Array<{ text: string; pageType: string; ocrApplied?: boolean }>
): ExtractedCandidate {
  const combinedText = `${emailMetadata?.subject || ''}\n${emailMetadata?.body || ''}\n${resumeText}`;

  // Extract information from multi-page documents (certificates, marksheets, etc.)
  let certificateTexts = '';
  let marksheetTexts = '';
  if (pages && pages.length > 0) {
    const certificatePages = pages.filter(p => p.pageType === 'certificate');
    const marksheetPages = pages.filter(p => p.pageType === 'marksheet');
    
    if (certificatePages.length > 0) {
      certificateTexts = certificatePages.map(p => p.text).join('\n');
    }
    if (marksheetPages.length > 0) {
      marksheetTexts = marksheetPages.map(p => p.text).join('\n');
    }
  }

  // Combine all text sources for comprehensive extraction
  const allDocumentText = `${combinedText}\n${certificateTexts}\n${marksheetTexts}`;

  // ===== ADVANCED EDUCATION EXTRACTION =====
  // Extract all formal qualifications (Bachelor's, Master's, PhD) with structured data
  const educationPages = pages?.map(p => ({ text: p.text, pageNumber: p.pageType === 'resume' ? 1 : 2 }));
  const educationQualifications = extractEducation(allDocumentText, educationPages);

  // CRITICAL: Only extract candidate email from resume text itself, NEVER use sender email as fallback
  const email = extractEmail(resumeText);
  const phone = extractPhone(combinedText);
  // Extract name from resume text only, do not use sender email display name
  const name = extractName(resumeText, undefined);
  const location = extractLocation(combinedText);
  const skills = extractSkills(combinedText);
  
  // Try to extract degree from resume first, then from certificates/marksheets
  let degree = extractDegree(combinedText);
  if (!degree && (certificateTexts || marksheetTexts)) {
    degree = extractDegree(certificateTexts + '\n' + marksheetTexts);
  }
  
  // Try to extract college from resume first, then from certificates/marksheets
  let college = extractCollege(combinedText);
  if (!college && (certificateTexts || marksheetTexts)) {
    college = extractCollege(certificateTexts + '\n' + marksheetTexts);
  }
  
  // Try to extract graduation year from resume first, then from certificates/marksheets
  let graduationYear = extractGraduationYear(combinedText);
  if (!graduationYear && (certificateTexts || marksheetTexts)) {
    graduationYear = extractGraduationYear(certificateTexts + '\n' + marksheetTexts);
  }
  
  // If advanced education extraction succeeded, use highest degree for backward compatibility
  if (educationQualifications.length > 0) {
    const highest = educationQualifications[0]; // Already sorted by level
    
    // Update legacy fields only if not already populated
    if (!degree) degree = highest.degree;
    if (!college) college = highest.institution || null;
    if (!graduationYear) graduationYear = highest.completionYear || highest.expectedYear || null;
  }
  
  const experienceYears = extractExperienceYears(combinedText);
  const experience = extractExperienceText(resumeText);
  const appliedRole = extractAppliedRole(resumeText, emailMetadata?.subject);
  const projects = extractProjects(resumeText);
  
  // Extract certifications from all document pages
  const certifications = extractCertifications(allDocumentText);

  // Confidence computation
  let score = 0;
  const reviewFields: string[] = [];

  if (name) score += 0.25; else reviewFields.push('name');
  if (email) score += 0.25; else reviewFields.push('email');
  if (phone) score += 0.15; else reviewFields.push('phone');
  if (skills.length > 0) score += 0.15; else reviewFields.push('skills');
  if (degree) score += 0.10; else reviewFields.push('degree');
  if (college || graduationYear) score += 0.10;

  const confidence = Math.min(1.0, Math.round(score * 100) / 100);

  // If confidence is lower than 0.70 or critical identifiers missing, flag for review
  const processingStatus: 'processed' | 'needs_review' =
    confidence >= 0.70 && !reviewFields.includes('email') && !reviewFields.includes('name')
      ? 'processed'
      : 'needs_review';

  return {
    name,
    email,
    phone,
    location,
    skills,
    degree,
    college,
    graduationYear,
    experienceYears,
    experience,
    projects,
    certifications,
    appliedRole,
    confidence,
    reviewFields,
    processingStatus,
    educationQualifications, // Advanced multi-degree data
  };
}

