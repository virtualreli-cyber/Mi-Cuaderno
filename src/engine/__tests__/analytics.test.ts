import { describe, expect, it } from 'vitest';
import { createSeedWorkspace } from '../../data/seedData';
import {
  computeClassAnalytics,
  computeFilteredAnalyticsSlice,
  computeGlobalAnalytics,
  computeNumericSummaryStats,
  computeStudentReportData,
  discoverTermOptions,
  normalizeTermMeta,
  parseClassCourseMeta,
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

  it('parses course levels and group letters without confusing school suffixes', () => {
    expect(parseClassCourseMeta('1º ESO - A')).toMatchObject({
      stage: 'ESO',
      levelKey: '1_ESO',
      levelLabel: '1.º ESO',
      sectionKey: 'A',
      groupLetter: 'A',
    });
    expect(parseClassCourseMeta('1 ESO B - M - Ed - 26/27')).toMatchObject({
      stage: 'ESO',
      levelKey: '1_ESO',
      sectionKey: 'B',
      groupLetter: 'B',
    });
    expect(parseClassCourseMeta('3.º ESO A')).toMatchObject({
      levelKey: '3_ESO',
      sectionKey: 'A',
    });
    expect(parseClassCourseMeta('4º ESO - B')).toMatchObject({
      levelKey: '4_ESO',
      sectionKey: 'B',
    });
    expect(parseClassCourseMeta('1º BACHILLERATO')).toMatchObject({
      stage: 'BAC',
      levelKey: '1_BAC',
      levelLabel: '1.º Bachillerato',
      sectionKey: 'NONE',
      groupLetter: null,
    });
    expect(parseClassCourseMeta('1 BAC - R - Ed - 2627')).toMatchObject({
      stage: 'BAC',
      levelKey: '1_BAC',
      sectionKey: 'NONE',
      groupLetter: null,
    });
    expect(parseClassCourseMeta('2º Bachillerato C')).toMatchObject({
      stage: 'BAC',
      levelKey: '2_BAC',
      sectionKey: 'C',
      groupLetter: 'C',
    });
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

  it('computes global, school, level, section, class, and student analytics without mutating workspace', () => {
    const ws = createSeedWorkspace();
    // Clone one class into a second school & group B to test cross-filtering thoroughly
    const cloned = structuredClone(ws.classes[0]);
    cloned.id = 'cls-copy-b';
    cloned.name = '3.º ESO B';
    cloned.school = 'Ribarroja';
    ws.classes[0].school = 'Manises';
    ws.classes.push(cloned);

    const snapshotBefore = JSON.stringify(ws);
    const terms = discoverTermOptions(ws.classes);
    expect(terms[0].key).toBe('ALL');
    expect(terms.some((t) => t.key === 'TERM_1')).toBe(true);

    const global = computeGlobalAnalytics(ws, 'TERM_1', 'ALL');
    expect(global.totalClasses).toBe(ws.classes.length);
    expect(global.totalStudents).toBeGreaterThan(0);
    expect(global.stats.mean).not.toBeNull();
    expect(global.overallStats.mean).not.toBeNull();
    expect(global.schools[0].overallStats.mean).not.toBeNull();
    expect(global.schools[0].levels.length).toBeGreaterThan(0);
    expect(global.keyCompetences).toHaveLength(8);

    // Cross-filter: all 3º ESO across all schools
    const sliceLevel3 = computeFilteredAnalyticsSlice(
      global,
      { schools: [], levels: ['3_ESO'], sections: [] },
      ws
    );
    expect(sliceLevel3.isFiltered).toBe(true);
    expect(sliceLevel3.filteredClasses.length).toBe(2);
    expect(sliceLevel3.sections.map((s) => s.key)).toEqual(['A', 'B']);

    // Cross-filter: only Group B in Ribarroja
    const sliceRibB = computeFilteredAnalyticsSlice(
      global,
      { schools: ['Ribarroja'], levels: [], sections: ['B'] },
      ws
    );
    expect(sliceRibB.filteredClasses.length).toBe(1);
    expect(sliceRibB.filteredClasses[0].book.id).toBe('cls-copy-b');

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

    // Guarantee absolute read-only immutability of workspace data
    expect(JSON.stringify(ws)).toBe(snapshotBefore);
  });
});
