import React, { useState } from 'react';
import { ClipboardCheck, Lock, Pencil, Plus, Send } from 'lucide-react';
import { PASTEL_SWATCHES } from '../../constants/colors';
import { useGradebook } from '../../context/GradebookContext';
import { collectClassTabPendingSummary, type ClassPendingFilterMode } from '../../engine/classPendingFilter';
import { isFixedTab } from '../../engine/fixedTabs';
import { useDeviceProfile } from '../../hooks/useDeviceProfile';
import { useTouchLongPress } from '../../hooks/useLongPress';
import type { ClassBook, TabEntity } from '../../types/gradebook';

interface TabStripProps {
  onEditTab: (tab: TabEntity) => void;
  onOpenTemplateCopy?: (template: ClassBook) => void;
  classPendingFilter?: ClassPendingFilterMode;
  classPendingCount?: number;
  onChangeClassPendingFilter?: (mode: ClassPendingFilterMode) => void;
}

export const TabStrip: React.FC<TabStripProps> = ({
  onEditTab,
  onOpenTemplateCopy,
  classPendingFilter = 'NONE',
  classPendingCount = 0,
  onChangeClassPendingFilter,
}) => {
  const device = useDeviceProfile();
  const longPress = useTouchLongPress();
  const {
    workspace,
    activeBook,
    activeTab,
    isTemplateMode,
    selectTab,
    addTab,
    updateTab,
    reorderTabs,
    moveColumnToTab,
  } = useGradebook();
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  if (!activeBook) return null;

  const sortedTabs = [...activeBook.tabs].sort((a, b) => a.orderIndex - b.orderIndex);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const color = PASTEL_SWATCHES[sortedTabs.length % PASTEL_SWATCHES.length].hex;
    addTab(newTitle.trim() || `Pestaña ${sortedTabs.length + 1}`, color);
    setNewTitle('');
    setCreating(false);
  };

  return (
    <div
      style={{
        paddingLeft: 'max(0.75rem, var(--safe-left))',
        paddingRight: 'max(0.75rem, var(--safe-right))',
      }}
      className="shrink-0 bg-slate-100/80 border-b border-slate-200 pt-2 flex items-end gap-1.5 overflow-x-auto no-scrollbar select-none"
    >
      {sortedTabs.map((tab, tabIdx) => {
        const isActive = activeTab?.id === tab.id;
        const tabIsFixed = isFixedTab(tab, isTemplateMode);
        const prevTab = tabIdx > 0 ? sortedTabs[tabIdx - 1] : null;
        const showCustomDivider =
          !isTemplateMode && !tabIsFixed && Boolean(prevTab && isFixedTab(prevTab, false));
        const isOver = dragOverTabId === tab.id && dragTabId !== tab.id;
        const tabPendingCount =
          !isTemplateMode && !isActive && !tab.isLocked
            ? collectClassTabPendingSummary(activeBook, tab, workspace.rubrics, 'NONE').counts
                .allCells
            : 0;
        return (
          <React.Fragment key={tab.id}>
            {showCustomDivider && (
              <span
                aria-hidden="true"
                className="w-px h-5 bg-slate-300/80 mx-0.5 mb-1.5 shrink-0"
              />
            )}
            <div
              data-tab-id={tab.id}
              data-fixed-tab={tabIsFixed ? tab.fixedKey : undefined}
              draggable={!device.isTouch && !tabIsFixed}
              onPointerDown={(e) => {
                if (tabIsFixed) return;
                longPress.start(e, () => onEditTab(tab));
              }}
              onPointerMove={tabIsFixed ? undefined : longPress.move}
              onPointerUp={tabIsFixed ? undefined : longPress.cancel}
              onPointerCancel={tabIsFixed ? undefined : longPress.cancel}
              onDragStart={(e) => {
                if (tabIsFixed) {
                  e.preventDefault();
                  return;
                }
                setDragTabId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', tab.id);
              }}
              onDragEnd={() => {
                setDragTabId(null);
                setDragOverTabId(null);
              }}
              onDragOver={(e) => {
                const hasColDrag = Array.from(e.dataTransfer.types).includes('application/x-cuaderno-drag');
                if (hasColDrag && !isActive) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverTabId(tab.id);
                  return;
                }
                if (tabIsFixed) return;
                e.preventDefault();
                if (dragTabId && dragTabId !== tab.id) setDragOverTabId(tab.id);
              }}
              onDragLeave={() => {
                if (dragOverTabId === tab.id) setDragOverTabId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const dragPayloadRaw = e.dataTransfer.getData('application/x-cuaderno-drag');
                if (dragPayloadRaw && !isActive) {
                  try {
                    const parsed = JSON.parse(dragPayloadRaw) as { kind?: string; id?: string };
                    if (parsed.kind === 'COL' && parsed.id) {
                      moveColumnToTab(parsed.id, tab.id);
                      setDragTabId(null);
                      setDragOverTabId(null);
                      return;
                    }
                  } catch {
                    // fall through to tab reorder
                  }
                }
                if (!tabIsFixed) {
                  const srcId = dragTabId || e.dataTransfer.getData('text/plain');
                  if (srcId && srcId !== tab.id) {
                    reorderTabs(srcId, tab.id);
                  }
                }
                setDragTabId(null);
                setDragOverTabId(null);
              }}
              onContextMenu={(e) => {
                if (tabIsFixed) return;
                e.preventDefault();
                onEditTab(tab);
              }}
              style={{
                backgroundColor: isActive ? tab.color : `${tab.color}88`,
              }}
              title={tabIsFixed ? `${tab.title} (pestaña fija)` : undefined}
              className={`group flex items-center gap-1.5 rounded-t-xl border border-b-0 ${
                device.isTouch ? 'px-3.5 py-2.5 min-h-[42px]' : 'px-3 py-1.5'
              } transition-all ${
                device.isTouch || tabIsFixed ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
              } shrink-0 ${
                isActive
                  ? 'border-slate-300 text-slate-900 font-bold shadow-2xs translate-y-[1px] pb-[7px]'
                  : 'border-slate-200/80 text-slate-700 font-medium hover:brightness-98'
              } ${isOver ? 'ring-2 ring-blue-500' : ''}`}
            >
              <button
                type="button"
                onClick={() => {
                  if (!tabIsFixed && longPress.wasJustTriggered()) return;
                  selectTab(tab.id);
                }}
                className="flex items-center gap-1.5 text-xs whitespace-nowrap"
              >
                {tab.isLocked && !tabIsFixed && (
                  <Lock className="w-3 h-3 text-slate-600" aria-hidden="true" />
                )}
                <span>{tab.title}</span>
                {tabPendingCount > 0 && (
                  <span
                    className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold leading-none"
                    title={`${tabPendingCount} nota(s) pendiente(s) en ${tab.title}`}
                  >
                    {tabPendingCount}
                  </span>
                )}
              </button>

              {tabIsFixed && tab.isLocked && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`¿Desbloquear la edición de notas en "${tab.title}"?`)) {
                      updateTab(tab.id, { isLocked: false });
                    }
                  }}
                  title={`Pestaña bloqueada — pulsar para desbloquear ${tab.title}`}
                  aria-label={`Desbloquear ${tab.title}`}
                  className="p-0.5 rounded-md text-slate-600 hover:text-slate-900 hover:bg-black/10 transition-colors"
                >
                  <Lock className="w-3 h-3" aria-hidden="true" />
                </button>
              )}

              {!tabIsFixed && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditTab(tab);
                  }}
                  title={`Configurar pestaña ${tab.title}`}
                  aria-label={`Configurar pestaña ${tab.title}`}
                  className={`${
                    device.isTouch ? 'p-1.5 opacity-100' : 'p-0.5 opacity-70 group-hover:opacity-100'
                  } rounded-md text-slate-500 hover:text-slate-900 hover:bg-black/10 transition-opacity`}
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                </button>
              )}
            </div>
          </React.Fragment>
        );
      })}

      {creating ? (
        <form onSubmit={handleCreate} className="flex items-center gap-1 mb-1">
          <input
            type="text"
            autoFocus={!device.isTouch}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Nombre pestaña..."
            className="px-2 py-1 text-xs rounded-lg border border-blue-400 bg-white w-36 focus:outline-none"
          />
          <button
            type="submit"
            className="px-2 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
          >
            Crear
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewTitle('');
            }}
            className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-600"
          >
            ✕
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setCreating(true)}
          title="Añadir pestaña"
          className="mb-1 px-2.5 py-1 rounded-lg border border-dashed border-slate-300 bg-white/70 hover:bg-white text-slate-600 hover:text-slate-900 text-xs font-medium flex items-center gap-1 transition-colors shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Pestaña</span>
        </button>
      )}

      {!isTemplateMode && onChangeClassPendingFilter && (
        <div className="ml-auto mb-1 pl-2 shrink-0">
          <button
            type="button"
            data-class-pending-toggle="true"
            aria-pressed={classPendingFilter !== 'NONE'}
            onClick={() =>
              onChangeClassPendingFilter(classPendingFilter === 'NONE' ? 'ALL' : 'NONE')
            }
            title={
              classPendingFilter !== 'NONE'
                ? 'Ocultar filtro de notas pendientes de esta clase'
                : classPendingCount > 0
                  ? `Ver y filtrar las ${classPendingCount} notas pendientes en esta pestaña`
                  : 'No hay notas pendientes en esta pestaña'
            }
            className={`px-2.5 py-1 rounded-lg border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors whitespace-nowrap ${
              classPendingFilter !== 'NONE'
                ? 'bg-amber-600 border-amber-700 text-white hover:bg-amber-700'
                : classPendingCount > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <ClipboardCheck
              className={`w-3.5 h-3.5 shrink-0 ${
                classPendingFilter !== 'NONE'
                  ? 'text-white'
                  : classPendingCount > 0
                    ? 'text-amber-600'
                    : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>Notas pendientes</span>
            <span
              className={`px-1.5 py-0 rounded-full text-[10.5px] font-extrabold tabular-nums ${
                classPendingFilter !== 'NONE'
                  ? 'bg-white/25 text-white'
                  : classPendingCount > 0
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-100 text-slate-500'
              }`}
            >
              {classPendingCount}
            </span>
          </button>
        </div>
      )}

      {isTemplateMode && onOpenTemplateCopy && (
        <div className="ml-auto mb-1 pl-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenTemplateCopy(activeBook)}
            className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Copiar a clases...</span>
          </button>
        </div>
      )}
    </div>
  );
};
