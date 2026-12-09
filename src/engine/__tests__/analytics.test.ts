import { describe, expect, it } from 'vitest';
import { createSeedWorkspace } from '../../data/seedData';
import {
  computeClassAnalytics,
  computeGlobalAnalytics,
  computeNumericSummaryStats,
  computeStudentReportData,
  discoverTermOptions,
  normalizeTermMeta,
} from '../analytics';

describe('analytics engine', () => {
  it('normalizes Spanish term tab titles consistently', () => {
    expect(normalizeTermMeta('1.ª Evaluación').key).toBe('TERM_1');
    expect(normalizeTermMeta('1ª Evaluacion').key).toBe('TERM_1');
    expect(normalizeTermMeta('2º Trimestre').key).toBe('TERM_2');
    expect(normalizeTermMeta('3ª Evaluación').key).toBe('TERM_3');
    expect(normalizeTermMeta('Evaluación Final').key).toBe('TERM_FINAL');
    expect(normalizeTermMeta('Proyecto Extra').key).toContain('CUSTOM::');
  });

  it('computes accurate summary stats and grade distribution buckets', () => {
    const stats = computeNumericSummaryStats([3.5, 5.2, 6.4, 7.8, 8.9, 9.5], 5);
    expect(stats.count).toBe(6);
    expect(stats.passCount).toBe(5);
    expect(stats.failCount).toBe(1);
    expect(stats.passRate).toBeCloseTo(83.3, 1);
    expect(stats.min).toBe(3.5);
    expect(stats.max).toBe(9.5);
    expect(stats.distribution.insuficiente).toBe(1);
    expect(stats.distribution.suficiente).toBe(1);
    expect(stats.distribution.bien).toBe(1);
    expect(stats.distribution.notable).toBe(2);
    expect(stats.distribution.sobresaliente).toBe(1);
  });

  it('computes global, school, class, and student analytics from seed workspace', () => {
    const ws = createSeedWorkspace();
    const terms = discoverTermOptions(ws.classes);
    expect(terms[0].key).toBe('ALL');
    expect(terms.some((t) => t.key === 'TERM_1')).toBe(true);

    const global = computeGlobalAnalytics(ws, 'TERM_1', 'ALL');
    expect(global.totalClasses).toBe(ws.classes.length);
    expect(global.totalStudents).toBeGreaterThan(0);
    expect(global.stats.mean).not.toBeNull();
    expect(global.overallStats.mean).not.toBeNull();
    expect(global.schools[0].overallStats.mean).not.toBeNull();
    expect(global.keyCompetences).toHaveLength(8);

    const firstClass = ws.classes[0];
    const clsAnalytics = computeClassAnalytics(firstClass, ws, 'TERM_1');
    expect(clsAnalytics.overallStats.mean).not.toBeNull();
    expect(clsAnalytics.activeStudentsCount).toBe(firstClass.students.length);
    expect(clsAnalytics.instruments.length).toBeGreaterThan(0);
    expect(clsAnalytics.termSummaries.length).toBe(firstClass.tabs.length);
    expect(clsAnalytics.participation.submissionRate).not.toBeNull();

    const firstStudent = firstClass.students[0];
    const stReport = computeStudentReportData(
      firstClass,
      firstStudent,
      ws,
      'TERM_1',
      clsAnalytics
    );
    expect(stReport.overallGrade).not.toBeNull();
    expect(stReport.classMean).toBe(clsAnalytics.stats.mean);
    expect(stReport.deltaVsClass).not.toBeNull();
    expect(stReport.instruments.length).toBe(clsAnalytics.instruments.length);
  });
});
