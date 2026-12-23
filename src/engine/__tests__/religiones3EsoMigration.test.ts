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
import { cellKey, type ClassBook, type GradebookWorkspace } from '../../types/gradebook';
import { findFixedTabInBook } from '../fixedTabs';
import { computeRubricScore } from '../gradeMath';
import { collectPendingItems } from '../pendingItems';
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

describe('Rúbrica y tarea Las religiones (3º ESO · 2ª Evaluación · v6/v7)', () => {
  it('defines the 2-criterion rubric (50% Contenido, 50% Comunicación oral) with levels 10/7.5/5/2.5/0', () => {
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
    expect(rubric.criteria).toEqual([
      { id: 'crit-rel3-1', title: '1. Contenido', weight: 50 },
      { id: 'crit-rel3-2', title: '2. Comunicación oral', weight: 50 },
    ]);
    expect(rubric.criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);

    // Criterion 1 must stay general (without mentioning "5 apartados" or specific religions)
    for (const lvl of rubric.levels) {
      const desc1 = rubric.descriptors[`crit-rel3-1::${lvl.id}`] ?? '';
      expect(desc1.trim().length).toBeGreaterThan(20);
      expect(desc1.toLowerCase()).not.toContain('5 apartados');
      expect(desc1.toLowerCase()).not.toContain('religión');

      const desc2 = rubric.descriptors[`crit-rel3-2::${lvl.id}`] ?? '';
      expect(desc2.trim().length).toBeGreaterThan(20);
    }

    // Score sanity check: Sobresaliente (50%) + Notable (50%) = (100*0.5 + 75*0.5) / 10 = 8.75
    const score = computeRubricScore(rubric, {
      rubricId: rubric.id,
      selections: {
        'crit-rel3-1': { levelId: 'lvl-rel3-100' },
        'crit-rel3-2': { levelId: 'lvl-rel3-75' },
      },
    });
    expect(score).toBe(8.75);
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
                  averageConfig: {
                    sourceColumnIds: ['fld-proy-3a'],
                    weights: { 'fld-proy-3a': 100 },
                    ignoreEmpty: true,
                  },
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
    expect(hydrated.version).toBe(10);

    // Rubric added once with 2 criteria at 50%/50%
    const rubricsMatch = hydrated.rubrics.filter((r) => r.id === RUBRIC_3ESO_RELIGIONES_ID);
    expect(rubricsMatch).toHaveLength(1);
    expect(rubricsMatch[0].criteria).toHaveLength(2);

    // 3º ESO A: "Trabajo: Las religiones" preserved inside Trabajos folder after v6+v7+v8
    const cls3a = hydrated.classes.find((c) => c.id === 'cls-3a-m')!;
    const eval2A = findFixedTabInBook(cls3a, 'EVAL_2')!;
    const trabajosA = eval2A.folders.find((f) => f.title === 'Trabajos')!;
    const col3a = eval2A.columns.find((c) => c.id === makeReligiones3EsoColumnId('cls-3a-m'))!;
    expect(col3a).toBeDefined();
    expect(col3a.title).toBe(RELIGIONES_3ESO_TASK_TITLE);
    expect(col3a.type).toBe('RUBRIC');
    expect(col3a.rubricId).toBe(RUBRIC_3ESO_RELIGIONES_ID);
    expect(col3a.folderId).toBe(trabajosA.id);
    expect(col3a.lomloeCriteriaIds).toEqual(RELIGIONES_3ESO_LOMLOE_CRITERIA);

    // 3º ESO B: "Trabajo: Las religiones" also preserved inside Trabajos folder and Nota column kept
    const cls3b = hydrated.classes.find((c) => c.id === 'cls-3b-r')!;
    const eval2B = findFixedTabInBook(cls3b, 'EVAL_2')!;
    const trabajosB = eval2B.folders.find((f) => f.title === 'Trabajos')!;
    const col3bId = makeReligiones3EsoColumnId('cls-3b-r');
    const col3b = eval2B.columns.find((c) => c.id === col3bId)!;
    expect(col3b).toBeDefined();
    expect(col3b.folderId).toBe(trabajosB.id);
    expect(eval2B.itemOrder).toContain('col-nota-3b');

    // Other ESO courses do NOT receive the 3º ESO religions rubric task, and templates are untouched
    const cls2a = hydrated.classes.find((c) => c.id === 'cls-2a-m')!;
    expect(
      findFixedTabInBook(cls2a, 'EVAL_2')!.columns.some((c) => c.rubricId === RUBRIC_3ESO_RELIGIONES_ID)
    ).toBe(false);
    const cls4a = hydrated.classes.find((c) => c.id === 'cls-4a-r')!;
    expect(
      findFixedTabInBook(cls4a, 'EVAL_2')!.columns.some((c) => c.rubricId === RUBRIC_3ESO_RELIGIONES_ID)
    ).toBe(false);
    expect(hydrated.templates[0].tabs).toHaveLength(0);
  });

  it('migrates v6 workspace preserving already-entered criteria 1 & 2 selections and recalculating 50/50 grades', () => {
    const colId = makeReligiones3EsoColumnId('cls-3a');
    const v6Workspace: Partial<GradebookWorkspace> = {
      version: 6,
      rubrics: [
        {
          id: RUBRIC_3ESO_RELIGIONES_ID,
          title: 'Rúbrica: Trabajo sobre las religiones (3º ESO)',
          description: 'Antigua de 3 criterios',
          minScore: 0,
          maxScore: 10,
          decimals: 2,
          levels: [
            { id: 'lvl-rel3-100', title: 'Sobresaliente', percentage: 100, color: '#DCFCE7' },
            { id: 'lvl-rel3-75', title: 'Notable', percentage: 75, color: '#E0F2FE' },
            { id: 'lvl-rel3-50', title: 'Suficiente', percentage: 50, color: '#FEF9C3' },
            { id: 'lvl-rel3-25', title: 'Muy insuficiente', percentage: 25, color: '#FFEDD5' },
            { id: 'lvl-rel3-0', title: 'Sin evidencia', percentage: 0, color: '#FFE4E6' },
          ],
          criteria: [
            { id: 'crit-rel3-1', title: '1. Investigación y dominio del contenido', weight: 50 },
            { id: 'crit-rel3-2', title: '2. Producto visual y exposición', weight: 30 },
            { id: 'crit-rel3-3', title: '3. Trabajo en grupo y cooperación', weight: 20 },
          ],
          descriptors: {
            'crit-rel3-1::lvl-rel3-100': 'Old 1',
            'crit-rel3-3::lvl-rel3-100': 'Old 3',
          },
        },
      ],
      classes: [
        makeBook({
          id: 'cls-3a',
          name: '3º ESO A · Manises',
          subject: 'Religión',
          students: [
            { id: 'st-1', firstName: 'Ana', lastName: 'García', tags: [], orderIndex: 0 },
            { id: 'st-2', firstName: 'Luis', lastName: 'Pérez', tags: [], orderIndex: 1 },
            { id: 'st-3', firstName: 'Marta', lastName: 'Ruiz', tags: [], orderIndex: 2 },
          ],
          tabs: [
            {
              id: 'cls-3a_fixed_eval_2',
              fixedKey: 'EVAL_2',
              title: '2.ª Evaluación',
              color: '#FEF9C3',
              orderIndex: 2,
              folders: [],
              columns: [
                {
                  id: colId,
                  folderId: null,
                  title: RELIGIONES_3ESO_TASK_TITLE,
                  color: '#DBEAFE',
                  width: 108,
                  orderIndex: 0,
                  type: 'RUBRIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'CELL_BG',
                  rubricId: RUBRIC_3ESO_RELIGIONES_ID,
                },
              ],
            },
          ],
          cells: {
            // Ana had Sobresaliente (1) + Sobresaliente (2) -> under 50/30/20 was 8.00, now 50/50 = 10.00
            [cellKey('st-1', colId)]: {
              grade: 8,
              comment: 'Buen trabajo',
              rubricEval: {
                rubricId: RUBRIC_3ESO_RELIGIONES_ID,
                selections: {
                  'crit-rel3-1': { levelId: 'lvl-rel3-100' },
                  'crit-rel3-2': { levelId: 'lvl-rel3-100' },
                },
              },
            },
            // Luis had Notable (1) + Suficiente (2) -> under 50/30/20 was 5.25, now 50/50 = 6.25
            [cellKey('st-2', colId)]: {
              grade: 5.25,
              comment: '',
              rubricEval: {
                rubricId: RUBRIC_3ESO_RELIGIONES_ID,
                selections: {
                  'crit-rel3-1': { levelId: 'lvl-rel3-75' },
                  'crit-rel3-2': { levelId: 'lvl-rel3-50' },
                },
              },
            },
            // Marta had manual override 9.10 -> must remain 9.10
            [cellKey('st-3', colId)]: {
              grade: 9.1,
              comment: 'Manual',
              manualOverride: true,
              rubricEval: {
                rubricId: RUBRIC_3ESO_RELIGIONES_ID,
                selections: {
                  'crit-rel3-1': { levelId: 'lvl-rel3-75' },
                  'crit-rel3-2': { levelId: 'lvl-rel3-75' },
                },
              },
            },
          },
        }),
      ],
    };

    const migrated = hydrateWorkspace(v6Workspace)!;
    expect(migrated.version).toBe(10);

    const rubric = migrated.rubrics.find((r) => r.id === RUBRIC_3ESO_RELIGIONES_ID)!;
    expect(rubric.criteria).toEqual([
      { id: 'crit-rel3-1', title: '1. Contenido', weight: 50 },
      { id: 'crit-rel3-2', title: '2. Comunicación oral', weight: 50 },
    ]);

    const cls = migrated.classes[0];
    const st1Cell = cls.cells[cellKey('st-1', colId)];
    expect(st1Cell.rubricEval?.selections).toEqual({
      'crit-rel3-1': { levelId: 'lvl-rel3-100' },
      'crit-rel3-2': { levelId: 'lvl-rel3-100' },
    });
    expect(st1Cell.grade).toBe(10);
    expect(st1Cell.comment).toBe('Buen trabajo');

    const st2Cell = cls.cells[cellKey('st-2', colId)];
    expect(st2Cell.rubricEval?.selections).toEqual({
      'crit-rel3-1': { levelId: 'lvl-rel3-75' },
      'crit-rel3-2': { levelId: 'lvl-rel3-50' },
    });
    expect(st2Cell.grade).toBe(6.25);

    const st3Cell = cls.cells[cellKey('st-3', colId)];
    expect(st3Cell.manualOverride).toBe(true);
    expect(st3Cell.grade).toBe(9.1);

    // Since criterion 3 is removed, st-1 and st-2 are now complete rubrics (not flagged as incomplete)
    const pending = collectPendingItems(migrated);
    expect(pending.incompleteRubrics).toHaveLength(0);

    // Once at v7, teacher edits to the rubric are preserved on re-hydration
    const editedV7 = structuredClone(migrated);
    editedV7.rubrics[0].criteria[0].title = '1. Contenido adaptado';
    const reHydrated = hydrateWorkspace(editedV7)!;
    expect(reHydrated.rubrics[0].criteria[0].title).toBe('1. Contenido adaptado');
  });

  it('is idempotent and merges deterministically across two offline devices', () => {
    const raw: Partial<GradebookWorkspace> = {
      version: 5,
      rubrics: [],
      classes: [makeBook({ id: 'cls-3a', name: '3º ESO A · Manises', subject: 'Religión' })],
    };

    const devA = hydrateWorkspace(structuredClone(raw))!;
    const devB = hydrateWorkspace(structuredClone(raw))!;

    // Re-running migration directly or hydrating v8 does not duplicate
    const beforeCount = findFixedTabInBook(devA.classes[0], 'EVAL_2')!.columns.length;
    const reMigrated = applyReligiones3EsoMigration(devA.rubrics, devA.classes);
    expect(reMigrated.rubrics).toHaveLength(1);
    expect(findFixedTabInBook(reMigrated.classes[0], 'EVAL_2')!.columns).toHaveLength(beforeCount);

    // 3-way merge of two independently hydrated devices yields 0 duplicates and 0 conflicts
    const merged = mergeWorkspaces3Way(devA, devA, devB);
    expect(merged.cellConflicts).toHaveLength(0);
    expect(merged.workspace.rubrics).toHaveLength(1);
    expect(findFixedTabInBook(merged.workspace.classes[0], 'EVAL_2')!.columns).toHaveLength(beforeCount);

    // Once at v8, deleting the column is respected on subsequent hydrations
    const withoutCol = structuredClone(devA);
    const ev2 = findFixedTabInBook(withoutCol.classes[0], 'EVAL_2')!;
    ev2.columns = [];
    ev2.itemOrder = [];
    const reHydrated = hydrateWorkspace(withoutCol)!;
    expect(findFixedTabInBook(reHydrated.classes[0], 'EVAL_2')!.columns).toHaveLength(0);
  });
});
