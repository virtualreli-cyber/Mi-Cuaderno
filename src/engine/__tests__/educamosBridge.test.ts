import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  buildEducamosCommentsTransferItem,
  buildEducamosTransferItem,
  createEducamosTransferBatch,
  EDUCAMOS_BRIDGE_PROTOCOL,
  formatEducamosStudentName,
} from '../../services/educamosBridge';
import { createEducamosDoneTracking } from '../educamos';
import {
  cellKey,
  type ClassBook,
  type ColumnEntity,
  type StudentEntity,
} from '../../types/gradebook';

const makeStudent = (
  id: string,
  lastName: string,
  firstName: string,
  isHidden = false
): StudentEntity => ({
  id,
  firstName,
  lastName,
  tags: [],
  orderIndex: 0,
  isHidden,
});

const makeColumn = (overrides: Partial<ColumnEntity> = {}): ColumnEntity => ({
  id: 'col-1',
  folderId: 'f-1',
  title: 'Pena de mort',
  color: '#ffffff',
  orderIndex: 0,
  type: 'NUMERIC',
  minValue: 0,
  maxValue: 10,
  passThreshold: 5,
  colorMode: 'NONE',
  decimals: 2,
  width: 90,
  ...overrides,
});

const makeBook = (col: ColumnEntity, students: StudentEntity[], cells: ClassBook['cells']): ClassBook => ({
  id: 'book-4esob',
  name: '4º ESO B',
  subject: 'Religión',
  school: 'Ribarroja',
  year: '2026-27',
  color: '#3b82f6',
  passThreshold: 5,
  sortMode: 'LAST_ASC',
  tabs: [
    {
      id: 'tab-1ev',
      title: '1ª Evaluación',
      color: '#f1f5f9',
      orderIndex: 0,
      folders: [
        {
          id: 'f-1',
          title: 'Projectes',
          color: '#dbeafe',
          orderIndex: 0,
          isCollapsed: false,
          summaryMode: 'ARITHMETIC_MEAN',
        },
      ],
      columns: [col],
    },
  ],
  students,
  cells,
});

describe('educamosBridge payload builder', () => {
  it('builds a FULL mirror item including null empty grades and excluding hidden students', () => {
    const students = [
      makeStudent('s2', 'Pérez Gómez', 'Luis'),
      makeStudent('s1', 'Álvarez Ruiz', 'Ana'),
      makeStudent('s3', 'Oculto', 'Pedro', true),
    ];
    const col = makeColumn();
    const cells = {
      [cellKey('s1', col.id)]: { grade: 7.596, comment: '' },
      // s2 intentionally empty -> must be sent as grade: null for total mirror
      [cellKey('s3', col.id)]: { grade: 9, comment: '' },
    };
    const book = makeBook(col, students, cells);

    const item = buildEducamosTransferItem(book, col, 'FULL');
    expect(item.itemKey).toBe('book-4esob::col-1');
    expect(item.school).toBe('Ribarroja');
    expect(item.tabTitle).toBe('1ª Evaluación');
    expect(item.folderTitle).toBe('Projectes');
    expect(item.mode).toBe('FULL');
    expect(item.classRosterNames).toEqual(['Álvarez Ruiz, Ana', 'Pérez Gómez, Luis']);
    expect(item.grades).toEqual([
      {
        studentId: 's1',
        lastName: 'Álvarez Ruiz',
        firstName: 'Ana',
        fullName: 'Álvarez Ruiz, Ana',
        grade: 7.6,
      },
      {
        studentId: 's2',
        lastName: 'Pérez Gómez',
        firstName: 'Luis',
        fullName: 'Pérez Gómez, Luis',
        grade: null,
      },
    ]);
  });

  it('builds a DIFF_ONLY item with only outdated students while preserving full classRosterNames', () => {
    const students = [
      makeStudent('s1', 'Álvarez Ruiz', 'Ana'),
      makeStudent('s2', 'Pérez Gómez', 'Luis'),
      makeStudent('s3', 'Martín Díaz', 'Sara'),
    ];
    const baseCol = makeColumn();
    const initialCells = {
      [cellKey('s1', baseCol.id)]: { grade: 7, comment: '' },
      [cellKey('s2', baseCol.id)]: { grade: 8, comment: '' },
      [cellKey('s3', baseCol.id)]: { grade: 6, comment: '' },
    };
    const syncedCol = makeColumn({
      educamos: createEducamosDoneTracking(baseCol, students, initialCells),
    });

    // Only s2 changed (8 -> null cleared) and s3 changed (6 -> 9.25)
    const updatedCells = {
      [cellKey('s1', syncedCol.id)]: { grade: 7, comment: '' },
      [cellKey('s2', syncedCol.id)]: { grade: null, comment: '' },
      [cellKey('s3', syncedCol.id)]: { grade: 9.25, comment: '' },
    };
    const book = makeBook(syncedCol, students, updatedCells);

    const item = buildEducamosTransferItem(book, syncedCol, 'DIFF_ONLY');
    expect(item.mode).toBe('DIFF_ONLY');
    expect(item.classRosterNames).toHaveLength(3);
    expect(item.grades).toEqual([
      {
        studentId: 's3',
        lastName: 'Martín Díaz',
        firstName: 'Sara',
        fullName: 'Martín Díaz, Sara',
        grade: 9.25,
        previousGrade: 6,
      },
      {
        studentId: 's2',
        lastName: 'Pérez Gómez',
        firstName: 'Luis',
        fullName: 'Pérez Gómez, Luis',
        grade: null,
        previousGrade: 8,
      },
    ]);
  });

  it('creates a valid protocol batch and filters out empty items', () => {
    const students = [makeStudent('s1', 'García', 'Ana')];
    const col = makeColumn();
    const book = makeBook(col, students, {
      [cellKey('s1', col.id)]: { grade: 8.5, comment: '' },
    });
    const fullItem = buildEducamosTransferItem(book, col, 'FULL');
    const emptyDiffItem = buildEducamosTransferItem(book, col, 'DIFF_ONLY');

    const batch = createEducamosTransferBatch({
      label: '4º ESO B · Pena de mort',
      items: [fullItem, emptyDiffItem],
      mergeStrategy: 'UPSERT',
    });

    expect(batch.protocol).toBe(EDUCAMOS_BRIDGE_PROTOCOL);
    expect(batch.items).toHaveLength(1);
    expect(formatEducamosStudentName({ lastName: '  López  ', firstName: ' Eva ' })).toBe(
      'López, Eva'
    );
  });

  it('builds a COMMENTS transfer item for TEXT columns with grades=[] and alphabetical trimmed comments', () => {
    const students = [
      makeStudent('s2', 'Pérez Gómez', 'Luis'),
      makeStudent('s1', 'Álvarez Ruiz', 'Ana'),
      makeStudent('s3', 'Oculto', 'Pedro', true),
    ];
    const col = makeColumn({ id: 'col-com', title: 'Comentarios 1ª Ev.', type: 'TEXT' });
    const cells = {
      [cellKey('s1', col.id)]: { grade: null, comment: '  Buen trabajo en el portfolio.  ' },
      [cellKey('s2', col.id)]: { grade: null, comment: '' },
      [cellKey('s3', col.id)]: { grade: null, comment: 'No debe enviarse' },
    };
    const book = makeBook(col, students, cells);

    const item = buildEducamosCommentsTransferItem(book, col);
    expect(item.itemKind).toBe('COMMENTS');
    expect(item.grades).toEqual([]);
    expect(item.classRosterNames).toEqual(['Álvarez Ruiz, Ana', 'Pérez Gómez, Luis']);
    expect(item.comments).toEqual([
      {
        studentId: 's1',
        lastName: 'Álvarez Ruiz',
        firstName: 'Ana',
        fullName: 'Álvarez Ruiz, Ana',
        comment: 'Buen trabajo en el portfolio.',
      },
      {
        studentId: 's2',
        lastName: 'Pérez Gómez',
        firstName: 'Luis',
        fullName: 'Pérez Gómez, Luis',
        comment: '',
      },
    ]);

    const batch = createEducamosTransferBatch({
      label: 'Comentarios 4º ESO B',
      items: [item],
      mergeStrategy: 'UPSERT',
    });
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0].itemKind).toBe('COMMENTS');
  });
});

describe('educamos-extension matcher logic', () => {
  // Execute educamos-matcher.js in a clean VM context simulating a browser content script
  const matcherSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'educamos-extension/educamos-matcher.js'),
    'utf8'
  );
  const sandbox: Record<string, unknown> = { globalThis: {} };
  sandbox.window = sandbox.globalThis;
  vm.runInNewContext(matcherSrc, sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matcher = (sandbox.globalThis as any).CuadernoEducamosMatcher;

  it('detects Ribarroja and Manises from hostnames', () => {
    expect(
      matcher.detectSchoolFromHostname('asuncionntraseniora-diocesanos-riba.educamos.com')
    ).toBe('Ribarroja');
    expect(
      matcher.detectSchoolFromHostname('sagradafamilia-diocesanos-manises.educamos.com')
    ).toBe('Manises');
    expect(matcher.detectSchoolFromHostname('otro.educamos.com')).toBe('UNKNOWN');
  });

  it('ignores dummy Ribarroja rows starting with ZZ,', () => {
    expect(matcher.isIgnoredEducamosStudent('ZZ, ANS ALUMNO PRUEBA', ['ZZ,'])).toBe(true);
    expect(matcher.isIgnoredEducamosStudent('zz, ans alumno', ['ZZ,'])).toBe(true);
    expect(matcher.isIgnoredEducamosStudent('ZAMORA RUIZ, ANA', ['ZZ,'])).toBe(false);
  });

  it('NEVER rounds grades: formats exact values only and blocks any grade that requires rounding or clamping', () => {
    expect(matcher.formatGradeForEducamos(7.5, false)).toBe('7,50');
    expect(matcher.formatGradeForEducamos(7.6, false)).toBe('7,60');
    expect(matcher.formatGradeForEducamos(0, false)).toBe('0,00');
    expect(matcher.formatGradeForEducamos(10, false)).toBe('10,00');
    expect(matcher.formatGradeForEducamos(null, false)).toBe('');

    // Integer-only evaluation column: exact integers pass, ANY decimal is BLOCKED (never rounded to 8!)
    expect(matcher.formatGradeForEducamos(8, true)).toBe('8');
    expect(matcher.formatGradeForEducamos(7.5, true)).toBeNull();
    expect(matcher.formatGradeForEducamos(7.6, true)).toBeNull();
    expect(matcher.formatGradeForEducamos(null, true)).toBe('');
    expect(matcher.evaluateGradeForEducamos(7.5, { isEvalColumn: true })).toMatchObject({
      ok: false,
      reasonCode: 'PRECISION_BLOCKED',
    });

    // Activity column (2 decimals): 3-decimal grade is BLOCKED (never rounded to 7,53!)
    expect(matcher.formatGradeForEducamos(7.525, false)).toBeNull();
    expect(matcher.evaluateGradeForEducamos(7.525, { isEvalColumn: false })).toMatchObject({
      ok: false,
      reasonCode: 'PRECISION_BLOCKED',
    });

    // Out-of-range grades are BLOCKED (never clamped!)
    expect(matcher.formatGradeForEducamos(10.5, false)).toBeNull();
    expect(matcher.formatGradeForEducamos(-1, false)).toBeNull();
    expect(matcher.evaluateGradeForEducamos(10.5, { isEvalColumn: false })).toMatchObject({
      ok: false,
      reasonCode: 'OUT_OF_RANGE',
    });

    // Exact equality NEVER treats 7.5 and 8 as equal (even if isEvalCol=true is passed)
    expect(matcher.gradesAreEqual(7.5, 8, true)).toBe(false);
    expect(matcher.gradesAreEqual(7.5, 8, false)).toBe(false);
    expect(matcher.gradesAreEqual(7.525, 7.53, false)).toBe(false);
    expect(matcher.gradesAreEqual(7.5, 7.5, true)).toBe(true);
    expect(matcher.gradesAreEqual(7, 7.0, true)).toBe(true);
  });

  it('never misclassifies exam or activity columns containing "Evaluación"/"Avaluació" as integer-only eval columns', () => {
    // True official term evaluation columns
    expect(matcher.isEvaluationColumn('1EV', '1ª EVALUACIÓN')).toBe(true);
    expect(matcher.isEvaluationColumn('2EV', '2ª Evaluación')).toBe(true);
    expect(matcher.isEvaluationColumn('3EV', '3a Avaluació')).toBe(true);
    expect(matcher.isEvaluationColumn('ORD', 'Evaluación Ordinaria')).toBe(true);
    expect(matcher.isEvaluationColumn('EXT', 'Evaluación Extraordinaria')).toBe(true);
    expect(matcher.isEvaluationColumn('FIN', 'Evaluación Final')).toBe(true);

    // Exam / activity columns that previously triggered false positives and caused 7,5 -> 8 rounding!
    expect(matcher.isEvaluationColumn('EX1', 'Pruebas de evaluación: Examen Tema 1')).toBe(false);
    expect(matcher.isEvaluationColumn('EX1', "Proves d'avaluació: Examen Tema 1")).toBe(false);
    expect(matcher.isEvaluationColumn('EV1', 'Exámenes: 1ª Evaluación')).toBe(false);
    expect(matcher.isEvaluationColumn('EX1', 'Examen 1ª Evaluación')).toBe(false);
    expect(matcher.isEvaluationColumn('PR1', 'Prueba de evaluación escrita')).toBe(false);
    expect(matcher.isEvaluationColumn('T2', 'Evaluación Tema 2')).toBe(false);
    expect(matcher.isEvaluationColumn('PR2', 'Projectes: Pena de mort')).toBe(false);
  });

  it('matches students accurately ignoring accents/case, handles token swap safely, and blocks ambiguous or missing rows', () => {
    const educamosRows = [
      { rowIndex: 0, fullName: 'PEÑA GÓMEZ, MARÍA', cellsByBodyIdx: {} },
      { rowIndex: 1, fullName: 'GARCIA LOPEZ, JUAN CARLOS', cellsByBodyIdx: {} },
      { rowIndex: 2, fullName: 'MARTINEZ RUIZ, ANA', cellsByBodyIdx: {} },
      { rowIndex: 3, fullName: 'MARTINEZ RUIZ, ANA', cellsByBodyIdx: {} },
    ];

    expect(matcher.matchStudentName('Pena Gomez, Maria', educamosRows)).toMatchObject({
      status: 'MATCHED',
      row: { rowIndex: 0 },
    });
    // Compound split slightly differently across comma -> Tier 2 unambiguous token match
    expect(matcher.matchStudentName('Garcia, Lopez Juan Carlos', educamosRows)).toMatchObject({
      status: 'MATCHED',
      row: { rowIndex: 1 },
      matchTier: 'TOKENS',
    });
    // Duplicate name in Educamos -> must NOT guess
    expect(matcher.matchStudentName('Martínez Ruiz, Ana', educamosRows).status).toBe('AMBIGUOUS');
    // Missing student -> UNMATCHED
    expect(matcher.matchStudentName('Desconocido, Alumno', educamosRows).status).toBe('UNMATCHED');
  });

  it('ranks classes accurately by roster overlap (even for mixed groups like 1º BAC) and enforces school check', () => {
    const educamosRows = [
      { rowIndex: 0, fullName: 'ALVAREZ RUIZ, ANA', className: '1º BAC-A', cellsByBodyIdx: {} },
      { rowIndex: 1, fullName: 'PEREZ GOMEZ, LUIS', className: '1º BAC-B', cellsByBodyIdx: {} },
    ];

    const matchingItem = {
      itemKey: 'bac::c1',
      school: 'Ribarroja',
      classRosterNames: ['Álvarez Ruiz, Ana', 'Pérez Gómez, Luis'],
      grades: [{ studentId: 's1', fullName: 'Álvarez Ruiz, Ana', grade: 8 }],
      createdAt: '2026-12-03T09:00:00Z',
    };
    const wrongSchoolItem = {
      ...matchingItem,
      itemKey: 'bac-m::c1',
      school: 'Manises',
    };
    const otherClassItem = {
      itemKey: 'eso1::c1',
      school: 'Ribarroja',
      classRosterNames: ['OTRO, UNO', 'OTRO, DOS'],
      grades: [],
      createdAt: '2026-12-03T09:00:00Z',
    };

    const ranked = matcher.rankQueuedItemsForPage(
      [matchingItem, wrongSchoolItem, otherClassItem],
      'Ribarroja',
      educamosRows
    );
    expect(ranked.matching.map((e: { item: { itemKey: string } }) => e.item.itemKey)).toEqual([
      'bac::c1',
    ]);
    expect(
      ranked.otherClassSameSchool.map((e: { item: { itemKey: string } }) => e.item.itemKey)
    ).toEqual(['eso1::c1']);
    expect(ranked.otherSchool.map((e: { item: { itemKey: string } }) => e.item.itemKey)).toEqual([
      'bac-m::c1',
    ]);
  });

  it('builds a total-mirror fill plan that clears empty cells, flags DIFF conflicts, and never auto-picks 1EV', () => {
    const educamosCols = [
      { bodyColIdx: 3, code: 'PR2', fullTitle: 'Projectes: Pena de mort', isEvalColumn: false },
      { bodyColIdx: 9, code: '1EV', fullTitle: '1ª EVALUACIÓN', isEvalColumn: true },
    ];

    // Auto-suggestion picks PR2 by title and never auto-picks 1EV
    expect(
      matcher.suggestEducamosColumn({ columnTitle: 'Pena de mort' }, educamosCols, null)?.code
    ).toBe('PR2');
    expect(
      matcher.suggestEducamosColumn({ columnTitle: '1ª Evaluación' }, educamosCols, null)
    ).toBeNull();

    const educamosRows = [
      {
        rowIndex: 0,
        fullName: 'ALVAREZ RUIZ, ANA',
        cellsByBodyIdx: { 3: { text: '7,50' } },
      },
      {
        rowIndex: 1,
        fullName: 'PEREZ GOMEZ, LUIS',
        cellsByBodyIdx: { 3: { text: '6,00' } },
      },
      {
        rowIndex: 2,
        fullName: 'MARTIN DIAZ, SARA',
        cellsByBodyIdx: { 3: { text: '8,25' } },
      },
    ];

    const diffItem = {
      mode: 'DIFF_ONLY',
      grades: [
        // Cleared in Cuaderno (total mirror -> WILL_CLEAR)
        { studentId: 's1', fullName: 'Álvarez Ruiz, Ana', grade: null, previousGrade: 7.5 },
        // Changed in Cuaderno, AND Educamos has 6,00 instead of expected 5,00 -> CONFLICT_WARNING
        { studentId: 's2', fullName: 'Pérez Gómez, Luis', grade: 9, previousGrade: 5 },
        // Already equal in Educamos -> UNCHANGED
        { studentId: 's3', fullName: 'Martín Díaz, Sara', grade: 8.25, previousGrade: 7 },
      ],
    };

    const plan = matcher.buildFillPlan(diffItem, educamosCols[0], educamosRows);
    expect(plan.counts).toEqual({
      total: 3,
      willSet: 1,
      willClear: 1,
      unchanged: 1,
      conflicts: 1,
      unmatched: 0,
      blocked: 0,
    });
    expect(plan.actions[0]).toMatchObject({ status: 'WILL_CLEAR', targetText: '', defaultChecked: true });
    expect(plan.actions[1]).toMatchObject({
      status: 'WILL_SET',
      targetText: '9,00',
      conflictWithEducamos: true,
      defaultChecked: true,
    });
    expect(plan.actions[2]).toMatchObject({ status: 'UNCHANGED', defaultChecked: false });

    // Verify after-colon auto-suggestion works for exam columns with "evaluación" in category
    const examCols = [
      {
        bodyColIdx: 4,
        code: 'EX1',
        fullTitle: 'Pruebas de evaluación: Examen Tema 2',
        isEvalColumn: matcher.isEvaluationColumn('EX1', 'Pruebas de evaluación: Examen Tema 2'),
      },
      { bodyColIdx: 9, code: '1EV', fullTitle: '1ª EVALUACIÓN', isEvalColumn: true },
    ];
    expect(examCols[0].isEvalColumn).toBe(false);
    expect(
      matcher.suggestEducamosColumn({ columnTitle: 'Examen Tema 2' }, examCols, null)?.code
    ).toBe('EX1');

    // Verify 7.5 on exam column writes exact "7,50", while 7.5 on 1EV is HARD-BLOCKED (never rounded to 8!)
    const examItem = {
      mode: 'FULL',
      grades: [
        { studentId: 's1', fullName: 'Álvarez Ruiz, Ana', grade: 7.5 },
        { studentId: 's2', fullName: 'Pérez Gómez, Luis', grade: 8 },
      ],
    };
    const examPlan = matcher.buildFillPlan(examItem, examCols[0], educamosRows);
    expect(examPlan.actions[0]).toMatchObject({
      status: 'WILL_SET',
      targetText: '7,50',
      selectable: true,
      defaultChecked: true,
    });

    const evalPlan = matcher.buildFillPlan(examItem, examCols[1], educamosRows);
    expect(evalPlan.counts).toMatchObject({ blocked: 1, willSet: 1 });
    expect(evalPlan.actions[0]).toMatchObject({
      status: 'PRECISION_BLOCKED',
      targetText: '7,5',
      selectable: false,
      defaultChecked: false,
    });
    expect(evalPlan.actions[1]).toMatchObject({
      status: 'WILL_SET',
      targetText: '8',
      selectable: true,
      defaultChecked: true,
    });

    // Verify 2-to-1 duplicate row collision blocks both grade entries
    const gradeCollisionPlan = matcher.buildFillPlan(
      {
        mode: 'FULL',
        grades: [
          { studentId: 'a1', fullName: 'Álvarez Ruiz, Ana', grade: 7.5 },
          { studentId: 'a2', fullName: 'ALVAREZ, RUIZ ANA', grade: 9 },
        ],
      },
      examCols[0],
      educamosRows
    );
    expect(gradeCollisionPlan.counts.unmatched).toBe(2);
    expect(gradeCollisionPlan.actions[0]).toMatchObject({ status: 'AMBIGUOUS', selectable: false });
    expect(gradeCollisionPlan.actions[1]).toMatchObject({ status: 'AMBIGUOUS', selectable: false });
  });

  it('builds a strict zero-error comments fill plan blocking overwrites/clears by default, length overflows, and collisions', () => {
    const educamosRows = [
      { rowIndex: 0, fullName: 'ALVAREZ RUIZ, ANA', educamosStudentId: 'u1', currentComment: '' },
      { rowIndex: 1, fullName: 'PEREZ GOMEZ, LUIS', educamosStudentId: 'u2', currentComment: 'Comentario previo en Educamos.' },
      { rowIndex: 2, fullName: 'MARTIN DIAZ, SARA', educamosStudentId: 'u3', currentComment: 'Texto igual.\r\nSegunda línea.' },
      { rowIndex: 3, fullName: 'LOPEZ VERA, CARLOS', educamosStudentId: 'u4', currentComment: 'No borrar automáticamente.' },
      { rowIndex: 4, fullName: 'GARCIA SOL, ELENA', educamosStudentId: 'u5', currentComment: '' },
    ];

    const commentsItem = {
      itemKey: '4esob::col-com',
      itemKind: 'COMMENTS',
      school: 'Ribarroja',
      classRosterNames: educamosRows.map((r) => r.fullName),
      grades: [],
      comments: [
        { studentId: 's1', fullName: 'Álvarez Ruiz, Ana', comment: 'Buen progreso general.' },
        { studentId: 's2', fullName: 'Pérez Gómez, Luis', comment: 'Nuevo comentario distinto.' },
        { studentId: 's3', fullName: 'Martín Díaz, Sara', comment: 'Texto igual.\nSegunda línea.  ' },
        { studentId: 's4', fullName: 'López Vera, Carlos', comment: '' },
        { studentId: 's5', fullName: 'García Sol, Elena', comment: 'X'.repeat(60) },
        { studentId: 's6', fullName: 'Inexistente, Alumno', comment: 'No debe asignarse nunca.' },
      ],
    };

    const plan = matcher.buildCommentsFillPlan(
      commentsItem,
      { soloLectura: false, maxCommentLength: 50 },
      educamosRows
    );

    expect(plan.counts).toEqual({
      total: 6,
      willSet: 1,
      willOverwrite: 1,
      willClear: 1,
      unchanged: 1,
      conflicts: 0,
      unmatched: 1,
      tooLong: 1,
      readOnly: 0,
    });

    expect(plan.actions[0]).toMatchObject({ status: 'WILL_SET', defaultChecked: true, selectable: true, educamosStudentId: 'u1' });
    expect(plan.actions[1]).toMatchObject({ status: 'WILL_OVERWRITE', defaultChecked: false, selectable: true });
    expect(plan.actions[2]).toMatchObject({ status: 'UNCHANGED', defaultChecked: false, selectable: true });
    expect(plan.actions[3]).toMatchObject({ status: 'WILL_CLEAR', defaultChecked: false, selectable: true });
    expect(plan.actions[4]).toMatchObject({ status: 'TOO_LONG', defaultChecked: false, selectable: false });
    expect(plan.actions[5]).toMatchObject({ status: 'UNMATCHED', defaultChecked: false, selectable: false });

    // Also verify 2-to-1 collision detection hard-blocks both colliding entries
    const collisionPlan = matcher.buildCommentsFillPlan(
      {
        itemKind: 'COMMENTS',
        comments: [
          { studentId: 'a1', fullName: 'Álvarez Ruiz, Ana', comment: 'Texto A' },
          { studentId: 'a2', fullName: 'ALVAREZ, RUIZ ANA', comment: 'Texto B' },
        ],
      },
      { soloLectura: false, maxCommentLength: null },
      educamosRows
    );
    expect(collisionPlan.counts.unmatched).toBe(2);
    expect(collisionPlan.actions[0]).toMatchObject({ status: 'AMBIGUOUS', selectable: false });
    expect(collisionPlan.actions[1]).toMatchObject({ status: 'AMBIGUOUS', selectable: false });

    // Verify DIFF_ONLY comments plan: clean update auto-checked, already-applied skipped, Educamos mismatch flagged as conflict & unchecked
    const diffPlan = matcher.buildCommentsFillPlan(
      {
        itemKind: 'COMMENTS',
        mode: 'DIFF_ONLY',
        comments: [
          // Educamos still has exact previousComment -> clean update (auto-checked, no conflict)
          {
            studentId: 's2',
            fullName: 'Pérez Gómez, Luis',
            previousComment: 'Comentario previo en Educamos.',
            comment: 'Comentario actualizado limpiamente.',
          },
          // Educamos has DIFFERENT text than previousComment -> CONFLICT (unchecked by default!)
          {
            studentId: 's4',
            fullName: 'López Vera, Carlos',
            previousComment: 'Otro comentario que creía tener el Cuaderno.',
            comment: 'Nuevo comentario de Carlos.',
          },
          // Educamos ALREADY has the exact new comment -> UNCHANGED (skipped!)
          {
            studentId: 's3',
            fullName: 'Martín Díaz, Sara',
            previousComment: 'Antiguo',
            comment: 'Texto igual.\nSegunda línea.',
          },
        ],
      },
      { soloLectura: false, maxCommentLength: null },
      educamosRows
    );

    expect(diffPlan.counts).toMatchObject({
      willOverwrite: 2,
      unchanged: 1,
      conflicts: 1,
    });
    expect(diffPlan.actions[0]).toMatchObject({
      status: 'WILL_OVERWRITE',
      conflictWithEducamos: false,
      defaultChecked: true,
    });
    expect(diffPlan.actions[1]).toMatchObject({
      status: 'WILL_OVERWRITE',
      conflictWithEducamos: true,
      defaultChecked: false,
    });
    expect(diffPlan.actions[2]).toMatchObject({
      status: 'UNCHANGED',
      conflictWithEducamos: false,
      defaultChecked: false,
    });
  });
});
