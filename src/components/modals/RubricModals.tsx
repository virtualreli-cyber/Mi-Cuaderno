import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileText,
  GripVertical,
  Plus,
  RotateCcw,
  Scale,
  Trash2,
  Users,
} from 'lucide-react';
import { getRubricLevelPastelColor } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import { useDeviceProfile } from '../../hooks/useDeviceProfile';
import { getEducamosSnappedGrade, isCellOutdatedForEducamos } from '../../engine/educamos';
import {
  applyCounterDelta,
  clampGradeForColumn,
  computeRubricPercentage,
  computeRubricScore,
  formatGrade,
  getEffectiveBookGroups,
  getStudentActiveGroup,
  makeId,
  normalizeRubricLevels,
} from '../../engine/gradeMath';
import {
  DEFAULT_RUBRIC_IMPORT_TEMPLATE,
  parseRubricFromText,
} from '../../engine/rubricParser';
import {
  cellKey,
  type ColumnEntity,
  type RubricCellEval,
  type RubricEntity,
  type RubricLevel,
  type StudentEntity,
} from '../../types/gradebook';
import { reorderArrayItem } from '../../utils/numericInput';
import { Modal } from '../common/Modal';
import { NumericInput } from '../common/NumericInput';
import { usePinchZoom, ZoomControls } from '../common/ZoomControls';

// ============================================================================
// Auto-growing textarea (always shows 100% of text vertically, zero internal scroll, never widens)
// ============================================================================
interface AutoGrowTextareaProps
  extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
}

const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  onChange,
  className = '',
  ...rest
}) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 32)}px`;
  };

  useLayoutEffect(() => {
    resize();
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => resize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full overflow-hidden resize-none whitespace-pre-wrap break-normal leading-snug ${className}`}
      {...rest}
    />
  );
};

/**
 * Recolors levels in place based on their current percentage ranking
 * (highest percentage = pastel green, lowest = pastel red) without reordering mid-keystroke.
 */
function recolorLevelsByRank(levels: RubricLevel[]): RubricLevel[] {
  const ranked = [...levels]
    .map((lvl, idx) => ({ id: lvl.id, pct: lvl.percentage, idx }))
    .sort((a, b) => b.pct - a.pct || a.idx - b.idx);
  const rankMap = new Map<string, number>();
  ranked.forEach((item, rank) => rankMap.set(item.id, rank));
  return levels.map((lvl) => ({
    ...lvl,
    color: getRubricLevelPastelColor(rankMap.get(lvl.id) ?? 0, levels.length),
  }));
}

// ============================================================================
// 1. iDoceo-style Rubric Grader Modal (opens on double-click of RUBRIC cell)
// ============================================================================
interface RubricGraderModalProps {
  open: boolean;
  onClose: () => void;
  column: ColumnEntity | null;
  students: StudentEntity[];
  initialStudentId: string | null;
  groupBatch?: { groupName: string; studentIds: string[] } | null;
  bookId?: string;
}

export const RubricGraderModal: React.FC<RubricGraderModalProps> = ({
  open,
  onClose,
  column,
  students,
  initialStudentId,
  groupBatch = null,
  bookId,
}) => {
  const device = useDeviceProfile();
  const {
    workspace,
    activeBook: ctxActiveBook,
    setCellData,
    setCellRubricEval,
    setRubricEvalForStudents,
    clearCell,
    clearMultipleCells,
    updateColumn,
    updateSettings,
    markCellEducamosUpdated,
  } = useGradebook();
  const activeBook =
    (bookId
      ? workspace.classes.find((c) => c.id === bookId) ??
        workspace.templates.find((t) => t.id === bookId)
      : ctxActiveBook) ?? ctxActiveBook;
  const [studentId, setStudentId] = useState<string | null>(initialStudentId);
  const [selections, setSelections] = useState<RubricCellEval['selections']>({});
  const [comment, setComment] = useState('');
  const [selectionModified, setSelectionModified] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualDraft, setManualDraft] = useState('');
  const manualSelectOnMouseUpRef = useRef(false);
  const [touchedCriteriaIds, setTouchedCriteriaIds] = useState<Set<string>>(() => new Set());
  const [mixedCriteriaIds, setMixedCriteriaIds] = useState<Set<string>>(() => new Set());
  const [selectedBatchGroupName, setSelectedBatchGroupName] = useState<string>('');
  const [modalNotice, setModalNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const isGroupMode = Boolean(groupBatch && groupBatch.studentIds.length > 0);

  const rubricGridRef = useRef<HTMLDivElement>(null);
  const rubricZoom = workspace.settings.rubricZoom ?? 1;
  usePinchZoom(
    rubricGridRef,
    rubricZoom,
    (z) => updateSettings({ rubricZoom: z }),
    { min: 0.6, max: 1.6, enabled: open }
  );

  const rawRubric = useMemo(
    () => workspace.rubrics.find((r) => r.id === column?.rubricId) ?? workspace.rubrics[0] ?? null,
    [workspace.rubrics, column?.rubricId]
  );

  // Always display rubric levels from HIGHEST achievement (left, pastel green) to LOWEST (right, pastel red)
  const rubric = useMemo(
    () =>
      rawRubric
        ? {
            ...rawRubric,
            levels: normalizeRubricLevels(rawRubric.levels),
          }
        : null,
    [rawRubric]
  );

  const classGroupOptions = useMemo(() => {
    if (!activeBook) return [] as Array<{ name: string; color: string; studentIds: string[] }>;
    const defs = getEffectiveBookGroups(activeBook);
    const byName = new Map<string, string[]>();
    for (const st of activeBook.students) {
      if (st.isHidden) continue;
      const g = getStudentActiveGroup(st, activeBook);
      if (!g) continue;
      const list = byName.get(g) ?? [];
      list.push(st.id);
      byName.set(g, list);
    }
    const ordered: Array<{ name: string; color: string; studentIds: string[] }> = [];
    for (const def of defs) {
      const ids = byName.get(def.name) ?? [];
      if (ids.length > 0) {
        ordered.push({ name: def.name, color: def.color, studentIds: ids });
      }
    }
    return ordered;
  }, [activeBook]);

  useEffect(() => {
    if (open) {
      setStudentId(initialStudentId);
      setModalNotice(null);
    }
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, [open, initialStudentId, groupBatch]);

  useEffect(() => {
    if (!open || !column || !activeBook || !rubric) return;

    if (isGroupMode && groupBatch) {
      const commonSelections: RubricCellEval['selections'] = {};
      const mixed = new Set<string>();
      for (const crit of rubric.criteria) {
        let firstVal: string | null | undefined;
        let allEqual = true;
        for (const sid of groupBatch.studentIds) {
          const lvlId =
            activeBook.cells[cellKey(sid, column.id)]?.rubricEval?.selections?.[crit.id]?.levelId ??
            null;
          if (firstVal === undefined) {
            firstVal = lvlId;
          } else if (firstVal !== lvlId) {
            allEqual = false;
            break;
          }
        }
        if (allEqual && firstVal) {
          commonSelections[crit.id] = { levelId: firstVal };
        } else if (!allEqual) {
          mixed.add(crit.id);
        }
      }
      setSelections(commonSelections);
      setMixedCriteriaIds(mixed);
      setTouchedCriteriaIds(new Set());
      setComment('');
      setSelectionModified(false);
      setShowManualInput(false);
      setManualDraft('');
      return;
    }

    if (!studentId) return;
    const cell = activeBook.cells[cellKey(studentId, column.id)];
    setSelections(cell?.rubricEval?.selections ? structuredClone(cell.rubricEval.selections) : {});
    setMixedCriteriaIds(new Set());
    setTouchedCriteriaIds(new Set());
    setComment(cell?.comment ?? '');
    setSelectionModified(false);
    setShowManualInput(false);
    setManualDraft('');

    const stObj = activeBook.students.find((s) => s.id === studentId);
    const activeGrp = stObj ? getStudentActiveGroup(stObj, activeBook) : undefined;
    if (activeGrp && classGroupOptions.some((g) => g.name === activeGrp)) {
      setSelectedBatchGroupName(activeGrp);
    } else if (classGroupOptions.length > 0) {
      setSelectedBatchGroupName(classGroupOptions[0].name);
    } else {
      setSelectedBatchGroupName('');
    }
  }, [open, studentId, column, activeBook, rubric, isGroupMode, groupBatch, classGroupOptions]);

  if (!column || !rubric || !activeBook || (!studentId && !isGroupMode)) return null;

  const showNotice = (msg: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setModalNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setModalNotice(null);
      noticeTimerRef.current = null;
    }, 2400);
  };

  const stIdx = studentId ? students.findIndex((s) => s.id === studentId) : -1;
  const student = stIdx >= 0 ? students[stIdx] : undefined;
  const currentCell =
    !isGroupMode && studentId ? activeBook.cells[cellKey(studentId, column.id)] : undefined;
  const hasActiveManualOverride = !isGroupMode && Boolean(currentCell?.manualOverride) && !selectionModified;
  const pendingAdj =
    !isGroupMode &&
    typeof currentCell?.pendingAdjustment === 'number' &&
    Number.isFinite(currentCell.pendingAdjustment) &&
    currentCell.pendingAdjustment !== 0
      ? currentCell.pendingAdjustment
      : 0;

  const computedScore = computeRubricScore(rubric, { rubricId: rubric.id, selections });
  const computedPct = computeRubricPercentage(rubric, { rubricId: rubric.id, selections });
  const adjustedComputedScore =
    computedScore !== null && pendingAdj !== 0
      ? applyCounterDelta(computedScore, pendingAdj, column)
      : computedScore;
  const displayScore = hasActiveManualOverride ? (currentCell?.grade ?? null) : adjustedComputedScore;
  const displayPct = hasActiveManualOverride
    ? currentCell?.grade !== null && currentCell?.grade !== undefined
      ? Number(((currentCell.grade / (rubric.maxScore - rubric.minScore || 10)) * 100).toFixed(1))
      : null
    : computedPct;

  const liveCol =
    activeBook.tabs.flatMap((t) => t.columns).find((c) => c.id === column.id) ?? column;
  const showAsPercent = Boolean(liveCol.rubricShowPercentage);

  const commitCurrent = (forceRubricCalc = false) => {
    if (isGroupMode && groupBatch) {
      if (touchedCriteriaIds.size === 0 && !comment.trim()) return;
      setRubricEvalForStudents(
        groupBatch.studentIds,
        column.id,
        rubric.id,
        selections,
        {
          comment,
          touchedCriteriaIds:
            mixedCriteriaIds.size > 0 ? Array.from(touchedCriteriaIds) : undefined,
          bookId,
        }
      );
      return;
    }
    if (!studentId) return;
    const preserveManual = hasActiveManualOverride && !forceRubricCalc;
    setCellRubricEval(
      studentId,
      column.id,
      { rubricId: rubric.id, selections },
      comment,
      preserveManual,
      bookId
    );
  };

  const applyManualGrade = () => {
    if (!studentId || isGroupMode) return;
    const cleaned = manualDraft.trim().replace(',', '.');
    const parsed = Number(cleaned);
    if (cleaned && Number.isFinite(parsed)) {
      const clamped = clampGradeForColumn(parsed, column);
      if (clamped !== null) {
        if (selectionModified) {
          setCellRubricEval(
            studentId,
            column.id,
            { rubricId: rubric.id, selections },
            comment,
            false,
            bookId
          );
        }
        setCellData(studentId, column.id, clamped, comment, { bookId });
        setSelectionModified(false);
      }
    }
    setShowManualInput(false);
  };

  const evaluatedCriteriaCount = rubric.criteria.filter(
    (c) => Boolean(selections[c.id]?.levelId)
  ).length;
  const hasUnevaluatedCriteria =
    evaluatedCriteriaCount > 0 && evaluatedCriteriaCount < rubric.criteria.length;

  const navigate = (delta: number) => {
    commitCurrent();
    const next = students[stIdx + delta];
    if (next) setStudentId(next.id);
  };

  const selectedGroupOption =
    classGroupOptions.find((g) => g.name === selectedBatchGroupName) ?? classGroupOptions[0] ?? null;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isGroupMode) {
          commitCurrent();
        }
        onClose();
      }}
      title={rubric.title}
      subtitle={
        isGroupMode && groupBatch
          ? groupBatch.groupName.endsWith('alumnos seleccionados')
            ? `Columna: ${column.title} · Selección múltiple (${groupBatch.groupName})`
            : `Columna: ${column.title} · Evaluación grupal (${groupBatch.groupName})`
          : `Columna: ${column.title}`
      }
      maxWidthClass="w-[min(980px,96vw)]"
      notice={modalNotice}
      headerActions={
        <div className="px-3 py-1 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 font-bold text-xs sm:text-sm tabular-nums whitespace-nowrap">
          Nota: {displayScore !== null ? formatGrade(displayScore, rubric.decimals) : '—'}
          {displayPct !== null && (
            <span className="ml-1.5 text-xs font-semibold text-blue-700 opacity-85">
              ({Number.isInteger(displayPct) ? displayPct : displayPct.toFixed(1)}%)
            </span>
          )}
          {hasUnevaluatedCriteria && !hasActiveManualOverride && (
            <span
              title="Los criterios sin marcar cuentan como 0 por defecto"
              className="ml-1.5 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-bold"
            >
              {evaluatedCriteriaCount}/{rubric.criteria.length} · sin marcar = 0
            </span>
          )}
          {pendingAdj !== 0 && !hasActiveManualOverride && (
            <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-bold">
              {pendingAdj > 0 ? '+' : ''}
              {String(pendingAdj).replace('.', ',')} pend.
            </span>
          )}
        </div>
      }
    >
      <div className="p-5 space-y-3 text-xs">
        {/* Group Mode Banner OR Student navigation header */}
        {isGroupMode && groupBatch ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-indigo-700 shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-bold text-indigo-950 truncate">
                  {groupBatch.groupName.endsWith('alumnos seleccionados')
                    ? `Selección múltiple: ${groupBatch.groupName}`
                    : `Grupo: ${groupBatch.groupName} (${groupBatch.studentIds.length} alumnos)`}
                </div>
                <div className="text-[11px] text-indigo-800">
                  {groupBatch.groupName.endsWith('alumnos seleccionados')
                    ? 'Los criterios que selecciones se aplicarán a todos los alumnos seleccionados a la vez.'
                    : 'Los criterios que selecciones se aplicarán a todos los alumnos de este grupo a la vez.'}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
            <button
              type="button"
              disabled={stIdx <= 0}
              onClick={() => navigate(-1)}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 font-semibold flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Anterior</span>
            </button>

            <div className="text-center min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {student ? `${student.firstName} ${student.lastName}` : 'Alumno'}
              </div>
              <div className="text-[11px] text-slate-500">
                {stIdx + 1} de {students.length}
              </div>
            </div>

            <button
              type="button"
              disabled={stIdx < 0 || stIdx >= students.length - 1}
              onClick={() => navigate(1)}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 font-semibold flex items-center gap-1"
            >
              <span>Siguiente</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Display mode, discreet manual grade toggle, apply-to-group & Zoom controls toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={showAsPercent}
              onClick={() => updateColumn(column.id, { rubricShowPercentage: !showAsPercent }, bookId)}
              title="Por defecto las rúbricas muestran la nota traducida de 0 a 10. Activa para mostrar % en la tabla (al copiar siempre se copia 0–10)."
              className={`px-2.5 py-1 rounded-xl border text-xs font-semibold transition-colors ${
                showAsPercent
                  ? 'bg-purple-600 border-purple-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {showAsPercent ? 'No convertir (%)' : 'Convertida (0–10)'}
            </button>

            {!isGroupMode && !column.isLocked && (
              <button
                type="button"
                onClick={() => {
                  setManualDraft(
                    displayScore !== null && displayScore !== undefined
                      ? String(displayScore).replace('.', ',')
                      : ''
                  );
                  setShowManualInput((v) => !v);
                }}
                aria-expanded={showManualInput}
                title="Cambiar manualmente la nota de esta rúbrica"
                className={`px-2 py-1 rounded-xl border text-[11px] font-semibold flex items-center gap-1 transition-colors ${
                  showManualInput
                    ? 'bg-amber-100 border-amber-300 text-amber-900'
                    : hasActiveManualOverride
                      ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                      : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Edit3 className="w-3 h-3" aria-hidden="true" />
                <span>Nota manual</span>
              </button>
            )}

            {hasActiveManualOverride && !column.isLocked && (
              <button
                type="button"
                onClick={() => {
                  commitCurrent(true);
                  setSelectionModified(false);
                }}
                title="Restituir el cálculo automático según los criterios de la rúbrica"
                className="px-2 py-1 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3 h-3 text-amber-700" aria-hidden="true" />
                <span>Restituir cálculo</span>
              </button>
            )}

            {!isGroupMode && studentId && isCellOutdatedForEducamos(liveCol, studentId, currentCell) && (
              <button
                type="button"
                onClick={() => {
                  if (selectionModified) commitCurrent();
                  markCellEducamosUpdated(studentId, column.id, bookId);
                }}
                title={`En Educamos: ${
                  getEducamosSnappedGrade(liveCol, studentId) !== null
                    ? formatGrade(getEducamosSnappedGrade(liveCol, studentId), liveCol.decimals)
                    : '—'
                }. Pulsa para marcar esta celda como actualizada.`}
                className="px-2 py-1 rounded-xl border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-900 text-[11px] font-semibold flex items-center gap-1 transition-colors"
              >
                <Check className="w-3 h-3 text-orange-600" aria-hidden="true" />
                <span>Actualizar Educamos</span>
              </button>
            )}
          </div>

          <ZoomControls
            compact
            zoom={rubricZoom}
            min={0.6}
            max={1.6}
            onChangeZoom={(z) => updateSettings({ rubricZoom: z })}
          />
        </div>

        {/* Apply current rubric directly to an entire student group (visible whenever class has groups) */}
        {!isGroupMode && !column.isLocked && classGroupOptions.length > 0 && selectedGroupOption && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-indigo-200/80 bg-indigo-50/60">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-950">
              <Users className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span>Aplicar esta rúbrica a todo un grupo:</span>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={selectedGroupOption.name}
                onChange={(e) => setSelectedBatchGroupName(e.target.value)}
                aria-label="Seleccionar grupo al que aplicar la rúbrica"
                className="border border-indigo-200 bg-white rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400/30"
              >
                {classGroupOptions.map((grp) => (
                  <option key={grp.name} value={grp.name}>
                    {grp.name} ({grp.studentIds.length} al.)
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  commitCurrent();
                  setRubricEvalForStudents(
                    selectedGroupOption.studentIds,
                    column.id,
                    rubric.id,
                    selections,
                    { comment, bookId }
                  );
                  showNotice(
                    `Rúbrica aplicada a "${selectedGroupOption.name}" (${selectedGroupOption.studentIds.length} alumnos)`
                  );
                }}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[11px] flex items-center gap-1"
              >
                <Users className="w-3 h-3" />
                <span>Aplicar al grupo</span>
              </button>
            </div>
          </div>
        )}

        {showManualInput && !column.isLocked && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-amber-200 bg-amber-50/75">
            <label htmlFor="rubric-manual-grade-input" className="font-semibold text-amber-950">
              Nota manual ({column.minValue}–{column.maxValue}):
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="rubric-manual-grade-input"
                type="text"
                inputMode="decimal"
                autoFocus={!device.isTouch}
                value={manualDraft}
                onFocus={(e) => {
                  manualSelectOnMouseUpRef.current = true;
                  e.currentTarget.select();
                }}
                onMouseUp={(e) => {
                  if (manualSelectOnMouseUpRef.current) {
                    e.preventDefault();
                    manualSelectOnMouseUpRef.current = false;
                  }
                }}
                onChange={(e) => setManualDraft(e.target.value)}
                onKeyDown={(e) => {
                  manualSelectOnMouseUpRef.current = false;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyManualGrade();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setShowManualInput(false);
                  }
                }}
                placeholder="Ej: 7,5"
                className="w-24 px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-sm font-bold tabular-nums text-right text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
              />
              <button
                type="button"
                onClick={applyManualGrade}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
              >
                Aplicar
              </button>
              <button
                type="button"
                onClick={() => setShowManualInput(false)}
                className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 font-medium"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}

        {/* Manual override notice banner if applicable */}
        {hasActiveManualOverride && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
            <span>
              Esta celda tiene una <strong>nota editada manualmente ({formatGrade(currentCell?.grade, rubric.decimals)})</strong>. Si seleccionas cualquier casilla de la rúbrica, se volverá a calcular automáticamente.
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectionModified(true);
                commitCurrent(true);
              }}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold flex items-center gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Usar cálculo de rúbrica</span>
            </button>
          </div>
        )}

        {/* Criteria x Levels Grid (fixed table layout + zero font-weight shift on selection!) */}
        <div ref={rubricGridRef} className="overflow-x-auto border border-slate-200 rounded-xl">
          <table
            style={{
              width: `${Math.round(Math.max(100, rubricZoom * 100))}%`,
              fontSize: `${Number((12 * rubricZoom).toFixed(2))}px`,
            }}
            className="table-fixed border-collapse"
          >
            <colgroup>
              <col className="w-[22%]" />
              {rubric.levels.map((lvl) => (
                <col key={`col-${lvl.id}`} style={{ width: `${78 / rubric.levels.length}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="bg-slate-100">
                <th className="p-2 text-left font-bold text-slate-700 border-b border-r border-slate-200 text-[0.95em]">
                  Criterio (Peso)
                </th>
                {rubric.levels.map((lvl) => (
                  <th
                    key={lvl.id}
                    style={{ backgroundColor: lvl.color }}
                    className="p-2 text-center font-bold text-slate-900 border-b border-r border-slate-200 last:border-r-0 text-[0.95em]"
                  >
                    <div>{lvl.title}</div>
                    <div className="text-[0.85em] font-semibold text-slate-700 opacity-85">
                      {lvl.percentage}%
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rubric.criteria.map((crit) => {
                const chosenLvl = selections[crit.id]?.levelId;
                const isMixedUntouched =
                  isGroupMode && mixedCriteriaIds.has(crit.id) && !touchedCriteriaIds.has(crit.id);
                return (
                  <tr key={crit.id} className="border-b border-slate-200 last:border-b-0">
                    <td className="p-2 border-r border-slate-200 bg-slate-50/70 align-top">
                      <div className="font-bold text-slate-900 leading-snug text-[0.95em]">
                        {crit.title}
                      </div>
                      <div className="text-[0.88em] text-slate-500 mt-1">Peso: {crit.weight}%</div>
                      {isMixedUntouched && (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[0.76em] font-semibold">
                          Mixto en grupo
                        </span>
                      )}
                    </td>
                    {rubric.levels.map((lvl) => {
                      const isPicked = chosenLvl === lvl.id;
                      const desc = rubric.descriptors[`${crit.id}::${lvl.id}`] ?? '';
                      return (
                        <td
                          key={lvl.id}
                          onClick={() => {
                            setSelectionModified(true);
                            setTouchedCriteriaIds((prev) => {
                              if (prev.has(crit.id)) return prev;
                              const next = new Set(prev);
                              next.add(crit.id);
                              return next;
                            });
                            setSelections((prev) => {
                              if (prev[crit.id]?.levelId === lvl.id) {
                                const next = { ...prev };
                                delete next[crit.id];
                                return next;
                              }
                              return {
                                ...prev,
                                [crit.id]: { levelId: lvl.id },
                              };
                            });
                          }}
                          style={{
                            backgroundColor: isPicked ? lvl.color : '#FFFFFF',
                          }}
                          className={`p-2 border-r border-slate-200 last:border-r-0 align-top cursor-pointer relative transition-colors ${
                            isPicked
                              ? 'ring-2 ring-inset ring-slate-800/75 text-slate-950'
                              : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          {/* Reserved right padding + absolute checkmark + invariant font-normal => 0 px layout shift */}
                          <div className="pr-4 text-[0.9em] font-normal leading-snug whitespace-pre-wrap">
                            {desc || `${lvl.title} (${lvl.percentage}%)`}
                          </div>
                          <Check
                            aria-hidden={!isPicked}
                            className={`w-3.5 h-3.5 text-slate-900 absolute top-2 right-2 pointer-events-none transition-opacity ${
                              isPicked ? 'opacity-100' : 'opacity-0'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div>
          <label className="block font-semibold text-slate-700 mb-1">
            {isGroupMode
              ? 'Comentario grupal opcional (si se deja vacío conserva el comentario previo de cada alumno)'
              : 'Comentario adicional en la celda (no afecta a la nota)'}
          </label>
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Observación breve sobre esta rúbrica..."
            className="w-full border border-slate-300 rounded-xl px-3 py-2 bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={() => {
              if (isGroupMode && groupBatch) {
                clearMultipleCells(
                  groupBatch.studentIds.map((sid) => ({ studentId: sid, columnId: column.id }))
                );
                onClose();
                return;
              }
              if (studentId) {
                clearCell(studentId, column.id, bookId);
              }
              onClose();
            }}
            className="px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 font-semibold flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isGroupMode ? 'Borrar evaluaciones del grupo' : 'Borrar evaluación'}</span>
          </button>

          <div className="flex items-center gap-2">
            {isGroupMode && (
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold"
              >
                Cancelar
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                commitCurrent();
                onClose();
              }}
              className={`px-4 py-2 rounded-xl text-white font-semibold flex items-center gap-1.5 ${
                isGroupMode ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {isGroupMode ? <Users className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
              <span>
                {isGroupMode && groupBatch
                  ? `Aplicar a "${groupBatch.groupName}" (${groupBatch.studentIds.length})`
                  : 'Guardar y cerrar'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

// ============================================================================
// 2. Rubric Builder / Library Modal
// ============================================================================
interface RubricBuilderModalProps {
  open: boolean;
  onClose: () => void;
}

export const RubricBuilderModal: React.FC<RubricBuilderModalProps> = ({ open, onClose }) => {
  const { workspace, saveRubric, deleteRubric, updateSettings } = useGradebook();
  const [editing, setEditing] = useState<RubricEntity | null>(null);
  const [showTextImport, setShowTextImport] = useState(false);
  const [confirmDeleteRubric, setConfirmDeleteRubric] = useState<RubricEntity | null>(null);
  const [draggingCritIdx, setDraggingCritIdx] = useState<number | null>(null);
  const [dropTargetCritIdx, setDropTargetCritIdx] = useState<number | null>(null);
  const builderGridRef = useRef<HTMLDivElement>(null);
  const criteriaTbodyRef = useRef<HTMLTableSectionElement>(null);
  const rubricZoom = workspace.settings.rubricZoom ?? 1;
  usePinchZoom(
    builderGridRef,
    rubricZoom,
    (z) => updateSettings({ rubricZoom: z }),
    { min: 0.6, max: 1.6, enabled: open && Boolean(editing) }
  );

  useEffect(() => {
    if (!open) {
      setConfirmDeleteRubric(null);
      setDraggingCritIdx(null);
      setDropTargetCritIdx(null);
    }
  }, [open]);

  const countRubricLinkedColumns = (rubricId: string): number => {
    let count = 0;
    const allBooks = [...workspace.classes, ...(workspace.templates ?? [])];
    for (const book of allBooks) {
      for (const tab of book.tabs) {
        for (const col of tab.columns) {
          if (col.type === 'RUBRIC' && col.rubricId === rubricId) {
            count += 1;
          }
        }
      }
    }
    return count;
  };

  const startCriterionDrag = (e: React.PointerEvent, fromIdx: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!editing || editing.criteria.length <= 1) return;
    e.preventDefault();
    e.stopPropagation();

    let currentTarget = fromIdx;
    setDraggingCritIdx(fromIdx);
    setDropTargetCritIdx(fromIdx);

    const resolveTargetIndex = (clientY: number): number => {
      const tbody = criteriaTbodyRef.current;
      if (!tbody) return currentTarget;
      const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>('tr[data-rubric-crit-idx]'));
      if (rows.length === 0) return currentTarget;
      for (let i = 0; i < rows.length; i += 1) {
        const rect = rows[i].getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (clientY < midY) {
          return i;
        }
      }
      return rows.length - 1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      const nextTarget = resolveTargetIndex(ev.clientY);
      if (nextTarget !== currentTarget) {
        currentTarget = nextTarget;
        setDropTargetCritIdx(nextTarget);
      }
    };

    const finishDrag = (commit: boolean) => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      if (commit && currentTarget !== fromIdx) {
        setEditing((prev) =>
          prev
            ? { ...prev, criteria: reorderArrayItem(prev.criteria, fromIdx, currentTarget) }
            : null
        );
      }
      setDraggingCritIdx(null);
      setDropTargetCritIdx(null);
    };

    const onPointerUp = () => finishDrag(true);
    const onPointerCancel = () => finishDrag(false);

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  };

  const startNewRubric = () => {
    const l1 = makeId('lvl');
    const l2 = makeId('lvl');
    const l3 = makeId('lvl');
    const l4 = makeId('lvl');
    const c1 = makeId('crit');
    const c2 = makeId('crit');

    const levels = normalizeRubricLevels([
      { id: l4, title: 'Excelente', percentage: 100, color: '' },
      { id: l3, title: 'Avanzado', percentage: 80, color: '' },
      { id: l2, title: 'Básico', percentage: 55, color: '' },
      { id: l1, title: 'Inicial', percentage: 25, color: '' },
    ]);

    setEditing({
      id: '',
      title: 'Nueva Rúbrica',
      description: '',
      minScore: 0,
      maxScore: 10,
      decimals: 2,
      levels,
      criteria: [
        { id: c1, title: 'Criterio 1', weight: 50 },
        { id: c2, title: 'Criterio 2', weight: 50 },
      ],
      descriptors: {},
    });
  };

  const openForEditing = (r: RubricEntity) => {
    const cloned = structuredClone(r);
    cloned.levels = normalizeRubricLevels(cloned.levels);
    setEditing(cloned);
  };

  const equalizeCriteriaWeights = () => {
    if (!editing || editing.criteria.length === 0) return;
    const base = Math.floor((100 / editing.criteria.length) * 100) / 100;
    const next = editing.criteria.map((c, idx) => ({
      ...c,
      weight:
        idx === editing.criteria.length - 1
          ? Number((100 - base * (editing.criteria.length - 1)).toFixed(2))
          : base,
    }));
    setEditing({ ...editing, criteria: next });
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        setEditing(null);
        onClose();
      }}
      title={editing ? `Editar rúbrica: ${editing.title}` : 'Biblioteca de Rúbricas'}
      subtitle="Niveles ordenados de mayor logro (izquierda, verde) a menor logro (derecha, rojo) · Escala en % convertida a 0–10"
      maxWidthClass="w-[min(1040px,96vw)]"
      headerActions={
        editing ? (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={() => {
                saveRubric({
                  ...editing,
                  levels: normalizeRubricLevels(editing.levels),
                });
                setEditing(null);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 flex items-center gap-1"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Guardar rúbrica</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowTextImport(true)}
              className="px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-800 text-xs font-semibold hover:bg-indigo-100 flex items-center gap-1"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Importar con texto</span>
            </button>
            <button
              type="button"
              onClick={startNewRubric}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva rúbrica</span>
            </button>
          </div>
        )
      }
    >
      {!editing ? (
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {workspace.rubrics.map((r) => (
            <div
              key={r.id}
              className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">{r.title}</h3>
                {r.description && <p className="text-slate-500 mt-0.5">{r.description}</p>}
                <div className="text-[11px] text-slate-600 mt-1.5">
                  {r.criteria.length} criterios · {r.levels.length} niveles · Funciona en % (traducida {r.minScore}–{r.maxScore})
                </div>
                <div className="flex items-center gap-1 mt-2">
                  {normalizeRubricLevels(r.levels).map((lvl) => (
                    <span
                      key={lvl.id}
                      style={{ backgroundColor: lvl.color }}
                      className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-slate-800 border border-black/5"
                    >
                      {lvl.percentage}%
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => openForEditing(r)}
                  className="p-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-blue-700"
                  title="Editar"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                {workspace.rubrics.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteRubric(r)}
                    className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600"
                    title="Eliminar rúbrica"
                    aria-label={`Eliminar rúbrica ${r.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Título</label>
              <input
                type="text"
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 text-sm bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nota Mín.</label>
              <NumericInput
                value={editing.minScore}
                onChange={(val) => setEditing({ ...editing, minScore: val })}
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 bg-white tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Nota Máx.</label>
              <NumericInput
                value={editing.maxScore}
                onChange={(val) => setEditing({ ...editing, maxScore: val })}
                className="w-full border border-slate-300 rounded-xl px-3 py-1.5 bg-white tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setEditing({
                    ...editing,
                    criteria: [
                      ...editing.criteria,
                      {
                        id: makeId('crit'),
                        title: `Criterio ${editing.criteria.length + 1}`,
                        weight: 20,
                      },
                    ],
                  })
                }
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold"
              >
                + Criterio
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextLevels = normalizeRubricLevels([
                    ...editing.levels,
                    {
                      id: makeId('lvl'),
                      title: `Nivel ${editing.levels.length + 1}`,
                      percentage: 50,
                      color: '',
                    },
                  ]);
                  setEditing({ ...editing, levels: nextLevels });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold"
              >
                + Nivel
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={equalizeCriteriaWeights}
                className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold flex items-center gap-1"
              >
                <Scale className="w-3.5 h-3.5" />
                <span>Repartir pesos al 100%</span>
              </button>
              <ZoomControls
                compact
                zoom={rubricZoom}
                min={0.6}
                max={1.6}
                onChangeZoom={(z) => updateSettings({ rubricZoom: z })}
              />
            </div>
          </div>

          <div ref={builderGridRef} className="border border-slate-200 rounded-xl overflow-x-auto">
            <table
              style={{
                width: `${Math.round(Math.max(100, rubricZoom * 100))}%`,
                fontSize: `${Number((12 * rubricZoom).toFixed(2))}px`,
              }}
              className="table-fixed border-collapse"
            >
              <colgroup>
                <col className="w-[22%]" />
                {editing.levels.map((lvl) => (
                  <col key={`edit-col-${lvl.id}`} style={{ width: `${78 / editing.levels.length}%` }} />
                ))}
              </colgroup>
              <thead>
                <tr className="bg-slate-100">
                  <th className="p-2 border-b border-r border-slate-200 text-left">
                    Criterio y peso (%)
                  </th>
                  {editing.levels.map((lvl, lIdx) => (
                    <th
                      key={lvl.id}
                      style={{ backgroundColor: lvl.color }}
                      className="p-2 border-b border-r border-slate-200 last:border-r-0 align-top"
                    >
                      <input
                        type="text"
                        value={lvl.title}
                        onChange={(e) => {
                          const levels = [...editing.levels];
                          levels[lIdx] = { ...lvl, title: e.target.value };
                          setEditing({ ...editing, levels });
                        }}
                        className="w-full text-center font-bold bg-white/85 rounded px-1.5 py-0.5 mb-1 border border-black/10"
                      />
                      <div className="flex items-center justify-center gap-1">
                        <NumericInput
                          min={0}
                          max={100}
                          value={lvl.percentage}
                          aria-label={`Porcentaje del nivel ${lvl.title}`}
                          onChange={(val) => {
                            const levels = [...editing.levels];
                            levels[lIdx] = { ...lvl, percentage: val };
                            setEditing({ ...editing, levels: recolorLevelsByRank(levels) });
                          }}
                          onBlur={() =>
                            setEditing((prev) =>
                              prev
                                ? { ...prev, levels: normalizeRubricLevels(prev.levels) }
                                : null
                            )
                          }
                          className="w-14 text-center bg-white/85 rounded px-1 py-0.5 border border-black/10 tabular-nums"
                        />
                        <span>%</span>
                        {editing.levels.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                levels: normalizeRubricLevels(
                                  editing.levels.filter((x) => x.id !== lvl.id)
                                ),
                              })
                            }
                            title="Eliminar nivel"
                            className="p-0.5 rounded hover:bg-black/10 text-rose-700"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody ref={criteriaTbodyRef}>
                {editing.criteria.map((crit, cIdx) => {
                  const isDraggingRow = draggingCritIdx === cIdx;
                  const isDropTarget =
                    draggingCritIdx !== null &&
                    dropTargetCritIdx === cIdx &&
                    dropTargetCritIdx !== draggingCritIdx;
                  const dropEdgeClass = isDropTarget
                    ? dropTargetCritIdx < draggingCritIdx
                      ? 'shadow-[inset_0_3px_0_0_#2563eb]'
                      : 'shadow-[inset_0_-3px_0_0_#2563eb]'
                    : '';

                  return (
                  <tr
                    key={crit.id}
                    data-rubric-crit-idx={cIdx}
                    className={`border-b border-slate-200 last:border-b-0 transition-opacity ${
                      isDraggingRow ? 'opacity-50 bg-blue-50/60' : ''
                    } ${dropEdgeClass}`}
                  >
                    <td className="p-2 border-r border-slate-200 bg-slate-50/70 align-top space-y-1.5">
                      <div className="flex items-start gap-1">
                        {editing.criteria.length > 1 && (
                          <button
                            type="button"
                            onPointerDown={(e) => startCriterionDrag(e, cIdx)}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowUp' && cIdx > 0) {
                                e.preventDefault();
                                setEditing((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        criteria: reorderArrayItem(prev.criteria, cIdx, cIdx - 1),
                                      }
                                    : null
                                );
                              } else if (e.key === 'ArrowDown' && cIdx < editing.criteria.length - 1) {
                                e.preventDefault();
                                setEditing((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        criteria: reorderArrayItem(prev.criteria, cIdx, cIdx + 1),
                                      }
                                    : null
                                );
                              }
                            }}
                            style={{ touchAction: 'none' }}
                            title="Arrastra para reordenar este criterio (o usa flechas ↑/↓)"
                            aria-label={`Reordenar criterio ${crit.title || cIdx + 1}`}
                            className="mt-1 p-1 -ml-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 cursor-grab active:cursor-grabbing shrink-0 select-none"
                          >
                            <GripVertical className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                        <AutoGrowTextarea
                          value={crit.title}
                          onChange={(val) => {
                            const criteria = [...editing.criteria];
                            criteria[cIdx] = { ...crit, title: val };
                            setEditing({ ...editing, criteria });
                          }}
                          placeholder="Nombre del criterio..."
                          className="flex-1 min-w-0 font-bold text-[1em] bg-white border border-slate-300 rounded px-2 py-1 focus:outline-none focus:border-blue-400"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-500">Peso:</span>
                          <NumericInput
                            min={0}
                            value={crit.weight}
                            aria-label={`Peso porcentual de ${crit.title || `criterio ${cIdx + 1}`}`}
                            onChange={(val) => {
                              const criteria = [...editing.criteria];
                              criteria[cIdx] = { ...crit, weight: val };
                              setEditing({ ...editing, criteria });
                            }}
                            className="w-14 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-right tabular-nums"
                          />
                          <span>%</span>
                        </div>
                        {editing.criteria.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                criteria: editing.criteria.filter((x) => x.id !== crit.id),
                              })
                            }
                            title="Eliminar criterio"
                            className="text-rose-600 p-1 hover:bg-rose-50 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                    {editing.levels.map((lvl) => {
                      const dKey = `${crit.id}::${lvl.id}`;
                      return (
                        <td
                          key={lvl.id}
                          className="p-1.5 border-r border-slate-200 last:border-r-0 align-top"
                        >
                          <AutoGrowTextarea
                            value={editing.descriptors[dKey] ?? ''}
                            placeholder="Descriptor del nivel..."
                            onChange={(val) =>
                              setEditing({
                                ...editing,
                                descriptors: { ...editing.descriptors, [dKey]: val },
                              })
                            }
                            className="text-[0.92em] bg-white border border-slate-200 rounded p-1.5 focus:outline-none focus:border-blue-400"
                          />
                        </td>
                      );
                    })}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <RubricTextImportModal
        open={showTextImport}
        onClose={() => setShowTextImport(false)}
        onImportAndEdit={(imported) => {
          setShowTextImport(false);
          setEditing({ ...imported, id: '' });
        }}
        onImportAndSave={(imported) => {
          saveRubric({ ...imported, id: '' });
          setShowTextImport(false);
        }}
      />

      <Modal
        open={Boolean(confirmDeleteRubric)}
        isNested
        onClose={() => setConfirmDeleteRubric(null)}
        title="Confirmar eliminación de rúbrica"
        maxWidthClass="w-[min(460px,92vw)]"
      >
        {confirmDeleteRubric && (() => {
          const linkedCols = countRubricLinkedColumns(confirmDeleteRubric.id);
          return (
            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-rose-100 text-rose-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <p className="text-sm font-bold text-slate-900 break-words">
                    ¿Seguro que quieres eliminar la rúbrica «{confirmDeleteRubric.title}»?
                  </p>
                  <p className="text-slate-600 leading-relaxed">
                    Contiene {confirmDeleteRubric.criteria.length}{' '}
                    {confirmDeleteRubric.criteria.length === 1 ? 'criterio' : 'criterios'} y{' '}
                    {confirmDeleteRubric.levels.length}{' '}
                    {confirmDeleteRubric.levels.length === 1 ? 'nivel' : 'niveles'}. Esta acción no se puede deshacer.
                  </p>
                  {linkedCols > 0 && (
                    <p className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                      Atención: esta rúbrica está vinculada actualmente a {linkedCols}{' '}
                      {linkedCols === 1 ? 'columna' : 'columnas'} de tus clases o plantillas.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmDeleteRubric(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deleteRubric(confirmDeleteRubric.id);
                    setConfirmDeleteRubric(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Eliminar rúbrica</span>
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>
    </Modal>
  );
};

// ============================================================================
// 3. Text-to-Rubric Importer Modal (pre-filled with clear editable example)
// ============================================================================
interface RubricTextImportModalProps {
  open: boolean;
  onClose: () => void;
  onImportAndEdit: (rubric: RubricEntity) => void;
  onImportAndSave: (rubric: RubricEntity) => void;
}

const RubricTextImportModal: React.FC<RubricTextImportModalProps> = ({
  open,
  onClose,
  onImportAndEdit,
  onImportAndSave,
}) => {
  const [rawText, setRawText] = useState(DEFAULT_RUBRIC_IMPORT_TEMPLATE);

  useEffect(() => {
    if (open && !rawText.trim()) {
      setRawText(DEFAULT_RUBRIC_IMPORT_TEMPLATE);
    }
  }, [open, rawText]);

  const parsed = useMemo(() => parseRubricFromText(rawText), [rawText]);
  const weightSum = useMemo(
    () => parsed.rubric?.criteria.reduce((s, c) => s + c.weight, 0) ?? 0,
    [parsed.rubric]
  );

  return (
    <Modal
      open={open}
      isNested
      onClose={onClose}
      title="Importar rúbrica desde texto"
      subtitle="Edita el modelo de ejemplo o pega tu rúbrica (separada por |, tabulaciones de Excel/Word o lista)"
      maxWidthClass="w-[min(980px,96vw)]"
    >
      <div className="p-5 space-y-4 text-xs">
        <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/50 text-slate-700 leading-relaxed flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>¿Cómo escribirla?</strong> Sigue el formato del modelo: cabecera opcional con{' '}
            <code className="px-1 py-0.5 rounded bg-white border border-indigo-100">Título:</code>,{' '}
            luego fila de niveles con su porcentaje entre paréntesis{' '}
            <code className="px-1 py-0.5 rounded bg-white border border-indigo-100">
              Excelente (100%) | Notable (75%) ...
            </code>{' '}
            y una fila por criterio{' '}
            <code className="px-1 py-0.5 rounded bg-white border border-indigo-100">
              Criterio (40%) | desc...
            </code>
            . También puedes pegar directamente tablas de Word, Excel o ChatGPT.
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRawText(DEFAULT_RUBRIC_IMPORT_TEMPLATE)}
              className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-100 text-indigo-800 font-semibold"
            >
              Cargar modelo de ejemplo
            </button>
            <button
              type="button"
              onClick={() => setRawText('')}
              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 font-semibold"
            >
              Vaciar
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="rubric-text-import-area"
            className="block font-bold text-slate-800 mb-1"
          >
            Texto de la rúbrica (incluye el modelo de ejemplo listo para adaptar)
          </label>
          <textarea
            id="rubric-text-import-area"
            rows={10}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={DEFAULT_RUBRIC_IMPORT_TEMPLATE}
            className="w-full font-mono text-[11.5px] leading-relaxed border border-slate-300 rounded-xl p-3 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
          />
        </div>

        {/* Live Detection Preview */}
        {parsed.errors.length > 0 ? (
          <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 space-y-1">
            <div className="font-bold">No se ha podido detectar la rúbrica:</div>
            {parsed.errors.map((err, i) => (
              <div key={i}>• {err}</div>
            ))}
          </div>
        ) : parsed.rubric ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-800">
                Vista previa detectada: <span className="text-indigo-700">{parsed.rubric.title}</span>{' '}
                <span className="text-slate-500 font-normal">
                  ({parsed.rubric.criteria.length} criterios · {parsed.rubric.levels.length} niveles ·
                  escala {parsed.rubric.minScore}–{parsed.rubric.maxScore} · suma de pesos{' '}
                  {Math.round(weightSum * 100) / 100}%)
                </span>
              </div>
              {parsed.warnings.length > 0 && (
                <div className="text-[11px] text-amber-700 font-medium">
                  {parsed.warnings.join(' · ')}
                </div>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-60 overflow-y-auto">
              <table className="w-full table-fixed border-collapse text-[11px]">
                <colgroup>
                  <col className="w-[22%]" />
                  {parsed.rubric.levels.map((lvl) => (
                    <col
                      key={`prev-col-${lvl.id}`}
                      style={{ width: `${78 / parsed.rubric!.levels.length}%` }}
                    />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th className="p-2 border-b border-r border-slate-200 bg-slate-100 text-left font-bold">
                      Criterio (%)
                    </th>
                    {parsed.rubric.levels.map((lvl) => (
                      <th
                        key={lvl.id}
                        style={{ backgroundColor: lvl.color }}
                        className="p-2 border-b border-r border-slate-200 last:border-r-0 text-center font-bold text-slate-900"
                      >
                        <div>{lvl.title}</div>
                        <div className="text-[10px] opacity-80">{lvl.percentage}%</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsed.rubric.criteria.map((crit) => (
                    <tr key={crit.id} className="border-b border-slate-200 last:border-b-0">
                      <td className="p-2 border-r border-slate-200 bg-slate-50 font-semibold text-slate-900 align-top">
                        <div>{crit.title}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{crit.weight}%</div>
                      </td>
                      {parsed.rubric!.levels.map((lvl) => (
                        <td
                          key={lvl.id}
                          className="p-2 border-r border-slate-200 last:border-r-0 align-top text-slate-700 whitespace-pre-wrap break-normal"
                        >
                          {parsed.rubric!.descriptors[`${crit.id}::${lvl.id}`] || (
                            <span className="text-slate-300 italic">—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 font-medium hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!parsed.rubric}
            onClick={() => parsed.rubric && onImportAndEdit(parsed.rubric)}
            className="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-800 font-semibold hover:bg-indigo-100 disabled:opacity-40"
          >
            Importar y editar
          </button>
          <button
            type="button"
            disabled={!parsed.rubric}
            onClick={() => parsed.rubric && onImportAndSave(parsed.rubric)}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Importar y guardar</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
