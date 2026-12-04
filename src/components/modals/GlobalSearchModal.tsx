import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Calculator,
  Calendar,
  Folder,
  LayoutGrid,
  Pencil,
  Search,
  User,
  X,
} from 'lucide-react';
import { blendWithWhite } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import {
  buildGlobalSearchIndex,
  searchGlobalItems,
  type GlobalSearchFilter,
  type GlobalSearchItem,
} from '../../engine/globalSearch';
import { useDeviceProfile } from '../../hooks/useDeviceProfile';
import { Modal } from '../common/Modal';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onAfterNavigate?: () => void;
}

const FILTER_OPTIONS: Array<{ id: GlobalSearchFilter; label: string }> = [
  { id: 'ALL', label: 'Todo' },
  { id: 'STUDENT', label: 'Alumnos' },
  { id: 'COLUMN', label: 'Tareas / Columnas' },
  { id: 'FOLDER', label: 'Carpetas' },
  { id: 'CLASS', label: 'Clases' },
];

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  onAfterNavigate,
}) => {
  const device = useDeviceProfile();
  const { workspace, activeBook, navigateToTarget } = useGradebook();
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<GlobalSearchFilter>('ALL');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setFilterKind('ALL');
    setHighlightedIndex(0);
    if (!device.isTouch) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [open, device.isTouch]);

  const searchIndex = useMemo(() => buildGlobalSearchIndex(workspace), [workspace]);

  const { items: results, totalMatches } = useMemo(
    () => searchGlobalItems(searchIndex, query, filterKind, activeBook?.id ?? null, 80),
    [searchIndex, query, filterKind, activeBook?.id]
  );

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, filterKind]);

  useEffect(() => {
    if (!open || results.length === 0) return;
    const rowEl = listRef.current?.querySelector<HTMLElement>(
      `[data-global-search-idx="${highlightedIndex}"]`
    );
    rowEl?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, open, results.length]);

  const handleSelectItem = (item: GlobalSearchItem) => {
    navigateToTarget({
      bookId: item.bookId,
      tabId: item.tabId,
      ...(item.columnId ? { columnId: item.columnId } : {}),
      ...(item.folderId ? { folderId: item.folderId } : {}),
      ...(item.studentId ? { studentId: item.studentId } : {}),
    });
    onAfterNavigate?.();
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[highlightedIndex] ?? results[0];
      if (target) handleSelectItem(target);
    }
  };

  const renderIcon = (item: GlobalSearchItem) => {
    switch (item.kind) {
      case 'STUDENT':
        return <User className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />;
      case 'FOLDER':
        return <Folder className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />;
      case 'CLASS':
        return <BookOpen className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />;
      case 'TAB':
        return <Calendar className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />;
      case 'COLUMN':
        if (item.badge === 'Rúbrica') {
          return <LayoutGrid className="w-4 h-4 text-purple-600 shrink-0" aria-hidden="true" />;
        }
        if (item.badge === 'Media') {
          return <Calculator className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />;
        }
        return <Pencil className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />;
    }
  };

  const countsSummary = useMemo(() => {
    let students = 0;
    let columns = 0;
    let classes = 0;
    for (const item of searchIndex) {
      if (item.kind === 'STUDENT') students += 1;
      else if (item.kind === 'COLUMN') columns += 1;
      else if (item.kind === 'CLASS') classes += 1;
    }
    return { students, columns, classes };
  }, [searchIndex]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      closedBy="any"
      title="Buscador global"
      subtitle={`Busca alumnos, tareas, carpetas o clases en ${countsSummary.classes} ${
        countsSummary.classes === 1 ? 'clase' : 'clases'
      } (${countsSummary.students} alumnos · ${countsSummary.columns} tareas)`}
      maxWidthClass="w-[min(700px,95vw)]"
    >
      <div className="flex flex-col max-h-[75vh]" onKeyDown={handleKeyDown}>
        {/* Search Input + Filter Pills */}
        <div className="p-3.5 sm:p-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              autoFocus={!device.isTouch}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ej: García, Examen tema 1, 2º ESO, rúbrica..."
              aria-label="Buscar en todas las clases"
              data-global-search-input="true"
              className="h-11 w-full pl-10 pr-10 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Limpiar búsqueda global"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {FILTER_OPTIONS.map((opt) => {
              const active = filterKind === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterKind(opt.id)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                    active
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            {query.trim() && (
              <span className="ml-auto text-[11px] font-medium text-slate-500 whitespace-nowrap pl-2 tabular-nums">
                {totalMatches} {totalMatches === 1 ? 'resultado' : 'resultados'}
              </span>
            )}
          </div>
        </div>

        {/* Results List */}
        <div
          ref={listRef}
          role="listbox"
          aria-label="Resultados de búsqueda global"
          className="flex-1 overflow-y-auto divide-y divide-slate-100 min-h-[200px]"
        >
          {results.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-700">
                No hay resultados para «{query.trim()}»
              </p>
              <p className="text-xs text-slate-500">
                Prueba con otro apellido, nombre de tarea, carpeta, clase o cambia el filtro superior.
              </p>
            </div>
          ) : (
            <>
              {!query.trim() && filterKind === 'ALL' && (
                <div className="px-4 py-2 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Clases disponibles ({results.length}) · Escribe para buscar alumnos o tareas
                </div>
              )}
              {results.map((item, idx) => {
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    data-global-search-idx={idx}
                    data-global-search-result={item.id}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectItem(item)}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                      isHighlighted ? 'bg-blue-50/85' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-8 h-8 rounded-xl border border-slate-200 bg-white flex items-center justify-center shrink-0 shadow-2xs">
                        {renderIcon(item)}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-sm font-bold text-slate-900 truncate">
                            {item.title}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold uppercase tracking-wide shrink-0">
                            {item.badge}
                          </span>
                          {item.kind !== 'CLASS' && (
                            <span
                              style={{
                                backgroundColor: blendWithWhite(item.bookColor, 0.65),
                                borderColor: blendWithWhite(item.bookColor, 0.25),
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] font-bold text-slate-800 shrink-0"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: item.bookColor }}
                              />
                              <span>{item.bookName}</span>
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 truncate">{item.subtitle}</div>
                        {item.snippet && (
                          <div className="text-[11px] text-slate-400 truncate italic">
                            {item.snippet}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-xs font-semibold text-blue-600 shrink-0">
                      <span className="hidden sm:inline">Ir</span>
                      <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                    </div>
                  </button>
                );
              })}
              {totalMatches > results.length && (
                <div className="px-4 py-2.5 text-center text-xs text-slate-500 bg-slate-50">
                  Mostrando los primeros {results.length} de {totalMatches} resultados. Escribe más
                  caracteres para afinar.
                </div>
              )}
            </>
          )}
        </div>

        {/* Keyboard hint footer on desktop */}
        {!device.isTouch && (
          <div className="px-4 py-2 border-t border-slate-200 bg-slate-50 text-[11px] text-slate-500 flex items-center justify-between gap-2 shrink-0">
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold">
                ↑
              </kbd>{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold">
                ↓
              </kbd>{' '}
              navegar ·{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold">
                Enter
              </kbd>{' '}
              ir a la clase ·{' '}
              <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-semibold">
                Esc
              </kbd>{' '}
              cerrar
            </span>
            <span className="text-slate-400">Atajo: Ctrl / ⌘ + K</span>
          </div>
        )}
      </div>
    </Modal>
  );
};
