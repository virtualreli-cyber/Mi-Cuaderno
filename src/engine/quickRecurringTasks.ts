import { getFolderAncestors } from './tabLayout';
import type { ColumnEntity, FolderEntity, TabEntity } from '../types/gradebook';

export type QuickRecurringKind = 'VISADO' | 'PLICKERS' | 'TRABAJO' | 'EXAMEN';

export interface QuickRecurringSuggestion {
  kind: QuickRecurringKind;
  nextNumber: number;
  title: string;
  targetFolderId: string | null;
  targetFolderLabel: string | null;
  subtitle: string;
}

function normalizeMatch(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function detectFolderQuickRecurringKind(
  folder: Pick<FolderEntity, 'title'>
): QuickRecurringKind | null {
  const norm = normalizeMatch(folder.title);
  if (/\bplickers\b/.test(norm)) return 'PLICKERS';
  if (/\b(convivencia|visado|visados|sello|sellos)\b/.test(norm)) return 'VISADO';
  if (/\b(trabajos?|proyectos?|tareas)\b/.test(norm)) return 'TRABAJO';
  if (/\b(examen|examenes|pruebas|controles)\b/.test(norm)) return 'EXAMEN';
  return null;
}

export function findTargetFolderForRecurringKind(
  tab: TabEntity,
  kind: QuickRecurringKind
): FolderEntity | null {
  const folders = tab.folders ?? [];
  if (kind === 'PLICKERS') {
    const exactPlickers = folders.find((f) => /\bplickers\b/.test(normalizeMatch(f.title)));
    if (exactPlickers) return exactPlickers;
    const libreta = folders.find((f) => /\blibret[ao]\b/.test(normalizeMatch(f.title)));
    return libreta ?? null;
  }
  if (kind === 'VISADO') {
    return (
      folders.find((f) => /\bconvivencia\b/.test(normalizeMatch(f.title))) ??
      folders.find((f) => /\b(visado|visados|actitud)\b/.test(normalizeMatch(f.title))) ??
      null
    );
  }
  if (kind === 'TRABAJO') {
    return (
      folders.find((f) => /\btrabajos?\b/.test(normalizeMatch(f.title))) ??
      folders.find((f) => /\bproyectos?\b/.test(normalizeMatch(f.title))) ??
      null
    );
  }
  if (kind === 'EXAMEN') {
    return (
      folders.find((f) => /\b(examen|examenes)\b/.test(normalizeMatch(f.title))) ??
      folders.find((f) => /\b(pruebas|controles)\b/.test(normalizeMatch(f.title))) ??
      null
    );
  }
  return null;
}

/**
 * Computes the next sequential number (`max(n) + 1`) for a recurring task type
 * across the given tab. Handles both numbered ("Visado 3") and unnumbered ("Examen" -> 1)
 * existing columns cleanly.
 */
export function computeNextRecurringNumber(tab: TabEntity, kind: QuickRecurringKind): number {
  let maxN = 0;
  const cols = tab.columns ?? [];

  for (const col of cols) {
    const norm = normalizeMatch(col.title);
    if (kind === 'VISADO') {
      const m = /^(?:visado|sello)(?:\s+#?(\d+))?$/.exec(norm);
      if (m) {
        const n = m[1] ? Number(m[1]) : 1;
        if (Number.isFinite(n) && n > maxN) maxN = n;
      }
    } else if (kind === 'PLICKERS') {
      const m = /^plickers(?:\s+#?(\d+))?$/.exec(norm);
      if (m) {
        const n = m[1] ? Number(m[1]) : 1;
        if (Number.isFinite(n) && n > maxN) maxN = n;
      }
    } else if (kind === 'TRABAJO') {
      const m = /^trabajo(?:\s+#?(\d+))?$/.exec(norm);
      if (m) {
        const n = m[1] ? Number(m[1]) : 1;
        if (Number.isFinite(n) && n > maxN) maxN = n;
      }
    } else if (kind === 'EXAMEN') {
      const m = /^examen(?:\s+#?(\d+))?$/.exec(norm);
      if (m) {
        const n = m[1] ? Number(m[1]) : 1;
        if (Number.isFinite(n) && n > maxN) maxN = n;
      }
    }
  }

  return maxN + 1;
}

export function getQuickRecurringSuggestion(
  tab: TabEntity,
  kind: QuickRecurringKind,
  overrideFolderId?: string | null
): QuickRecurringSuggestion {
  const nextNumber = computeNextRecurringNumber(tab, kind);
  const resolvedFolder =
    overrideFolderId !== undefined
      ? (overrideFolderId ? (tab.folders ?? []).find((f) => f.id === overrideFolderId) ?? null : null)
      : findTargetFolderForRecurringKind(tab, kind);

  const prefix =
    kind === 'VISADO'
      ? 'Visado'
      : kind === 'PLICKERS'
        ? 'Plickers'
        : kind === 'TRABAJO'
          ? 'Trabajo'
          : 'Examen';

  const title = `${prefix} ${nextNumber}`;
  const subtitle =
    kind === 'VISADO'
      ? resolvedFolder
        ? `10 / 5 / 0 · en ${resolvedFolder.title}`
        : 'Selector rápido 10 / 5 / 0'
      : resolvedFolder
        ? `en ${resolvedFolder.title}`
        : 'Columna numérica 0–10';

  return {
    kind,
    nextNumber,
    title,
    targetFolderId: resolvedFolder?.id ?? null,
    targetFolderLabel: resolvedFolder?.title ?? null,
    subtitle,
  };
}

export function getQuickRecurringSuggestionsForTab(tab: TabEntity): QuickRecurringSuggestion[] {
  const kinds: QuickRecurringKind[] = ['VISADO', 'PLICKERS', 'TRABAJO', 'EXAMEN'];
  return kinds.map((kind) => getQuickRecurringSuggestion(tab, kind));
}

export function buildQuickRecurringColumnPayload(
  tab: TabEntity,
  kind: QuickRecurringKind,
  options?: {
    overrideFolderId?: string | null;
    defaultColumnWidth?: number;
    passThreshold?: number;
  }
): {
  payload: Omit<ColumnEntity, 'id' | 'orderIndex'>;
  ancestorFolderIdsToExpand: string[];
  insertBeforeModulator: boolean;
} {
  const suggestion = getQuickRecurringSuggestion(tab, kind, options?.overrideFolderId);
  const baseWidth = Math.max(84, Math.min(200, options?.defaultColumnWidth ?? 108));
  const passThreshold = options?.passThreshold ?? 5;

  const ancestorFolderIdsToExpand: string[] = [];
  if (suggestion.targetFolderId) {
    ancestorFolderIdsToExpand.push(suggestion.targetFolderId);
    for (const anc of getFolderAncestors(tab, suggestion.targetFolderId)) {
      ancestorFolderIdsToExpand.push(anc.id);
    }
  }

  if (kind === 'VISADO') {
    return {
      payload: {
        folderId: suggestion.targetFolderId,
        title: suggestion.title,
        description:
          'Sello rápido de 10 segundos (10 = OK mantiene la base · 5 = a medias · 0 = sin hacer).',
        color: '#FFFFFF',
        width: Math.min(baseWidth, 96),
        type: 'NUMERIC',
        headerOrientation: 'HORIZONTAL',
        editorMode: 'QUICK_STAMP',
        minValue: 0,
        maxValue: 10,
        decimals: 0,
        passThreshold: 5,
        colorMode: 'CELL_BG',
        excludeFromEducamos: true,
      },
      ancestorFolderIdsToExpand,
      insertBeforeModulator: true,
    };
  }

  if (kind === 'PLICKERS') {
    return {
      payload: {
        folderId: suggestion.targetFolderId,
        title: suggestion.title,
        description: 'Cuestionario Plickers (cuenta dentro del 5% de la nota global).',
        color: '#FFFFFF',
        width: Math.min(baseWidth, 104),
        type: 'NUMERIC',
        headerOrientation: 'HORIZONTAL',
        minValue: 0,
        maxValue: 10,
        decimals: 2,
        passThreshold,
        colorMode: 'CELL_BG',
      },
      ancestorFolderIdsToExpand,
      insertBeforeModulator: false,
    };
  }

  return {
    payload: {
      folderId: suggestion.targetFolderId,
      title: suggestion.title,
      color: '#FFFFFF',
      width: baseWidth,
      type: 'NUMERIC',
      headerOrientation: 'HORIZONTAL',
      minValue: 0,
      maxValue: 10,
      decimals: 2,
      passThreshold,
      colorMode: 'CELL_BG',
    },
    ancestorFolderIdsToExpand,
    insertBeforeModulator: false,
  };
}
