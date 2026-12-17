import { describe, expect, it } from 'vitest';
import {
  applyReligiones3EsoMigration,
  createReligiones3EsoRubric,
  makeReligiones3EsoColumnId,
  RELIGIONES_3ESO_LOMLOE_CRITERIA,
  RELIGIONES_3ESO_TASK_TITLE,
  RUBRIC_3ESO_RELIGIONES_ID,
} from '../../data/religiones3EsoPreset';
import { DEFAULT_RUBRICS } from '../../data/seedData';
import { hydrateWorkspace } from '../../services/storage';
import type { ClassBook, GradebookWorkspace } from '../../types/gradebook';
import { findFixedTabInBook } from '../fixedTabs';
import { computeRubricScore } from '../gradeMath';
import { mergeWorkspaces3Way } from '../syncEngine';

function makeBook(overrides: Partial<ClassBook>): ClassBook {
  return {
    id: 'cls-base',
    name: '3º ESO A',
    subject: 'Religión',
    year: '2026-2027',
    color: '#93C5FD',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    students: [{ id: 'st-1', firstName: 'Ana', lastName: 'García', tags: [], orderIndex: 0 }],
    tabs: [],
    cells: {},
    ...overrides,
  };
}

describe('Rúbrica y tarea Las religiones (3º ESO · 2ª Evaluación · v6)', () => {
  it('defines the 3-criterion rubric with weights 50/30/20 and levels 10/7.5/5/2.5/0', () => {
    const rubric = createReligiones3EsoRubric();
    expect(rubric.id).toBe(RUBRIC_3ESO_RELIGIONES_ID);
    expect(rubric.minScore).toBe(0);
    expect(rubric.maxScore).toBe(10);
    expect(rubric.levels.map((l) => ({ title: l.title, pct: l.percentage }))).toEqual([
      { title: 'Sobresaliente', pct: 100 },
      { title: 'Notable', pct: 75 },
      { title: 'Suficiente', pct: 50 },
      { title: 'Muy insuficiente', pct: 25 },
      { title: 'Sin evidencia', pct: 0 },
    ]);
    expect(rubric.criteria.map((c) => c.weight)).toEqual([50, 30, 20]);
    expect(rubric.criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);

    // Every criterion x level cell has a non-empty descriptor
    for (const crit of rubric.criteria) {
      for (const lvl of rubric.levels) {
        expect(rubric.descriptors[`${crit.id}::${lvl.id}`]?.trim().length).toBeGreaterThan(20);
      }
    }

    // Score sanity check: Sobresaliente (50%) + Notable (30%) + Suficiente (20%)
    // = (100*0.5 + 75*0.3 + 50*0.2) / 100 * 10 = (50 + 22.5 + 10) / 10 = 8.25
    const score = computeRubricScore(rubric, {
      rubricId: rubric.id,
      selections: {
        'crit-rel3-1': { levelId: 'lvl-rel3-100' },
        'crit-rel3-2': { levelId: 'lvl-rel3-75' },
        'crit-rel3-3': { levelId: 'lvl-rel3-50' },
      },
    });
    expect(score).toBe(8.25);
    expect(DEFAULT_RUBRICS.some((r) => r.id === RUBRIC_3ESO_RELIGIONES_ID)).toBe(true);
  });

  it('adds the rubric and the 2ª Evaluación task column to ALL 3º ESO classes without touching other courses', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 5,
      rubrics: [],
      classes: [
        makeBook({
          id: 'cls-3a-m',
          name: '3 ESO A - M - Ed - 26/27',
          subject: 'Religión Católica',
          tabs: [
            {
              id: 'tab-3a-ev2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 0,
              folders: [
                {
                  id: 'fld-proy-3a',
                  title: 'Proyectos',
                  color: '#DBEAFE',
                  orderIndex: 0,
                  isCollapsed: false,
                  summaryMode: 'ARITHMETIC_MEAN',
                  ignoreEmpty: true,
                },
              ],
              columns: [
                {
                  id: 'col-nota-3a',
                  folderId: null,
                  title: 'Nota Ev.',
                  color: '#FEF9C3',
                  width: 108,
                  orderIndex: 1,
                  type: 'AVERAGE',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  averageConfig: { sourceColumnIds: ['fld-proy-3a'], weights: { 'fld-proy-3a': 100 }, ignoreEmpty: true },
                },
              ],
            },
          ],
        }),
        makeBook({
          id: 'cls-3b-r',
          name: '3º ESO B · Ribarroja',
          subject: 'Religión',
          tabs: [
            {
              id: 'tab-3b-ev2',
              title: '2ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 0,
              folders: [],
              columns: [
                {
                  id: 'col-nota-3b',
                  folderId: null,
                  title: 'Media 2.ª Ev.',
                  color: '#FEF9C3',
                  width: 108,
                  orderIndex: 0,
                  type: 'AVERAGE',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  averageConfig: { sourceColumnIds: [], weights: {}, ignoreEmpty: true },
                },
              ],
            },
          ],
        }),
        makeBook({
          id: 'cls-2a-m',
          name: '2º ESO A · Manises',
          subject: 'Religión',
          tabs: [],
        }),
        makeBook({
          id: 'cls-4a-r',
          name: '4º ESO A · Ribarroja',
          subject: 'Religión',
          tabs: [],
        }),
      ],
      templates: [
        makeBook({
          id: 'tpl-3eso',
          name: 'Plantilla 3º ESO',
          isTemplate: true,
          tabs: [],
        }),
      ],
    };

    const hydrated = hydrateWorkspace(raw)!;
    expect(hydrated.version).toBe(6);

    // Rubric added once
    expect(hydrated.rubrics.filter((r) => r.id === RUBRIC_3ESO_RELIGIONES_ID)).toHaveLength(1);

    // 3º ESO A (with Proyectos folder): placed inside Proyectos folder
    const cls3a = hydrated.classes.find((c) => c.id === 'cls-3a-m')!;
    const eval2A = findFixedTabInBook(cls3a, 'EVAL_2')!;
    const col3a = eval2A.columns.find((c) => c.id === makeReligiones3EsoColumnId('cls-3a-m'))!;
    expect(col3a).toBeDefined();
    expect(col3a.title).toBe(RELIGIONES_3ESO_TASK_TITLE);
    expect(col3a.type).toBe('RUBRIC');
    expect(col3a.rubricId).toBe(RUBRIC_3ESO_RELIGIONES_ID);
    expect(col3a.folderId).toBe('fld-proy-3a');
    expect(col3a.lomloeCriteriaIds).toEqual(RELIGIONES_3ESO_LOMLOE_CRITERIA);

    // 3º ESO B (without Proyectos folder): placed top-level BEFORE Nota Ev. / Media AVERAGE column
    const cls3b = hydrated.classes.find((c) => c.id === 'cls-3b-r')!;
    const eval2B = findFixedTabInBook(cls3b, 'EVAL_2')!;
    const col3bId = makeReligiones3EsoColumnId('cls-3b-r');
    const col3b = eval2B.columns.find((c) => c.id === col3bId)!;
    expect(col3b).toBeDefined();
    expect(col3b.folderId).toBeNull();
    expect(eval2B.itemOrder).toEqual([col3bId, 'col-nota-3b']);

    // Other courses and templates were NOT modified
    const cls2a = hydrated.classes.find((c) => c.id === 'cls-2a-m')!;
    expect(findFixedTabInBook(cls2a, 'EVAL_2')!.columns).toHaveLength(0);
    const cls4a = hydrated.classes.find((c) => c.id === 'cls-4a-r')!;
    expect(findFixedTabInBook(cls4a, 'EVAL_2')!.columns).toHaveLength(0);
    expect(hydrated.templates[0].tabs).toHaveLength(0);
  });

  it('is idempotent and merges deterministically across two offline devices', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 5,
      rubrics: [],
      classes: [makeBook({ id: 'cls-3a', name: '3º ESO A · Manises', subject: 'Religión' })],
    };

    const devA = hydrateWorkspace(structuredClone(raw))!;
    const devB = hydrateWorkspace(structuredClone(raw))!;

    // Re-running migration directly or hydrating v6 does not duplicate
    const reMigrated = applyReligiones3EsoMigration(devA.rubrics, devA.classes);
    expect(reMigrated.rubrics).toHaveLength(1);
    expect(findFixedTabInBook(reMigrated.classes[0], 'EVAL_2')!.columns).toHaveLength(1);

    // 3-way merge of two independently hydrated devices yields 0 duplicates and 0 conflicts
    const merged = mergeWorkspaces3Way(devA, devA, devB);
    expect(merged.cellConflicts).toHaveLength(0);
    expect(merged.workspace.rubrics).toHaveLength(1);
    expect(findFixedTabInBook(merged.workspace.classes[0], 'EVAL_2')!.columns).toHaveLength(1);

    // Once at v6, deleting the column is respected on subsequent hydrations
    const withoutCol = structuredClone(devA);
    const ev2 = findFixedTabInBook(withoutCol.classes[0], 'EVAL_2')!;
    ev2.columns = [];
    ev2.itemOrder = [];
    const reHydrated = hydrateWorkspace(withoutCol)!;
    expect(findFixedTabInBook(reHydrated.classes[0], 'EVAL_2')!.columns).toHaveLength(0);
  });
});
