import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDownUp,
  ArrowRightLeft,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardCopy,
  Copy,
  FileText,
  FileX2,
  Filter,
  Folder,
  FolderOutput,
  FolderPlus,
  LayoutGrid,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { blendWithWhite } from '../../constants/colors';
import {
  COLUMN_FILTER_BASE_CRITERIA,
  COLUMN_FILTER_EXTRA_CRITERIA,
  FOLDER_FILTER_CRITERIA,
  getCriterionLabel,
  type ColumnFilterCriterion,
  type FolderFilterCriterion,
} from '../../engine/studentFilters';
import {
  detectFolderQuickRecurringKind,
  getQuickRecurringSuggestion,
  type QuickRecurringKind,
} from '../../engine/quickRecurringTasks';
import { getFolderHierarchyLabel, getValidParentFolderId } from '../../engine/tabLayout';
import type { ColumnEntity, ColumnType, FolderEntity, TabEntity } from '../../types/gradebook';

export type HeaderContextMenuTarget =
  | {
      kind: 'COL';
      col: ColumnEntity;
      selectedColIds: string[];
      emptyNpCount: number;
      canEditGrades: boolean;
      filterCounts: Record<ColumnFilterCriterion, number>;
      activeFilterCriteria: Set<ColumnFilterCriterion>;
      x: number;
      y: number;
    }
  | {
      kind: 'FOLDER';
      folder: FolderEntity;
      childCols: ColumnEntity[];
      emptyFolderNpCount: number;
      editableChildColIds: string[];
      passThreshold: number;
      filterCounts: Record<FolderFilterCriterion, number>;
      activeFilterCriteria: Set<ColumnFilterCriterion>;
      x: number;
      y: number;
    };

interface HeaderContextMenuProps {
  target: HeaderContextMenuTarget | null;
  activeTab: TabEntity;
  otherTabs: TabEntity[];
  isTabLocked: boolean;
  onClose: () => void;
  onNewColumn: (presetType: ColumnType, folderId: string | null) => void;
  onQuickAddRecurring?: (kind: QuickRecurringKind, folderId: string | null) => void;
  onEditColumn: (col: ColumnEntity) => void;
  onCopyColumnsToClass?: (columnIds: string[]) => void;
  onMoveColumnsToTab: (columnIds: string[], targetTabId: string) => void;
  onDuplicateColumn: (colId: string) => void;
  onCopyColumnGrades: (col: ColumnEntity) => void;
  onSendColumnToEducamos?: (col: ColumnEntity) => void;
  onSendAllCommentsToEducamos?: (col: ColumnEntity) => void;
  onBatchAdjustColumn: (col: ColumnEntity) => void;
  onFillEmptyWithNP: (colIds: string[], label: string) => void;
  onRemoveFromFolder: (colId: string) => void;
  onToggleColumnLock: (col: ColumnEntity) => void;
  onDeleteColumn: (col: ColumnEntity) => void;
  onEditFolder: (folder: FolderEntity) => void;
  onNewSubfolder?: (parentFolder: FolderEntity) => void;
  onToggleFolderCollapse: (folder: FolderEntity) => void;
  onCopyFolderGrades: (folder: FolderEntity, childCols: ColumnEntity[]) => void;
  onDeleteFolder: (folder: FolderEntity) => void;
  onToggleTargetFilter: (
    targetKind: 'COL' | 'FOLDER',
    targetId: string,
    criterion: ColumnFilterCriterion
  ) => void;
  onClearTargetFilter: (targetKind: 'COL' | 'FOLDER', targetId: string) => void;
}

export const HeaderContextMenu: React.FC<HeaderContextMenuProps> = ({
  target,
  activeTab,
  otherTabs,
  isTabLocked,
  onClose,
  onNewColumn,
  onQuickAddRecurring,
  onEditColumn,
  onCopyColumnsToClass,
  onMoveColumnsToTab,
  onDuplicateColumn,
  onCopyColumnGrades,
  onSendColumnToEducamos,
  onSendAllCommentsToEducamos,
  onBatchAdjustColumn,
  onFillEmptyWithNP,
  onRemoveFromFolder,
  onToggleColumnLock,
  onDeleteColumn,
  onEditFolder,
  onNewSubfolder,
  onToggleFolderCollapse,
  onCopyFolderGrades,
  onDeleteFolder,
  onToggleTargetFilter,
  onClearTargetFilter,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  const [moveTabExpanded, setMoveTabExpanded] = useState(false);
  const [filterExpanded, setFilterExpanded] = useState(false);

  useEffect(() => {
    setMoveTabExpanded(false);
    setFilterExpanded(false);
  }, [target]);

  // Measure actual rendered size and clamp cleanly within the viewport
  useLayoutEffect(() => {
    if (!target || !menuRef.current) return;
    const el = menuRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth || 256;
    const h = el.offsetHeight || 320;
    const pad = 10;

    let left = target.x;
    if (left + w > vw - pad) {
      left = Math.max(pad, target.x - w);
    }
    left = Math.max(pad, Math.min(vw - w - pad, left));

    let top = target.y;
    if (top + h > vh - pad) {
      top = Math.max(pad, target.y - h);
    }
    top = Math.max(pad, Math.min(vh - h - pad, top));

    setPos({ left, top });
  }, [target, moveTabExpanded, filterExpanded]);

  // Move focus to first menuitem on open and handle Escape
  useEffect(() => {
    if (!target) return;
    requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [target, onClose]);

  if (!target || typeof document === 'undefined') return null;

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)'
      ) ?? []
    );
    if (items.length === 0) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = 0;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'ArrowDown') next = cur < 0 ? 0 : (cur + 1) % items.length;
    else if (e.key === 'ArrowUp') next = cur <= 0 ? items.length - 1 : cur - 1;
    items[next]?.focus({ preventScroll: true });
  };

  const renderQuickAddRow = (folderId: string | null, heading: string) => (
    <div className="px-2.5 py-2 border-b border-slate-100 bg-slate-50/70 space-y-1.5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-0.5">
        {heading}
      </div>
      <div className="grid grid-cols-4 gap-1">
        <button
          type="button"
          role="menuitem"
          disabled={isTabLocked}
          onClick={() => {
            onClose();
            onNewColumn('NUMERIC', folderId);
          }}
          className="px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/70 disabled:opacity-40 text-slate-800 font-semibold flex flex-col items-center gap-0.5 transition-colors"
        >
          <Pencil className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
          <span className="text-[10px]">Nota</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={isTabLocked}
          onClick={() => {
            onClose();
            onNewColumn('AVERAGE', folderId);
          }}
          className="px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-amber-400 hover:bg-amber-50/70 disabled:opacity-40 text-slate-800 font-semibold flex flex-col items-center gap-0.5 transition-colors"
        >
          <Calculator className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
          <span className="text-[10px]">Media</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={isTabLocked}
          onClick={() => {
            onClose();
            onNewColumn('RUBRIC', folderId);
          }}
          className="px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-purple-400 hover:bg-purple-50/70 disabled:opacity-40 text-slate-800 font-semibold flex flex-col items-center gap-0.5 transition-colors"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-purple-600" aria-hidden="true" />
          <span className="text-[10px]">Rúbrica</span>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={isTabLocked}
          onClick={() => {
            onClose();
            onNewColumn('TEXT', folderId);
          }}
          className="px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-teal-400 hover:bg-teal-50/70 disabled:opacity-40 text-slate-800 font-semibold flex flex-col items-center gap-0.5 transition-colors"
        >
          <FileText className="w-3.5 h-3.5 text-teal-600" aria-hidden="true" />
          <span className="text-[10px]">Texto</span>
        </button>
      </div>
    </div>
  );

  const itemBtnClass =
    'w-full px-3 py-1.5 text-left hover:bg-slate-100/90 focus:bg-blue-50 focus:outline-none disabled:opacity-40 flex items-center justify-between gap-2 text-slate-800 font-medium transition-colors';

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={
        target.kind === 'COL'
          ? `Acciones rápidas para ${target.col.title}`
          : `Acciones rápidas para carpeta ${target.folder.title}`
      }
      data-header-context-menu="true"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={handleMenuKeyDown}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: 90,
      }}
      className="w-[262px] max-h-[min(82dvh,520px)] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl text-xs select-none"
    >
      {target.kind === 'COL' ? (() => {
        const { col, selectedColIds, emptyNpCount, canEditGrades } = target;
        const isMulti = selectedColIds.length > 1;
        const actionIds = isMulti ? selectedColIds : [col.id];
        const parentFolder = col.folderId
          ? activeTab.folders.find((f) => f.id === col.folderId) ?? null
          : null;

        return (
          <>
            {/* Header Strip */}
            <div
              style={{ backgroundColor: blendWithWhite(col.color, 0.55) }}
              className="px-3 py-2 border-b border-slate-200/80 flex items-center gap-2"
            >
              <span
                aria-hidden="true"
                className="color-swatch-essential w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                style={{ backgroundColor: col.color }}
              />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-slate-900 truncate">
                  {isMulti ? `${selectedColIds.length} columnas seleccionadas` : col.title}
                </div>
                <div className="text-[10.5px] text-slate-600 truncate">
                  {isMulti
                    ? `Incluye «${col.title}»`
                    : parentFolder
                      ? `En carpeta: ${getFolderHierarchyLabel(activeTab, parentFolder.id)}`
                      : col.type === 'RUBRIC'
                        ? 'Columna de rúbrica'
                        : col.type === 'AVERAGE'
                          ? 'Columna calculada'
                          : col.type === 'TEXT'
                            ? 'Columna de texto (sin nota)'
                            : 'Columna numérica'}
                </div>
              </div>
            </div>

            {/* Quick Add Column (iDoceo-style) */}
            {renderQuickAddRow(
              col.folderId,
              parentFolder
                ? `Añadir columna en «${parentFolder.title}»`
                : 'Añadir nueva columna'
            )}

            <div className="py-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onEditColumn(col);
                }}
                className={itemBtnClass}
              >
                <span className="flex items-center gap-2">
                  <Pencil className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                  <span>Editar columna</span>
                </span>
              </button>

              {onCopyColumnsToClass && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onCopyColumnsToClass(actionIds);
                  }}
                  className={itemBtnClass}
                >
                  <span className="flex items-center gap-2">
                    <Send className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>
                      {isMulti
                        ? `Copiar ${selectedColIds.length} cols. a clases / pestañas...`
                        : 'Copiar a clases / pestañas...'}
                    </span>
                  </span>
                </button>
              )}

              {otherTabs.length > 0 && !isTabLocked && (
                <div>
                  <button
                    type="button"
                    role="menuitem"
                    aria-expanded={moveTabExpanded}
                    onClick={() => setMoveTabExpanded((v) => !v)}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      <ArrowRightLeft
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {isMulti
                          ? `Mover ${selectedColIds.length} cols. a pestaña`
                          : 'Mover a otra pestaña'}
                      </span>
                    </span>
                    {moveTabExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    )}
                  </button>
                  {moveTabExpanded && (
                    <div className="mx-2 my-1 p-1 rounded-xl bg-slate-50 border border-slate-200/80 space-y-0.5">
                      {otherTabs.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onClose();
                            onMoveColumnsToTab(actionIds, t.id);
                          }}
                          className="w-full px-2 py-1.5 rounded-lg hover:bg-indigo-50 hover:text-indigo-900 text-left flex items-center gap-2 text-[11.5px] font-semibold text-slate-700 transition-colors"
                        >
                          <span
                            aria-hidden="true"
                            className="color-swatch-essential w-2 h-2 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="truncate">{t.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!isMulti && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isTabLocked}
                    onClick={() => {
                      onClose();
                      onDuplicateColumn(col.id);
                    }}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      <Copy className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
                      <span>Duplicar columna</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      onCopyColumnGrades(col);
                    }}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      <ClipboardCopy
                        className="w-3.5 h-3.5 text-slate-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{col.type === 'TEXT' ? 'Copiar textos (A–Z)' : 'Copiar notas (A–Z)'}</span>
                    </span>
                  </button>

                  {onSendColumnToEducamos && col.type !== 'TEXT' && !col.excludeFromEducamos && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onClose();
                        onSendColumnToEducamos(col);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-indigo-50 focus:bg-indigo-50 focus:outline-none flex items-center justify-between gap-2 text-indigo-800 font-semibold transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Send
                          className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Enviar a Educamos</span>
                      </span>
                    </button>
                  )}

                  {onSendColumnToEducamos && col.type === 'TEXT' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onClose();
                        onSendColumnToEducamos(col);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-teal-50 focus:bg-teal-50 focus:outline-none flex items-center justify-between gap-2 text-teal-800 font-semibold transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Send
                          className="w-3.5 h-3.5 text-teal-600 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Enviar comentarios a Educamos</span>
                      </span>
                    </button>
                  )}

                  {onSendAllCommentsToEducamos && col.type === 'TEXT' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onClose();
                        onSendAllCommentsToEducamos(col);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-teal-50 focus:bg-teal-50 focus:outline-none flex items-center justify-between gap-2 text-teal-700 font-medium transition-colors"
                    >
                      <span className="flex items-center gap-2">
                        <Send
                          className="w-3.5 h-3.5 text-teal-500 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Enviar todas las clases a Educamos</span>
                      </span>
                    </button>
                  )}

                  <div>
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={filterExpanded}
                      onClick={() => setFilterExpanded((v) => !v)}
                      className={itemBtnClass}
                    >
                      <span className="flex items-center gap-2">
                        <Filter
                          className={`w-3.5 h-3.5 shrink-0 ${
                            target.activeFilterCriteria.size > 0
                              ? 'text-blue-600'
                              : 'text-sky-600'
                          }`}
                          aria-hidden="true"
                        />
                        <span>Filtrar alumnos</span>
                        {target.activeFilterCriteria.size > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[10px] font-bold tabular-nums">
                            {target.activeFilterCriteria.size}
                          </span>
                        )}
                      </span>
                      {filterExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      )}
                    </button>
                    {filterExpanded && (
                      <div className="mx-2 my-1 p-1 rounded-xl bg-slate-50 border border-slate-200/80 space-y-0.5">
                        {[
                          ...COLUMN_FILTER_BASE_CRITERIA,
                          ...COLUMN_FILTER_EXTRA_CRITERIA.filter(
                            (c) =>
                              target.filterCounts[c] > 0 ||
                              target.activeFilterCriteria.has(c)
                          ),
                        ].map((criterion) => {
                          const count = target.filterCounts[criterion];
                          const isActive = target.activeFilterCriteria.has(criterion);
                          const isEmpty = count === 0 && !isActive;
                          return (
                            <button
                              key={criterion}
                              type="button"
                              role="menuitem"
                              disabled={isEmpty}
                              onClick={() => {
                                onToggleTargetFilter('COL', col.id, criterion);
                                onClose();
                              }}
                              className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[11.5px] transition-colors ${
                                isActive
                                  ? 'bg-blue-600 text-white font-semibold'
                                  : isEmpty
                                    ? 'text-slate-400 cursor-not-allowed'
                                    : 'hover:bg-blue-50 hover:text-blue-950 font-medium text-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {isActive && (
                                  <Check className="w-3 h-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                                )}
                                <span className="truncate">
                                  {getCriterionLabel(criterion, col.passThreshold)}
                                </span>
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums shrink-0 ${
                                  isActive
                                    ? 'bg-white/25 text-white'
                                    : 'bg-white border border-slate-200 text-slate-600'
                                }`}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        })}
                        {target.activeFilterCriteria.size > 0 && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onClearTargetFilter('COL', col.id);
                              onClose();
                            }}
                            className="w-full px-2 py-1 rounded-lg text-left text-[11px] font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                          >
                            Quitar filtro de esta columna
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              {!isMulti && canEditGrades && col.type !== 'TEXT' && (
                <>
                  <hr className="my-1 border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      onBatchAdjustColumn(col);
                    }}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      <ArrowDownUp
                        className="w-3.5 h-3.5 text-amber-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Ajustar notas (±) y comentar</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={emptyNpCount === 0}
                    onClick={() => {
                      onClose();
                      onFillEmptyWithNP([col.id], col.title);
                    }}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      <FileX2
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Rellenar vacías: 0 NP ({emptyNpCount})</span>
                    </span>
                  </button>
                </>
              )}

              {!isMulti && (
                <>
                  <hr className="my-1 border-slate-100" />
                  {col.folderId && !isTabLocked && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onClose();
                        onRemoveFromFolder(col.id);
                      }}
                      className={itemBtnClass}
                    >
                      <span className="flex items-center gap-2">
                        <FolderOutput
                          className="w-3.5 h-3.5 text-amber-600 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Sacar de carpeta</span>
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      onToggleColumnLock(col);
                    }}
                    className={itemBtnClass}
                  >
                    <span className="flex items-center gap-2">
                      {col.isLocked ? (
                        <LockOpen
                          className="w-3.5 h-3.5 text-slate-600 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <Lock
                          className="w-3.5 h-3.5 text-slate-600 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{col.isLocked ? 'Desbloquear columna' : 'Bloquear columna'}</span>
                    </span>
                  </button>

                  {!isTabLocked && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onClose();
                        onDeleteColumn(col);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-rose-50 focus:bg-rose-50 focus:outline-none flex items-center gap-2 text-rose-600 font-semibold transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Eliminar columna</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        );
      })() : (() => {
        const { folder, childCols, emptyFolderNpCount, editableChildColIds } = target;
        const directSubfolderCount = activeTab.folders.filter(
          (f) => getValidParentFolderId(activeTab, f.id) === folder.id
        ).length;
        const folderRecurringKind = detectFolderQuickRecurringKind(folder);
        const folderRecurringSuggestion = folderRecurringKind
          ? getQuickRecurringSuggestion(activeTab, folderRecurringKind, folder.id)
          : null;
        return (
          <>
            {/* Folder Header Strip */}
            <div
              style={{ backgroundColor: blendWithWhite(folder.color, 0.52) }}
              className="px-3 py-2 border-b border-slate-200/80 flex items-center gap-2"
            >
              <Folder className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-slate-900 truncate">{folder.title}</div>
                <div className="text-[10.5px] text-slate-600 truncate">
                  {getValidParentFolderId(activeTab, folder.id) ? 'Subcarpeta' : 'Carpeta'} ·{' '}
                  {childCols.length} {childCols.length === 1 ? 'col.' : 'cols.'}
                  {directSubfolderCount > 0
                    ? ` · ${directSubfolderCount} ${directSubfolderCount === 1 ? 'subcarpeta' : 'subcarpetas'}`
                    : ''}
                </div>
              </div>
            </div>

            {/* 1-click Recurring Quick Add for Convivencia / Plickers / Trabajos / Exámenes */}
            {folderRecurringSuggestion && onQuickAddRecurring && !isTabLocked && (
              <div className="px-2.5 pt-2 pb-1.5 border-b border-indigo-100 bg-indigo-50/55">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onQuickAddRecurring(folderRecurringSuggestion.kind, folder.id);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center justify-between gap-2 shadow-2xs transition-colors"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Añadir rápido: {folderRecurringSuggestion.title}</span>
                  </span>
                  {folderRecurringSuggestion.kind === 'VISADO' && (
                    <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-white/20 shrink-0">
                      10/5/0
                    </span>
                  )}
                </button>
              </div>
            )}

            {/* Quick Add inside Folder */}
            {renderQuickAddRow(folder.id, `Añadir columna en «${folder.title}»`)}

            <div className="py-1">
              {onNewSubfolder && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={isTabLocked}
                  onClick={() => {
                    onClose();
                    onNewSubfolder(folder);
                  }}
                  className={itemBtnClass}
                >
                  <span className="flex items-center gap-2">
                    <FolderPlus className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                    <span>Nueva subcarpeta dentro</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                disabled={isTabLocked}
                onClick={() => {
                  onClose();
                  onNewColumn('NUMERIC', null);
                }}
                className={itemBtnClass}
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                  <span>Añadir columna suelta</span>
                </span>
              </button>

              <hr className="my-1 border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onEditFolder(folder);
                }}
                className={itemBtnClass}
              >
                <span className="flex items-center gap-2">
                  <Pencil className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                  <span>Editar carpeta</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onToggleFolderCollapse(folder);
                }}
                className={itemBtnClass}
              >
                <span className="flex items-center gap-2">
                  {folder.isCollapsed ? (
                    <ChevronsRight
                      className="w-3.5 h-3.5 text-slate-600 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronsLeft
                      className="w-3.5 h-3.5 text-slate-600 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>{folder.isCollapsed ? 'Desplegar carpeta' : 'Plegar carpeta'}</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onCopyFolderGrades(folder, childCols);
                }}
                className={itemBtnClass}
              >
                <span className="flex items-center gap-2">
                  <ClipboardCopy
                    className="w-3.5 h-3.5 text-slate-600 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Copiar notas resumen (A–Z)</span>
                </span>
              </button>

              <div>
                <button
                  type="button"
                  role="menuitem"
                  aria-expanded={filterExpanded}
                  onClick={() => setFilterExpanded((v) => !v)}
                  className={itemBtnClass}
                >
                  <span className="flex items-center gap-2">
                    <Filter
                      className={`w-3.5 h-3.5 shrink-0 ${
                        target.activeFilterCriteria.size > 0
                          ? 'text-blue-600'
                          : 'text-sky-600'
                      }`}
                      aria-hidden="true"
                    />
                    <span>Filtrar alumnos</span>
                    {target.activeFilterCriteria.size > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[10px] font-bold tabular-nums">
                        {target.activeFilterCriteria.size}
                      </span>
                    )}
                  </span>
                  {filterExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  )}
                </button>
                {filterExpanded && (
                  <div className="mx-2 my-1 p-1 rounded-xl bg-slate-50 border border-slate-200/80 space-y-0.5">
                    {FOLDER_FILTER_CRITERIA.map((criterion) => {
                      const count = target.filterCounts[criterion];
                      const isActive = target.activeFilterCriteria.has(criterion);
                      const isEmpty = count === 0 && !isActive;
                      return (
                        <button
                          key={criterion}
                          type="button"
                          role="menuitem"
                          disabled={isEmpty}
                          onClick={() => {
                            onToggleTargetFilter('FOLDER', folder.id, criterion);
                            onClose();
                          }}
                          className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-[11.5px] transition-colors ${
                            isActive
                              ? 'bg-blue-600 text-white font-semibold'
                              : isEmpty
                                ? 'text-slate-400 cursor-not-allowed'
                                : 'hover:bg-blue-50 hover:text-blue-950 font-medium text-slate-700'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {isActive && (
                              <Check className="w-3 h-3 shrink-0 stroke-[2.75]" aria-hidden="true" />
                            )}
                            <span className="truncate">
                              {getCriterionLabel(criterion, target.passThreshold)}
                            </span>
                          </span>
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums shrink-0 ${
                              isActive
                                ? 'bg-white/25 text-white'
                                : 'bg-white border border-slate-200 text-slate-600'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                    {target.activeFilterCriteria.size > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onClearTargetFilter('FOLDER', folder.id);
                          onClose();
                        }}
                        className="w-full px-2 py-1 rounded-lg text-left text-[11px] font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                      >
                        Quitar filtro de esta carpeta
                      </button>
                    )}
                  </div>
                )}
              </div>

              {editableChildColIds.length > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={emptyFolderNpCount === 0}
                  onClick={() => {
                    onClose();
                    onFillEmptyWithNP(editableChildColIds, folder.title);
                  }}
                  className={itemBtnClass}
                >
                  <span className="flex items-center gap-2">
                    <FileX2
                      className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Rellenar vacías: 0 NP ({emptyFolderNpCount})</span>
                  </span>
                </button>
              )}

              {!isTabLocked && (
                <>
                  <hr className="my-1 border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      onDeleteFolder(folder);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-rose-50 focus:bg-rose-50 focus:outline-none flex items-center gap-2 text-rose-600 font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Deshacer carpeta</span>
                  </button>
                </>
              )}
            </div>
          </>
        );
      })()}
    </div>,
    document.body
  );
};
