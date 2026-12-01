/**
 * Education Extraction Tests
 */

import { describe, it, expect } from 'vitest';
import {
  extractEducation,
  formatEducationForExcel,
  getHighestDegree,
  type EducationQualification,
} from '../lib/educationExtractor';

describe('Education Extractor', () => {
  it('extracts Bachelor degree with year', () => {
    const text = `
      EDUCATION
      Bachelor of Technology in Computer Science
      Indian Institute of Technology, Delhi
      2020 - 2024
    `;

    const result = extractEducation(text);
    expect(result).toHaveLength(1);
    expect(result[0].degree).toMatch(/B.*Tech/i);
    expect(result[0].specialization).toContain('Computer Science');
    expect(result[0].institution).toContain('IIT');
    expect(result[0].completionYear).toBe(2024);
    expect(result[0].status).toBe('completed');
  });

  it('extracts Bachelor and Master degrees', () => {
    const text = `
      EDUCATION
      M.Tech in Data Science
      IIT Bombay, 2024 - 2026
      
      B.E. in Computer Engineering  
      Mumbai University, 2020-2024
    `;

    const result = extractEducation(text);
    expect(result).toHaveLength(2);
    expect(result[0].degree).toMatch(/M.*Tech/i); // Masters first (sorted)
    expect(result[1].degree).toMatch(/B.*E/i);
  });

  it('extracts PhD with pursuing status', () => {
    const text = `
      EDUCATION
      PhD in Artificial Intelligence (Pursuing)
      Stanford University
      Expected 2027
    `;

    const result = extractEducation(text);
    expect(result).toHaveLength(1);
    expect(result[0].degree).toMatch(/PhD/i);
    expect(result[0].status).toBe('pursuing');
    expect(result[0].expectedYear).toBe(2027);
  });

  it('handles multiple pages', () => {
    const pages = [
      { text: 'EDUCATION\nB.Tech - 2024', pageNumber: 1 },
      { text: 'M.Tech - 2026', pageNumber: 2 },
    ];

    const result = extractEducation('', pages);
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  it('extracts degree without year', () => {
    const text = `
      Bachelor of Science in Physics
      Delhi University
    `;

    const result = extractEducation(text);
    expect(result).toHaveLength(1);
    expect(result[0].degree).toMatch(/B.*Sc/i);
    expect(result[0].completionYear).toBeUndefined();
  });

  it('formats single degree for Excel', () => {
    const quals: EducationQualification[] = [{
      degree: 'B.Tech',
      specialization: 'Computer Science',
      completionYear: 2024,
      status: 'completed',
      confidence: 0.9,
      sourceText: 'test',
    }];

    const formatted = formatEducationForExcel(quals);
    expect(formatted).toBe('B.Tech - Computer Science (2024)');
  });

  it('formats multiple degrees for Excel', () => {
    const quals: EducationQualification[] = [
      {
        degree: 'M.Tech',
        specialization: 'Data Science',
        completionYear: 2026,
        status: 'completed',
        confidence: 0.9,
        sourceText: 'test',
      },
      {
        degree: 'B.Tech',
        specialization: 'CS',
        completionYear: 2024,
        status: 'completed',
        confidence: 0.9,
        sourceText: 'test',
      },
    ];

    const formatted = formatEducationForExcel(quals);
    expect(formatted).toContain('M.Tech - Data Science (2026)');
    expect(formatted).toContain('B.Tech - CS (2024)');
    expect(formatted).toContain(';');
  });

  it('formats pursuing PhD correctly', () => {
    const quals: EducationQualification[] = [{
      degree: 'PhD',
      specialization: 'Machine Learning',
      expectedYear: 2027,
      status: 'pursuing',
      confidence: 0.85,
      sourceText: 'test',
    }];

    const formatted = formatEducationForExcel(quals);
    expect(formatted).toMatch(/PhD.*Pursuing.*2027/);
  });

  it('filters low confidence qualifications', () => {
    const quals: EducationQualification[] = [
      {
        degree: 'B.Tech',
        completionYear: 2024,
        status: 'completed',
        confidence: 0.9,
        sourceText: 'test',
      },
      {
        degree: 'Unknown',
        status: 'unclear',
        confidence: 0.3, // Too low
        sourceText: 'test',
      },
    ];

    const formatted = formatEducationForExcel(quals);
    expect(formatted).not.toContain('Unknown');
    expect(formatted).toContain('B.Tech');
  });

  it('identifies highest degree as PhD', () => {
    const quals: EducationQualification[] = [
      { degree: 'PhD', status: 'completed', confidence: 0.9, sourceText: 'test' },
      { degree: 'M.Tech', status: 'completed', confidence: 0.9, sourceText: 'test' },
      { degree: 'B.Tech', status: 'completed', confidence: 0.9, sourceText: 'test' },
    ];

    const highest = getHighestDegree(quals);
    expect(highest).toBe('PhD');
  });

  it('distinguishes education dates from employment dates', () => {
    const text = `
      EDUCATION
      B.Tech - Computer Science, 2020-2024
      
      EXPERIENCE
      Software Engineer at TechCorp, 2024-Present
    `;

    const result = extractEducation(text);
    expect(result).toHaveLength(1);
    expect(result[0].completionYear).toBe(2024);
    // Should not extract 2024-Present as education
  });

  it('handles different degree name variations', () => {
    const variations = [
      'B.Tech',
      'BTech',
      'Bachelor of Technology',
      'B.E.',
      'Bachelor of Engineering',
      'B.Sc',
      'Bachelor of Science',
      'BCA',
      'MCA',
      'M.Tech',
      'MBA',
      'Ph.D.',
      'PhD',
    ];

    for (const degreeText of variations) {
      const result = extractEducation(`EDUCATION\n${degreeText}\n2024`);
      expect(result.length).toBeGreaterThan(0);
    }
  });

  it('handles table format education section', () => {
    const text = `
      Degree | Institution | Year
      B.Tech | IIT Delhi   | 2024
      M.Tech | IIT Bombay  | 2026
    `;

    const result = extractEducation(text);
    // Should extract both degrees even in table format
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  it('does not merge different candidates', () => {
    // This test ensures the extractor works on individual CV text
    const cv1 = 'B.Tech 2024, John Doe';
    const cv2 = 'B.Tech 2024, Jane Smith';

    const result1 = extractEducation(cv1);
    const result2 = extractEducation(cv2);

    // Each extraction is independent
    expect(result1).toHaveLength(1);
    expect(result2).toHaveLength(1);
  });
});
