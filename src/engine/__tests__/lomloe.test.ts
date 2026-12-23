import { describe, expect, it } from 'vitest';
import { LOMLOE_ACTIVITY_CATALOG } from '../../data/lomloeActivityCatalog';
import {
  DEFAULT_LOMLOE_KEY_COMPETENCES,
  DEFAULT_LOMLOE_RELIGION_CURRICULA,
} from '../../data/lomloeReligion';
import { hydrateWorkspace } from '../../services/storage';
import {
  computeStudentLomloeStats,
  getCatalogLomloeCriteriaForColumn,
  getVerifiedLomloeCriteriaForColumn,
  inferReligionCurriculumId,
  resolveBookCurriculum,
  resolveColumnLomloeSummary,
} from '../lomloe';
import type { ClassBook, ColumnEntity, TabEntity } from '../../types/gradebook';

describe('LOMLOE Religión Católica curriculum engine', () => {
  it('infers official cycle curricula by law from class names (1º ESO through 1º BAC)', () => {
    expect(inferReligionCurriculumId('1 ESO A - R', 'Religión')).toBe('lomloe-rel-eso-1-2');
    expect(inferReligionCurriculumId('2º ESO B - M', 'Religión')).toBe('lomloe-rel-eso-1-2');
    expect(inferReligionCurriculumId('3.º ESO A', 'Religión')).toBe('lomloe-rel-eso-3-4');
    expect(inferReligionCurriculumId('4.º ESO C', 'Historia')).toBe('lomloe-rel-eso-3-4');
    expect(inferReligionCurriculumId('3 ESO A - M', 'Religión')).toBe('lomloe-rel-eso-3-4');
    expect(inferReligionCurriculumId('4º ESO B - R', 'Religión')).toBe('lomloe-rel-eso-3-4');
    expect(inferReligionCurriculumId('1 BAC - R', 'Religión')).toBe('lomloe-rel-bac-1');
    expect(inferReligionCurriculumId('1.º Bach. B', 'Filosofía')).toBe('lomloe-rel-bac-1');
    expect(inferReligionCurriculumId('1.º Bachillerato', 'Religión')).toBe('lomloe-rel-bac-1');
  });

  it('respects explicit override or NONE on ClassBook', () => {
    const auto = resolveBookCurriculum(
      { name: '3 ESO A - R', subject: 'Religión' },
      DEFAULT_LOMLOE_RELIGION_CURRICULA
    );
    expect(auto?.id).toBe('lomloe-rel-eso-3-4');

    const disabled = resolveBookCurriculum(
      { name: '3 ESO A - R', subject: 'Religión', lomloeCurriculumId: 'NONE' },
      DEFAULT_LOMLOE_RELIGION_CURRICULA
    );
    expect(disabled).toBeNull();

    const manual = resolveBookCurriculum(
      { name: 'Grupo Taller', subject: '', lomloeCurriculumId: 'lomloe-rel-bac-1' },
      DEFAULT_LOMLOE_RELIGION_CURRICULA
    );
    expect(manual?.id).toBe('lomloe-rel-bac-1');
  });

  it('derives sorted criteria, specific competence numbers, and key competence badges', () => {
    const currEso34 = DEFAULT_LOMLOE_RELIGION_CURRICULA.find(
      (c) => c.id === 'lomloe-rel-eso-3-4'
    )!;
    const col: Pick<ColumnEntity, 'lomloeCriteriaIds'> = {
      lomloeCriteriaIds: ['5.1', '1.1'],
    };

    const summary = resolveColumnLomloeSummary(
      col,
      currEso34,
      DEFAULT_LOMLOE_KEY_COMPETENCES
    );

    expect(summary.criteriaCodes).toEqual(['1.1', '5.1']);
    expect(summary.specificNumbers).toEqual([1, 5]);
    // CE 1 = CCL, CD, CPSAA, CE, CCEC; CE 5 = CCL, CPSAA, CC, CE, CCEC -> sorted by number: 1,4,5,6,7,8
    expect(summary.keyCompetences.map((k) => k.code)).toEqual([
      'CCL',
      'CD',
      'CPSAA',
      'CC',
      'CE',
      'CCEC',
    ]);
  });

  it('supports criterion-level custom key competence overrides and student stats normalization', () => {
    const baseCurr = DEFAULT_LOMLOE_RELIGION_CURRICULA[0];
    const customCurr = {
      ...baseCurr,
      criteria: baseCurr.criteria.map((cr) =>
        cr.id === '1.1' ? { ...cr, keyCompetenceIds: ['CCL', 'CC'] } : cr
      ),
    };

    const tab: TabEntity = {
      id: 'tab-1',
      title: '1ª Ev',
      color: '#fff',
      orderIndex: 0,
      folders: [],
      columns: [
        {
          id: 'c1',
          folderId: null,
          title: 'Preguntas fundamentales',
          color: '#fff',
          width: 100,
          orderIndex: 0,
          type: 'NUMERIC',
          minValue: 0,
          maxValue: 10,
          decimals: 2,
          passThreshold: 5,
          colorMode: 'NONE',
          lomloeCriteriaIds: ['1.1'],
        },
        {
          id: 'c2',
          folderId: null,
          title: 'Trabajo 0-100',
          color: '#fff',
          width: 100,
          orderIndex: 1,
          type: 'NUMERIC',
          minValue: 0,
          maxValue: 100,
          decimals: 2,
          passThreshold: 50,
          colorMode: 'NONE',
          lomloeCriteriaIds: ['1.1', '5.1'],
        },
      ],
    };

    const cells: ClassBook['cells'] = {
      'st1::c1': { grade: 8, comment: '' },
      'st1::c2': { grade: 90, comment: '' }, // normalized to 9.0
    };

    const stats = computeStudentLomloeStats(
      'st1',
      [tab],
      cells,
      customCurr,
      DEFAULT_LOMLOE_KEY_COMPETENCES
    );

    expect(stats.byCriterion['1.1'].avg).toBeCloseTo(8.5);
    expect(stats.byCriterion['1.1'].count).toBe(2);
    expect(stats.byCriterion['5.1'].avg).toBeCloseTo(9.0);
    expect(stats.byKeyCompetence['CC'].avg).toBeCloseTo(8.5);
  });

  it('resolves verified iDoceo criteria strictly for 1º ESO and 3º ESO 1ª Evaluación tasks', () => {
    expect(
      getVerifiedLomloeCriteriaForColumn('1º ESO B · Ribarroja', '1ª Evaluación', 'Talentos propios')
    ).toEqual(['1.1']);
    expect(
      getVerifiedLomloeCriteriaForColumn('1º ESO A · Manises', '1ª Evaluación', 'Examen')
    ).toEqual(['1.1', '1.2', '2.1', '2.2', '6.1', '6.2']);
    expect(
      getVerifiedLomloeCriteriaForColumn('3º ESO A · Ribarroja', '1ª Evaluación', 'Preguntas fundamentales')
    ).toEqual(['1.1', '5.1']);
    expect(
      getVerifiedLomloeCriteriaForColumn('3º ESO B · Manises', '1ª Evaluación', 'EX - Búsqueda de sentido')
    ).toEqual(['1.2', '5.1', '5.2', '6.2']);

    // Do NOT apply 1ª Ev criteria to 2ª/3ª Ev placeholders or unverified grades (2º ESO, 4º ESO, 1º BAC)
    expect(
      getVerifiedLomloeCriteriaForColumn('1º ESO A · Ribarroja', '2ª Evaluación', 'Examen')
    ).toBeUndefined();
    expect(
      getVerifiedLomloeCriteriaForColumn('2º ESO A · Ribarroja', '1ª Evaluación', 'Examen')
    ).toBeUndefined();
    expect(
      getVerifiedLomloeCriteriaForColumn('4º ESO A · Manises', '1ª Evaluación', 'Etiquetas')
    ).toBeUndefined();
  });

  it('contains all 194 catalog activities and resolves criteria across all courses without linking unlisted tasks', () => {
    expect(LOMLOE_ACTIVITY_CATALOG).toHaveLength(194);
    for (const item of LOMLOE_ACTIVITY_CATALOG) {
      expect(item.criteriaIds.length).toBeGreaterThan(0);
    }

    // Exact and normalized matches across 1º ESO – 1º BAC
    expect(
      getCatalogLomloeCriteriaForColumn('1º ESO A · Manises', 'Religión', 'Esquema de nuestros talentos')
    ).toEqual(['1.1']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '1º ESO B · Ribarroja',
        'Religión',
        'Citas Bíblicas de la Creación'
      )
    ).toEqual(['1.2', '6.1']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '1º ESO A',
        'Religión',
        'Tarea 1.5: Contextos de la Dignidad Humana'
      )
    ).toEqual(['1.2']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '2º ESO A · Ribarroja',
        'Religión',
        'Pirámide social y religiosa de Palestina (Siglo I)'
      )
    ).toEqual(['4.1', '6.1']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '3º ESO B · Manises',
        'Religión',
        'POR - Ficha 3: Creencias y Certezas (PPT 2 y Vídeo Curiosamente)'
      )
    ).toEqual(['6.2']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '4º ESO A · Manises',
        'Religión',
        'El Termómetro del Respeto (Relaciones sanas vs. Tóxicas)'
      )
    ).toEqual(['2.1', '1.2']);
    expect(
      getCatalogLomloeCriteriaForColumn(
        '1º BAC · Ribarroja',
        'Religión',
        "PROYECTO: Mesa Redonda 'Fronteras de la Tecnociencia e IA'"
      )
    ).toEqual(['6.1', '6.2', '3.2']);

    // Unlisted tasks and cross-course tasks must NOT match
    expect(
      getCatalogLomloeCriteriaForColumn('1º ESO A', 'Religión', 'Noticias de esperanza')
    ).toBeUndefined();
    expect(
      getCatalogLomloeCriteriaForColumn('3º ESO A', 'Religión', 'Gabinete existencial')
    ).toBeUndefined();
    expect(
      getCatalogLomloeCriteriaForColumn('1º ESO A', 'Religión', 'Asistencia')
    ).toBeUndefined();
    expect(
      getCatalogLomloeCriteriaForColumn(
        '1º ESO A',
        'Religión',
        'Pirámide social y religiosa de Palestina (Siglo I)'
      )
    ).toBeUndefined();
  });

  it('migrates v4 workspace columns matching the PDF catalog to v5 without adding or linking unlisted tasks', () => {
    const hydrated = hydrateWorkspace({
      version: 4,
      classes: [
        {
          id: 'book-2eso',
          name: '2º ESO A · Manises',
          subject: 'Religión',
          year: '26/27',
          color: '#3b82f6',
          passThreshold: 5,
          sortMode: 'LAST_ASC',
          students: [],
          cells: {},
          tabs: [
            {
              id: 'tab-1',
              title: '1ª Evaluación',
              color: '#3b82f6',
              orderIndex: 0,
              folders: [],
              columns: [
                {
                  id: 'col-match',
                  folderId: null,
                  title: 'Actualizando las Bienaventuranzas',
                  color: '#3b82f6',
                  width: 108,
                  orderIndex: 0,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
                {
                  id: 'col-unlisted',
                  folderId: null,
                  title: 'Tarea inventada fuera del PDF',
                  color: '#3b82f6',
                  width: 108,
                  orderIndex: 1,
                  type: 'NUMERIC',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
                {
                  id: 'col-text',
                  folderId: null,
                  title: 'POR - Actualizando las Bienaventuranzas',
                  color: '#3b82f6',
                  width: 380,
                  orderIndex: 2,
                  type: 'TEXT',
                  minValue: 0,
                  maxValue: 10,
                  decimals: 2,
                  passThreshold: 5,
                  colorMode: 'NONE',
                },
              ],
            },
          ],
        },
      ],
    });

    expect(hydrated).not.toBeNull();
    expect(hydrated?.version).toBe(10);
    const eval1Tab = hydrated!.classes[0].tabs.find((t) => t.fixedKey === 'EVAL_1')!;
    const cols = eval1Tab.columns;
    expect(cols).toHaveLength(3);
    expect(cols[0].lomloeCriteriaIds).toEqual(['1.2', '3.1']);
    expect(cols[1].lomloeCriteriaIds).toBeUndefined();
    expect(cols[2].lomloeCriteriaIds).toBeUndefined();
  });
});
