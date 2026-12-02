import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Filter,
  Search,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { blendWithWhite } from '../../constants/colors';
import {
  COLUMN_FILTER_BASE_CRITERIA,
  COLUMN_FILTER_EXTRA_CRITERIA,
  FOLDER_FILTER_CRITERIA,
  getCriterionLabel,
  getCriterionShortLabel,
  type ColumnFilterCriterion,
  type FolderFilterCriterion,
  type StudentFilterState,
} from '../../engine/studentFilters';
import type {
  ClassBook,
  ColumnEntity,
  FolderEntity,
  StudentEntity,
  TabEntity,
  ViewSettings,
} from '../../types/gradebook';

type NameFormat = ViewSettings['nameFormat'];

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export type ColumnFilterPopoverState =
  | {
      kind: 'COL';
      colId: string;
      rect: AnchorRect;
    }
  | {
      kind: 'FOLDER';
      folderId: string;
      rect: AnchorRect;
    };

function formatStudentShortName(student: StudentEntity, nameFormat: NameFormat): string {
  return nameFormat === 'FIRST_LAST'
    ? `${student.firstName} ${student.lastName}`.trim()
    : `${student.lastName}, ${student.firstName}`.trim();
}

/* ============================================================================
 * 1. ActiveStudentFilterBar — Sticky bar shown above the grid when filtered
 * ========================================================================== */
interface ActiveStudentFilterBarProps {
  book: ClassBook;
  tab: TabEntity;
  filter: StudentFilterState;
  nameFormat: NameFormat;
  visibleCount: number;
  totalCount: number;
  onRemoveStudent: (studentId: string) => void;
  onRemoveRule: (ruleId: string) => void;
  onClearAll: () => void;
  onOpenStudentPicker: (rect: AnchorRect) => void;
  onOpenColumnFilter?: (state: ColumnFilterPopoverState) => void;
}

export const ActiveStudentFilterBar: React.FC<ActiveStudentFilterBarProps> = ({
  book,
  tab,
  filter,
  nameFormat,
  visibleCount,
  totalCount,
  onRemoveStudent,
  onRemoveRule,
  onClearAll,
  onOpenStudentPicker,
  onOpenColumnFilter,
}) => {
  const studentById = useMemo(
    () => new Map(book.students.map((s) => [s.id, s])),
    [book.students]
  );
  const colById = useMemo(
    () => new Map(tab.columns.map((c) => [c.id, c])),
    [tab.columns]
  );
  const folderById = useMemo(
    () => new Map(tab.folders.map((f) => [f.id, f])),
    [tab.folders]
  );

  return (
    <div
      data-student-filter-bar="true"
      role="region"
      aria-label="Filtros activos de alumnos"
      className="shrink-0 z-20 px-3 py-1.5 bg-blue-50/95 border-b border-blue-200/90 flex items-center justify-between gap-2 flex-wrap text-xs"
    >
      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold shrink-0 shadow-2xs">
          <Filter className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            {visibleCount} de {totalCount} {totalCount === 1 ? 'alumno' : 'alumnos'}
          </span>
        </span>

        {/* Pinned student chips */}
        {filter.studentIds.map((sid) => {
          const st = studentById.get(sid);
          if (!st) return null;
          const label = formatStudentShortName(st, nameFormat);
          return (
            <span
              key={`st-chip-${sid}`}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-white border border-blue-300 text-blue-950 font-semibold shadow-2xs max-w-[220px]"
            >
              <User className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
              <button
                type="button"
                onClick={() => onRemoveStudent(sid)}
                aria-label={`Quitar filtro de ${label}`}
                title={`Quitar a ${label} del filtro`}
                className="p-0.5 rounded-full hover:bg-blue-100 text-blue-700 hover:text-blue-950 transition-colors shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </span>
          );
        })}

        {/* Column / Folder criterion rule chips */}
        {filter.rules.map((rule) => {
          const isCol = rule.targetKind === 'COL';
          const target = isCol
            ? colById.get(rule.columnId)
            : folderById.get(rule.folderId);
          if (!target) return null;
          const criterionText = getCriterionShortLabel(rule.criterion);
          return (
            <span
              key={rule.id}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-white border border-indigo-300 text-slate-900 font-semibold shadow-2xs max-w-[280px]"
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full border border-black/15 shrink-0"
                style={{ backgroundColor: target.color || '#E2E8F0' }}
              />
              <button
                type="button"
                onClick={(e) => {
                  if (!onOpenColumnFilter) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const rect: AnchorRect = {
                    top: r.top,
                    bottom: r.bottom,
                    left: r.left,
                    right: r.right,
                  };
                  onOpenColumnFilter(
                    isCol
                      ? { kind: 'COL', colId: rule.columnId, rect }
                      : { kind: 'FOLDER', folderId: rule.folderId, rect }
                  );
                }}
                title="Cambiar criterio de esta columna"
                className="truncate hover:text-blue-700 transition-colors text-left"
              >
                <span className="text-slate-600">{target.title}:</span>{' '}
                <span className="text-indigo-900 font-bold">{criterionText}</span>
              </button>
              <button
                type="button"
                onClick={() => onRemoveRule(rule.id)}
                aria-label={`Quitar filtro ${target.title}: ${criterionText}`}
                title="Quitar este criterio"
                className="p-0.5 rounded-full hover:bg-indigo-100 text-slate-500 hover:text-slate-900 transition-colors shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </span>
          );
        })}

        {/* Quick "+ Alumno" button to add/remove individual students */}
        <button
          type="button"
          data-filter-add-student-btn="true"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onOpenStudentPicker({
              top: r.top,
              bottom: r.bottom,
              left: r.left,
              right: r.right,
            });
          }}
          title="Elegir uno o varios alumnos concretos"
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed border-blue-400 bg-white/80 hover:bg-white text-blue-700 hover:text-blue-900 font-semibold transition-colors shrink-0"
        >
          <UserPlus className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{filter.studentIds.length > 0 ? 'Alumnos' : '+ Alumno'}</span>
        </button>
      </div>

      <button
        type="button"
        data-clear-student-filter-btn="true"
        onClick={onClearAll}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-2xs transition-colors shrink-0"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Quitar filtros</span>
      </button>
    </div>
  );
};

/* ============================================================================
 * 2. ColumnFilterPopover — Anchored criteria menu for any Column or Folder
 * ========================================================================== */
interface ColumnFilterPopoverProps {
  anchorRect: AnchorRect;
  target:
    | {
        kind: 'COL';
        col: ColumnEntity;
        counts: Record<ColumnFilterCriterion, number>;
        activeCriteria: Set<ColumnFilterCriterion>;
      }
    | {
        kind: 'FOLDER';
        folder: FolderEntity;
        passThreshold: number;
        counts: Record<FolderFilterCriterion, number>;
        activeCriteria: Set<ColumnFilterCriterion>;
      };
  onToggleCriterion: (criterion: ColumnFilterCriterion) => void;
  onClearTarget: () => void;
  onClose: () => void;
}

export const ColumnFilterPopover: React.FC<ColumnFilterPopoverProps> = ({
  anchorRect,
  target,
  onToggleCriterion,
  onClearTarget,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth || 252;
    const h = el.offsetHeight || 280;
    const pad = 10;

    let left = anchorRect.left;
    if (left + w > vw - pad) {
      left = Math.max(pad, anchorRect.right - w);
    }
    left = Math.max(pad, Math.min(vw - w - pad, left));

    let top = anchorRect.bottom + 6;
    if (top + h > vh - pad) {
      top = Math.max(pad, anchorRect.top - h - 6);
    }
    top = Math.max(pad, Math.min(vh - h - pad, top));

    setPos({ left, top });
  }, [anchorRect, target]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (ref.current && ref.current.contains(el)) return;
      if (
        el?.closest(
          '[data-col-filter-btn], [data-folder-filter-btn], [data-col-bar-filter-btn], [data-folder-bar-filter-btn]'
        )
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const title = target.kind === 'COL' ? target.col.title : target.folder.title;
  const color = target.kind === 'COL' ? target.col.color : target.folder.color;
  const passThreshold =
    target.kind === 'COL' ? target.col.passThreshold : target.passThreshold;

  const criteriaList: ColumnFilterCriterion[] =
    target.kind === 'COL'
      ? [
          ...COLUMN_FILTER_BASE_CRITERIA,
          ...COLUMN_FILTER_EXTRA_CRITERIA.filter(
            (c) => target.counts[c] > 0 || target.activeCriteria.has(c)
          ),
        ]
      : [...FOLDER_FILTER_CRITERIA];

  const hasActiveOnThisTarget = target.activeCriteria.size > 0;

  return createPortal(
    <div
      ref={ref}
      data-column-filter-popover="true"
      role="dialog"
      aria-label={`Filtrar alumnos por ${title}`}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: 105,
      }}
      className="w-[262px] rounded-2xl border border-slate-200/95 bg-white shadow-2xl overflow-hidden text-xs text-slate-800 select-none"
    >
      <div
        style={{ backgroundColor: blendWithWhite(color || '#DBEAFE', 0.45) }}
        className="px-3 py-2 border-b border-slate-200/80 flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Filter className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 leading-none">
              Filtrar alumnos
            </div>
            <div className="font-bold text-slate-900 truncate mt-0.5">{title}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar menú de filtro"
          className="p-1 rounded-lg hover:bg-black/10 text-slate-600 transition-colors shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-1.5 space-y-0.5">
        {criteriaList.map((criterion) => {
          const count =
            target.kind === 'COL'
              ? target.counts[criterion]
              : target.counts[criterion as FolderFilterCriterion];
          const isActive = target.activeCriteria.has(criterion);
          const isEmpty = count === 0 && !isActive;

          return (
            <button
              key={criterion}
              type="button"
              data-filter-criterion-btn={criterion}
              aria-pressed={isActive}
              disabled={isEmpty}
              onClick={() => onToggleCriterion(criterion)}
              className={`w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                isActive
                  ? 'bg-blue-600 text-white font-semibold shadow-2xs'
                  : isEmpty
                    ? 'text-slate-400 cursor-not-allowed'
                    : 'hover:bg-blue-50 text-slate-700 hover:text-blue-950 font-medium'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-white/20 border-white/40 text-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {isActive && <Check className="w-3 h-3 stroke-[2.75]" aria-hidden="true" />}
                </span>
                <span className="truncate">{getCriterionLabel(criterion, passThreshold)}</span>
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums shrink-0 ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : count > 0
                      ? 'bg-slate-100 text-slate-700'
                      : 'bg-slate-50 text-slate-400'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <div className="px-2.5 py-2 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
        {hasActiveOnThisTarget ? (
          <button
            type="button"
            onClick={() => {
              onClearTarget();
              onClose();
            }}
            className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:underline"
          >
            Quitar de esta {target.kind === 'COL' ? 'columna' : 'carpeta'}
          </button>
        ) : (
          <span className="text-[10.5px] text-slate-500">
            Combinable con otras columnas
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          className="px-2 py-0.5 rounded-lg bg-slate-200/80 hover:bg-slate-300/80 text-slate-800 font-semibold text-[11px]"
        >
          Listo
        </button>
      </div>
    </div>,
    document.body
  );
};

/* ============================================================================
 * 3. StudentPickerPopover — Fast multi-select checklist of class students
 * ========================================================================== */
interface StudentPickerPopoverProps {
  anchorRect: AnchorRect;
  students: StudentEntity[];
  selectedStudentIds: string[];
  nameFormat: NameFormat;
  onToggleStudent: (studentId: string) => void;
  onSelectOnlyStudent: (studentId: string) => void;
  onClearStudents: () => void;
  onClose: () => void;
}

export const StudentPickerPopover: React.FC<StudentPickerPopoverProps> = ({
  anchorRect,
  students,
  selectedStudentIds,
  nameFormat,
  onToggleStudent,
  onSelectOnlyStudent,
  onClearStudents,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  const selectedSet = useMemo(() => new Set(selectedStudentIds), [selectedStudentIds]);

  const filteredStudents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = students.filter((s) => !s.isHidden);
    if (!q) return list;
    return list.filter((s) => {
      const full = `${s.firstName} ${s.lastName} ${s.lastName}, ${s.firstName}`.toLowerCase();
      return full.includes(q);
    });
  }, [students, query]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth || 276;
    const h = el.offsetHeight || 340;
    const pad = 10;

    let left = anchorRect.left;
    if (left + w > vw - pad) {
      left = Math.max(pad, anchorRect.right - w);
    }
    left = Math.max(pad, Math.min(vw - w - pad, left));

    let top = anchorRect.bottom + 6;
    if (top + h > vh - pad) {
      top = Math.max(pad, anchorRect.top - h - 6);
    }
    top = Math.max(pad, Math.min(vh - h - pad, top));

    setPos({ left, top });
  }, [anchorRect, filteredStudents.length]);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    const onPointerDown = (e: MouseEvent) => {
      const el = e.target as Element | null;
      if (ref.current && ref.current.contains(el)) return;
      if (
        el?.closest(
          '[data-student-header-filter-btn], [data-filter-add-student-btn]'
        )
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={ref}
      data-student-picker-popover="true"
      role="dialog"
      aria-label="Filtrar por alumnos"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: 105,
      }}
      className="w-[280px] rounded-2xl border border-slate-200/95 bg-white shadow-2xl overflow-hidden text-xs text-slate-800 select-none"
    >
      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-900">
          <Filter className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
          <span>Filtrar por alumnos</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar selector de alumnos"
          className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500 transition-colors"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-2 border-b border-slate-100">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar alumno..."
            className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-blue-400 focus:outline-none text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Borrar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
        {filteredStudents.length === 0 ? (
          <div className="py-5 text-center text-slate-400">
            No se encontraron alumnos.
          </div>
        ) : (
          filteredStudents.map((st) => {
            const isSel = selectedSet.has(st.id);
            const label = formatStudentShortName(st, nameFormat);
            return (
              <div
                key={st.id}
                className={`group/pick flex items-center gap-1 rounded-xl px-2 py-1 transition-colors ${
                  isSel ? 'bg-blue-50 text-blue-950' : 'hover:bg-slate-100/80 text-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleStudent(st.id)}
                  className="flex-1 flex items-center gap-2 min-w-0 text-left py-0.5"
                >
                  <span
                    className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      isSel
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {isSel && <Check className="w-3 h-3 stroke-[2.75]" aria-hidden="true" />}
                  </span>
                  <span className={`truncate ${isSel ? 'font-bold' : 'font-medium'}`}>
                    {label}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectOnlyStudent(st.id);
                    onClose();
                  }}
                  title={`Ver solo a ${label}`}
                  className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-blue-700 hover:bg-blue-600 hover:text-white opacity-0 group-hover/pick:opacity-100 focus:opacity-100 transition-all shrink-0"
                >
                  Solo
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="px-2.5 py-2 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
        {selectedStudentIds.length > 0 ? (
          <button
            type="button"
            onClick={onClearStudents}
            className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:underline"
          >
            Quitar ({selectedStudentIds.length})
          </button>
        ) : (
          <span className="text-[10.5px] text-slate-500">
            Marca varios para comparar
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px]"
        >
          Listo
        </button>
      </div>
    </div>,
    document.body
  );
};
