import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  FileSpreadsheet,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useGradebook } from '../../context/GradebookContext';
import {
  buildPlickersCopyText,
  matchPlickersToClass,
  parsePlickersCsv,
  type ParsedPlickersCsv,
  type PlickersScoreMode,
} from '../../engine/plickersParser';
import { findTargetFolderForRecurringKind } from '../../engine/quickRecurringTasks';
import { getOrderedFolderOptions } from '../../engine/tabLayout';
import { Modal } from '../common/Modal';

interface PlickersImportModalProps {
  open: boolean;
  onClose: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const PlickersImportModal: React.FC<PlickersImportModalProps> = ({ open, onClose }) => {
  const {
    workspace,
    activeBook,
    activeTab,
    importGradesToBookColumn,
    navigateToTarget,
  } = useGradebook();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawCsv, setRawCsv] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [targetBookId, setTargetBookId] = useState<string>('');
  const [targetTabId, setTargetTabId] = useState<string>('');
  const [targetMode, setTargetMode] = useState<'NEW' | 'EXISTING'>('NEW');
  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [targetColumnId, setTargetColumnId] = useState<string>('');
  const [newColTitle, setNewColTitle] = useState('');

  const [selectedQuizId, setSelectedQuizId] = useState<string>('');
  const [scoreMode, setScoreMode] = useState<PlickersScoreMode>('TOTAL_QUESTIONS');
  const [absentAsZeroNP, setAbsentAsZeroNP] = useState(false);
  const [manualAssignments, setManualAssignments] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3000);
  };

  useEffect(() => {
    if (!open) return;
    const defaultBook =
      (activeBook && !activeBook.isTemplate ? activeBook : workspace.classes[0]) ?? null;
    setTargetBookId(defaultBook?.id ?? '');
    const defaultTab =
      defaultBook?.id === activeBook?.id
        ? (activeTab ?? defaultBook?.tabs[0] ?? null)
        : (defaultBook?.tabs[0] ?? null);
    setTargetTabId(defaultTab?.id ?? '');
    setTargetMode('NEW');
    const defaultPlickersFolder = defaultTab
      ? findTargetFolderForRecurringKind(defaultTab, 'PLICKERS')
      : null;
    setTargetFolderId(defaultPlickersFolder?.id ?? '');
    setTargetColumnId('');
    setRawCsv('');
    setFileName(null);
    setShowPasteBox(false);
    setManualAssignments({});
    setScoreMode('TOTAL_QUESTIONS');
    setAbsentAsZeroNP(false);
    setNotice(null);
  }, [open, activeBook, activeTab, workspace.classes]);

  const parsed: ParsedPlickersCsv | null = useMemo(() => {
    if (!rawCsv.trim()) return null;
    return parsePlickersCsv(rawCsv);
  }, [rawCsv]);

  const targetBook = useMemo(
    () => workspace.classes.find((c) => c.id === targetBookId) ?? workspace.classes[0] ?? null,
    [workspace.classes, targetBookId]
  );

  const targetTab = useMemo(
    () => targetBook?.tabs.find((t) => t.id === targetTabId) ?? targetBook?.tabs[0] ?? null,
    [targetBook, targetTabId]
  );

  const editableColumns = useMemo(
    () =>
      (targetTab?.columns ?? []).filter(
        (c) => !c.isLocked && c.type === 'NUMERIC'
      ),
    [targetTab]
  );

  const activeQuiz = useMemo(() => {
    if (!parsed || parsed.quizzes.length === 0) return null;
    return parsed.quizzes.find((q) => q.id === selectedQuizId) ?? parsed.quizzes[0];
  }, [parsed, selectedQuizId]);

  useEffect(() => {
    if (!parsed || parsed.quizzes.length === 0) return;
    setSelectedQuizId(parsed.quizzes[0].id);
    setNewColTitle(parsed.quizzes[0].title);
    setManualAssignments({});
  }, [parsed]);

  const matchResult = useMemo(() => {
    if (!parsed || !activeQuiz || !targetBook) return null;
    return matchPlickersToClass(parsed, activeQuiz, targetBook, {
      scoreMode,
      manualAssignments,
      allClasses: workspace.classes,
    });
  }, [parsed, activeQuiz, targetBook, scoreMode, manualAssignments, workspace.classes]);

  const suggestedBook = useMemo(() => {
    if (!matchResult?.suggestedBookId) return null;
    if (matchResult.suggestedBookId === targetBook?.id) return null;
    return workspace.classes.find((c) => c.id === matchResult.suggestedBookId) ?? null;
  }, [matchResult?.suggestedBookId, targetBook?.id, workspace.classes]);

  const unassignedClassStudents = useMemo(() => {
    if (!matchResult) return [];
    return matchResult.studentEntries
      .filter((e) => e.matchConfidence === 'UNMATCHED')
      .map((e) => e.student);
  }, [matchResult]);

  const handleReadFile = (file: File) => {
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawCsv(text);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSwitchToBook = (bookId: string) => {
    const nextBook = workspace.classes.find((c) => c.id === bookId);
    setTargetBookId(bookId);
    const preferredTabId =
      workspace.activeTabByBook[bookId] &&
      nextBook?.tabs.some((t) => t.id === workspace.activeTabByBook[bookId])
        ? workspace.activeTabByBook[bookId]
        : (nextBook?.tabs[0]?.id ?? '');
    setTargetTabId(preferredTabId);
    setTargetFolderId('');
    setTargetColumnId('');
    setManualAssignments({});
  };

  const handleCopyGrades = async () => {
    if (!matchResult) return;
    const text = buildPlickersCopyText(matchResult, {
      decimals: 2,
      absentAsZeroNP,
    });
    const ok = await copyText(text);
    flashNotice(
      ok
        ? `Notas copiadas en orden alfabético (Apellidos A–Z, 0–10)`
        : 'No se pudo copiar al portapapeles'
    );
  };

  const handleImportToGradebook = () => {
    if (!matchResult || !targetBook || !targetTab) return;
    if (targetTab.isLocked) {
      flashNotice('La pestaña seleccionada está bloqueada.');
      return;
    }
    if (targetMode === 'EXISTING' && !targetColumnId) {
      flashNotice('Selecciona una columna existente o crea una columna nueva.');
      return;
    }

    const entries = matchResult.studentEntries
      .map((entry) => {
        if (entry.score && entry.score.grade !== null) {
          return { studentId: entry.student.id, grade: entry.score.grade };
        }
        if (absentAsZeroNP && entry.score?.isAbsent) {
          return { studentId: entry.student.id, grade: 0, comment: 'NP' };
        }
        return null;
      })
      .filter((x): x is { studentId: string; grade: number; comment?: string } => x !== null);

    if (entries.length === 0) {
      flashNotice('No hay notas para importar.');
      return;
    }

    const res = importGradesToBookColumn({
      bookId: targetBook.id,
      tabId: targetTab.id,
      target:
        targetMode === 'NEW'
          ? {
              mode: 'NEW',
              title: newColTitle.trim() || activeQuiz?.title || 'Plickers',
              folderId: targetFolderId || null,
            }
          : { mode: 'EXISTING', columnId: targetColumnId },
      entries,
    });

    if (!res) {
      flashNotice('No se pudo importar en la pestaña/columna elegida.');
      return;
    }

    navigateToTarget({
      bookId: targetBook.id,
      tabId: targetTab.id,
      columnId: res.columnId,
      folderId: targetMode === 'NEW' ? targetFolderId || null : undefined,
    });
    onClose();
  };

  const importableCount = useMemo(() => {
    if (!matchResult) return 0;
    return matchResult.studentEntries.filter(
      (e) =>
        (e.score && e.score.grade !== null) ||
        (absentAsZeroNP && e.score?.isAbsent)
    ).length;
  }, [matchResult, absentAsZeroNP]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Importar notas desde Plickers (CSV)"
      subtitle="Convierte % a 0–10, empareja alumno por alumno y ordena por Apellidos A–Z"
      maxWidthClass="w-[min(920px,96vw)]"
      notice={notice}
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        {/* Step 1: Load CSV file or paste */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleReadFile(file);
          }}
          className={`rounded-2xl border-2 border-dashed p-4 transition-colors ${
            isDraggingFile
              ? 'border-blue-500 bg-blue-50/70'
              : 'border-slate-300 bg-slate-50/70 hover:border-blue-400'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleReadFile(f);
              e.target.value = '';
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">
                  {fileName
                    ? `Archivo cargado: ${fileName}`
                    : 'Arrastra aquí el archivo .csv exportado de Plickers'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {parsed && parsed.rows.length > 0
                    ? `${parsed.classNameHint || 'CSV detectado'} · ${parsed.rows.length} filas · ${parsed.questions.length} preguntas`
                    : 'Acepta el CSV directo de Plickers (comas, comillas y tildes rotas incluidos)'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1.5 shadow-2xs"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{fileName ? 'Cambiar CSV' : 'Elegir archivo CSV'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold"
              >
                {showPasteBox ? 'Ocultar texto' : 'Pegar CSV'}
              </button>
            </div>
          </div>

          {showPasteBox && (
            <textarea
              rows={4}
              value={rawCsv}
              onChange={(e) => {
                setFileName(null);
                setRawCsv(e.target.value);
              }}
              placeholder="Pega aquí el contenido completo del CSV exportado desde Plickers..."
              className="mt-3 w-full rounded-xl border border-slate-300 bg-white p-2.5 font-mono text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          )}
        </div>

        {/* Parse errors */}
        {parsed && parsed.warnings.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-900 space-y-1">
            {parsed.warnings.map((w, i) => (
              <div key={i} className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Wrong class safety banner */}
        {suggestedBook && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-amber-950">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Este CSV parece corresponder a{' '}
                <strong>{suggestedBook.name}</strong> (actualmente seleccionada:{' '}
                <strong>{targetBook?.name}</strong>).
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSwitchToBook(suggestedBook.id)}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
            >
              Cambiar a {suggestedBook.name}
            </button>
          </div>
        )}

        {/* Configuration & Verification */}
        {parsed && activeQuiz && matchResult && targetBook && (
          <>
            {/* Destination & Scoring Settings */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Clase destino</label>
                  <select
                    value={targetBook.id}
                    onChange={(e) => handleSwitchToBook(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                  >
                    {workspace.classes.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Pestaña</label>
                  <select
                    value={targetTab?.id ?? ''}
                    onChange={(e) => {
                      setTargetTabId(e.target.value);
                      setTargetFolderId('');
                      setTargetColumnId('');
                    }}
                    className="w-full h-8 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                  >
                    {targetBook.tabs.map((t) => (
                      <option key={t.id} value={t.id} disabled={t.isLocked}>
                        {t.title} {t.isLocked ? '(bloqueada)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Cuestionario CSV</label>
                  <select
                    value={activeQuiz.id}
                    onChange={(e) => {
                      const nextQ = parsed.quizzes.find((q) => q.id === e.target.value);
                      setSelectedQuizId(e.target.value);
                      if (nextQ) setNewColTitle(nextQ.title);
                    }}
                    className="w-full h-8 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                  >
                    {parsed.quizzes.map((q) => (
                      <option key={q.id} value={q.id}>
                        {q.title} ({q.totalQuestions} preg.)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Column target mode */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTargetMode('NEW')}
                    className={`flex-1 h-8 px-2.5 rounded-xl border font-bold transition-colors ${
                      targetMode === 'NEW'
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    Columna nueva
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetMode('EXISTING');
                      if (!targetColumnId && editableColumns[0]) {
                        setTargetColumnId(editableColumns[0].id);
                      }
                    }}
                    className={`flex-1 h-8 px-2.5 rounded-xl border font-bold transition-colors ${
                      targetMode === 'EXISTING'
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    Existente
                  </button>
                </div>

                {targetMode === 'NEW' ? (
                  <>
                    <input
                      type="text"
                      value={newColTitle}
                      onChange={(e) => setNewColTitle(e.target.value)}
                      placeholder="Título de la nueva columna..."
                      className="h-8 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                    />
                    <select
                      value={targetFolderId}
                      onChange={(e) => setTargetFolderId(e.target.value)}
                      aria-label="Carpeta destino"
                      className="h-8 px-2.5 rounded-xl border border-slate-300 bg-white text-slate-700"
                    >
                      <option value="">Sin carpeta (columna suelta)</option>
                      {(targetTab ? getOrderedFolderOptions(targetTab) : []).map((opt) => (
                        <option key={opt.folder.id} value={opt.folder.id}>
                          Carpeta: {opt.label}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <div className="sm:col-span-2">
                    <select
                      value={targetColumnId}
                      onChange={(e) => setTargetColumnId(e.target.value)}
                      className="w-full h-8 px-2.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-800"
                    >
                      {editableColumns.length === 0 ? (
                        <option value="">No hay columnas numéricas editables en esta pestaña</option>
                      ) : (
                        editableColumns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}
              </div>

              {/* Calculation & Absent rules */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-600">Cálculo (0–10):</span>
                  <button
                    type="button"
                    onClick={() => setScoreMode('TOTAL_QUESTIONS')}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                      scoreMode === 'TOTAL_QUESTIONS'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Aciertos / Total preguntas ({activeQuiz.totalQuestions})
                  </button>
                  <button
                    type="button"
                    onClick={() => setScoreMode('PLICKERS_PCT')}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors ${
                      scoreMode === 'PLICKERS_PCT'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    % de Plickers (sobre contestadas)
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={absentAsZeroNP}
                    onChange={(e) => setAbsentAsZeroNP(e.target.checked)}
                    className="accent-blue-600"
                  />
                  <span>Ausentes («-») como 0 NP</span>
                </label>
              </div>
            </div>

            {/* Unmatched / Guest Cards Assignment Panel */}
            {matchResult.unmatchedRows.length > 0 && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-bold text-amber-950">
                  <Users className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {matchResult.unmatchedRows.length}{' '}
                    {matchResult.unmatchedRows.length === 1
                      ? 'tarjeta/fila sin emparejar automáticamente'
                      : 'tarjetas/filas sin emparejar automáticamente'}{' '}
                    (asígnalas antes de importar):
                  </span>
                </div>

                <div className="space-y-1.5">
                  {matchResult.unmatchedRows.map((u) => {
                    const gradePreview =
                      u.score.grade !== null
                        ? u.score.grade.toFixed(2).replace('.', ',')
                        : '—';
                    return (
                      <div
                        key={u.row.rowIndex}
                        className="px-3 py-2 rounded-xl bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 font-extrabold tabular-nums">
                            Tarjeta {u.row.cardNumber || '—'}
                          </span>
                          <span className="font-bold text-slate-800">
                            {u.row.firstName} {u.row.lastName}
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {u.score.correct}/{u.score.answered} ({u.score.plickersPct ?? '—'}%) →{' '}
                            <strong className="text-slate-900">{gradePreview}</strong>
                          </span>
                        </div>

                        <select
                          value=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            setManualAssignments((prev) => ({
                              ...prev,
                              [String(u.row.rowIndex)]: e.target.value,
                            }));
                          }}
                          aria-label={`Asignar tarjeta ${u.row.cardNumber} a un alumno`}
                          className="h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50/50 text-xs font-semibold text-slate-800"
                        >
                          <option value="">Asignar a alumno de {targetBook.name}...</option>
                          {unassignedClassStudents.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.lastName}, {st.firstName}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Summary KPI Strip */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 tabular-nums">
                Emparejados: {matchResult.stats.matchedCount}/{matchResult.stats.totalClassStudents}
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 tabular-nums">
                Con nota: {matchResult.stats.gradedCount}
              </span>
              {matchResult.stats.absentCount > 0 && (
                <span className="px-2.5 py-1 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 tabular-nums">
                  Ausentes (-): {matchResult.stats.absentCount}
                </span>
              )}
              {matchResult.stats.missingFromCsvCount > 0 && (
                <span className="px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 tabular-nums">
                  Faltan en CSV: {matchResult.stats.missingFromCsvCount}
                </span>
              )}
              {matchResult.stats.partialAnsweredCount > 0 && (
                <span className="px-2.5 py-1 rounded-xl bg-orange-50 border border-orange-300 text-orange-900 tabular-nums">
                  ⚠ Respuestas incompletas: {matchResult.stats.partialAnsweredCount}
                </span>
              )}
            </div>

            {/* Full A-Z Verification Table */}
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="max-h-[340px] overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-100 text-[11px] font-bold text-slate-600 border-b border-slate-200 z-10">
                    <tr>
                      <th className="py-2 px-2.5 w-8 text-center">#</th>
                      <th className="py-2 px-2.5">Alumno (Apellidos A–Z)</th>
                      <th className="py-2 px-2.5">Plickers</th>
                      <th className="py-2 px-2.5 text-center">Aciertos</th>
                      <th className="py-2 px-2.5 text-right">Nota (0–10)</th>
                      <th className="py-2 px-2.5">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {matchResult.studentEntries.map((entry, idx) => {
                      const hasWarning = entry.warnings.length > 0;
                      const gradeStr =
                        entry.score && entry.score.grade !== null
                          ? entry.score.grade.toFixed(2).replace('.', ',')
                          : absentAsZeroNP && entry.score?.isAbsent
                            ? '0,00 (NP)'
                            : '—';
                      return (
                        <tr
                          key={entry.student.id}
                          className={
                            entry.score?.isPartialAnswered
                              ? 'bg-orange-50/70'
                              : entry.matchConfidence === 'UNMATCHED'
                                ? 'bg-amber-50/50'
                                : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="py-1.5 px-2.5 text-center text-[11px] text-slate-400 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-slate-900">
                            {entry.student.lastName}, {entry.student.firstName}
                          </td>
                          <td className="py-1.5 px-2.5 text-[11px] text-slate-600">
                            {entry.matchedRow ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 font-mono text-[10px]">
                                  #{entry.matchedRow.cardNumber}
                                </span>
                                <span>
                                  {entry.matchedRow.firstName} {entry.matchedRow.lastName}
                                </span>
                                {entry.matchConfidence === 'MANUAL' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setManualAssignments((prev) => {
                                        const next = { ...prev };
                                        delete next[String(entry.matchedRow!.rowIndex)];
                                        return next;
                                      });
                                    }}
                                    title="Quitar asignación manual"
                                    className="text-slate-400 hover:text-rose-600"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span className="text-amber-700 italic">No encontrado</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 text-center tabular-nums text-[11px] text-slate-600">
                            {entry.score && !entry.score.isAbsent
                              ? `${entry.score.correct}/${entry.score.answered} (${entry.score.plickersPct ?? '—'}%)`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-extrabold tabular-nums text-slate-900">
                            {gradeStr}
                          </td>
                          <td className="py-1.5 px-2.5 text-[11px]">
                            {hasWarning ? (
                              <span className="text-amber-800 font-semibold">
                                {entry.warnings.join(' · ')}
                              </span>
                            ) : entry.matchConfidence === 'MANUAL' ? (
                              <span className="inline-flex items-center gap-1 text-blue-700 font-semibold">
                                <UserCheck className="w-3.5 h-3.5" />
                                Manual
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                OK
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
          >
            Cerrar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!matchResult}
              onClick={() => void handleCopyGrades()}
              className="px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 text-slate-800 font-bold flex items-center gap-1.5"
            >
              <ClipboardCopy className="w-4 h-4" />
              <span>Copiar lista (0–10, A–Z)</span>
            </button>

            <button
              type="button"
              disabled={!matchResult || importableCount === 0}
              onClick={handleImportToGradebook}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold flex items-center gap-1.5 shadow-sm"
            >
              <Check className="w-4 h-4" />
              <span>Importar al Cuaderno ({importableCount})</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
