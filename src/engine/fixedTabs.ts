import type {
  ClassBook,
  ColumnEntity,
  FixedTabKey,
  GradebookWorkspace,
  TabEntity,
} from '../types/gradebook';

export interface FixedTabDefinition {
  key: FixedTabKey;
  title: string;
  shortLabel: string;
  compactLabel: string;
  defaultColor: string;
  orderIndex: number;
}

export const FIXED_TABS: readonly FixedTabDefinition[] = [
  {
    key: 'GENERAL',
    title: 'General',
    shortLabel: 'General',
    compactLabel: 'Gen.',
    defaultColor: '#E2E8F0',
    orderIndex: 0,
  },
  {
    key: 'EVAL_1',
    title: '1.ª Evaluación',
    shortLabel: '1.ª Ev.',
    compactLabel: '1.ª',
    defaultColor: '#DCFCE7',
    orderIndex: 1,
  },
  {
    key: 'EVAL_2',
    title: '2.ª Evaluación',
    shortLabel: '2.ª Ev.',
    compactLabel: '2.ª',
    defaultColor: '#FEF9C3',
    orderIndex: 2,
  },
  {
    key: 'EVAL_3',
    title: '3.ª Evaluación',
    shortLabel: '3.ª Ev.',
    compactLabel: '3.ª',
    defaultColor: '#DBEAFE',
    orderIndex: 3,
  },
] as const;

export const FIXED_TAB_KEYS: readonly FixedTabKey[] = FIXED_TABS.map((t) => t.key);

export const DEFAULT_GLOBAL_TAB_KEY: FixedTabKey = 'EVAL_1';

const FIXED_TAB_BY_KEY = new Map<FixedTabKey, FixedTabDefinition>(
  FIXED_TABS.map((def) => [def.key, def])
);

export function isFixedTabKey(value: unknown): value is FixedTabKey {
  return typeof value === 'string' && FIXED_TAB_BY_KEY.has(value as FixedTabKey);
}

export function getFixedTabDefinition(key: FixedTabKey): FixedTabDefinition {
  return FIXED_TAB_BY_KEY.get(key) ?? FIXED_TABS[1];
}

function normalizeTabTitleForFixedMatch(title: string): string {
  return (title ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Recognizes standard tab titles (including iDoceo / Spanish / Valencian variants)
 * without capturing custom suffixed tabs like "1.ª Evaluación (Copia)" or "1ª Ev. Recuperación".
 */
export function inferFixedTabKey(title: string | null | undefined): FixedTabKey | null {
  const norm = normalizeTabTitleForFixedMatch(title ?? '');
  if (!norm) return null;

  if (norm === 'general') return 'GENERAL';

  if (
    /^1\.?\s*[aªº°]?\s*(ev|eval|evaluacion|aval|avaluacio|trim|trimestre)\.?$/.test(norm) ||
    /^primer[ao]?\s*(ev|eval|evaluacion|trim|trimestre)\.?$/.test(norm) ||
    /^ev\.?\s*1$/.test(norm)
  ) {
    return 'EVAL_1';
  }

  if (
    /^2\.?\s*[aªº°]?\s*(ev|eval|evaluacion|aval|avaluacio|trim|trimestre)\.?$/.test(norm) ||
    /^segund[ao]?\s*(ev|eval|evaluacion|trim|trimestre)\.?$/.test(norm) ||
    /^ev\.?\s*2$/.test(norm)
  ) {
    return 'EVAL_2';
  }

  if (
    /^3\.?\s*[aªº°]?\s*(ev|eval|evaluacion|aval|avaluacio|trim|trimestre)\.?$/.test(norm) ||
    /^tercer[ao]?\s*(ev|eval|evaluacion|trim|trimestre)\.?$/.test(norm) ||
    /^ev\.?\s*3$/.test(norm)
  ) {
    return 'EVAL_3';
  }

  return null;
}

export function getTabFixedKey(
  tab: Pick<TabEntity, 'fixedKey' | 'title'> | null | undefined
): FixedTabKey | null {
  if (!tab) return null;
  if (isFixedTabKey(tab.fixedKey)) return tab.fixedKey;
  return inferFixedTabKey(tab.title);
}

export function isFixedTab(
  tab: Pick<TabEntity, 'fixedKey' | 'title'> | null | undefined,
  isTemplate = false
): boolean {
  if (isTemplate || !tab) return false;
  return isFixedTabKey(tab.fixedKey);
}

/**
 * Deterministic, Firebase RTDB-safe tab ID for auto-provisioned fixed tabs so
 * multiple offline devices hydrating the same book generate identical IDs.
 */
export function makeFixedTabId(bookId: string, key: FixedTabKey): string {
  const safeBookId = (bookId || 'cls').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeBookId}_fixed_${key.toLowerCase()}`;
}

export function createDefaultFixedTabs(
  bookId: string,
  options?: { initialEval1Columns?: ColumnEntity[] }
): TabEntity[] {
  return FIXED_TABS.map((def) => ({
    id: makeFixedTabId(bookId, def.key),
    title: def.title,
    color: def.defaultColor,
    orderIndex: def.orderIndex,
    fixedKey: def.key,
    isLocked: false,
    folders: [],
    columns: def.key === 'EVAL_1' && options?.initialEval1Columns ? options.initialEval1Columns : [],
  }));
}

function contentWeight(tab: TabEntity): number {
  return (tab.columns?.length ?? 0) * 10 + (tab.folders?.length ?? 0) * 5 + (tab.isLocked ? 1 : 0);
}

/**
 * Guarantees every non-template class book contains the 4 fixed, non-editable tabs
 * (`General`, `1.ª Evaluación`, `2.ª Evaluación`, `3.ª Evaluación`) at orderIndex 0..3,
 * preserving all existing tab IDs, columns, folders, colors and lock states, followed by
 * any custom/manual tabs (orderIndex 4+).
 */
export function ensureFixedTabsForBook(book: ClassBook): ClassBook {
  if (book.isTemplate) return book;

  const incoming = [...(book.tabs ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
  const chosenByKey = new Map<FixedTabKey, TabEntity>();
  const usedTabIds = new Set<string>();

  // Pass 1: match tabs that already carry an explicit fixedKey (preferring richer content on collision)
  for (const def of FIXED_TABS) {
    const candidates = incoming.filter((t) => !usedTabIds.has(t.id) && t.fixedKey === def.key);
    if (candidates.length > 0) {
      candidates.sort((a, b) => contentWeight(b) - contentWeight(a) || a.orderIndex - b.orderIndex);
      const winner = candidates[0];
      chosenByKey.set(def.key, winner);
      usedTabIds.add(winner.id);
    }
  }

  // Pass 2: match remaining slots by normalized title
  for (const def of FIXED_TABS) {
    if (chosenByKey.has(def.key)) continue;
    const candidates = incoming.filter(
      (t) => !usedTabIds.has(t.id) && inferFixedTabKey(t.title) === def.key
    );
    if (candidates.length > 0) {
      candidates.sort((a, b) => contentWeight(b) - contentWeight(a) || a.orderIndex - b.orderIndex);
      const winner = candidates[0];
      chosenByKey.set(def.key, winner);
      usedTabIds.add(winner.id);
    }
  }

  const fixedTabs: TabEntity[] = FIXED_TABS.map((def) => {
    const existing = chosenByKey.get(def.key);
    if (existing) {
      return {
        ...existing,
        title: def.title,
        color: existing.color || def.defaultColor,
        orderIndex: def.orderIndex,
        fixedKey: def.key,
      };
    }
    return {
      id: makeFixedTabId(book.id, def.key),
      title: def.title,
      color: def.defaultColor,
      orderIndex: def.orderIndex,
      fixedKey: def.key,
      isLocked: false,
      folders: [],
      columns: [],
    };
  });

  // Remaining tabs become custom tabs after the 4 fixed tabs.
  // If an empty duplicate auto-created fixed tab collided, drop it cleanly without losing any data.
  const customTabs: TabEntity[] = [];
  for (const tab of incoming) {
    if (usedTabIds.has(tab.id)) continue;
    const isEmptyDuplicateFixed =
      isFixedTabKey(tab.fixedKey) &&
      (tab.columns?.length ?? 0) === 0 &&
      (tab.folders?.length ?? 0) === 0;
    if (isEmptyDuplicateFixed) continue;
    const { fixedKey: _discarded, ...rest } = tab;
    customTabs.push({
      ...rest,
      orderIndex: FIXED_TABS.length + customTabs.length,
    });
  }

  return {
    ...book,
    tabs: [...fixedTabs, ...customTabs],
  };
}

export function findFixedTabInBook(
  book: ClassBook | null | undefined,
  key: FixedTabKey
): TabEntity | null {
  if (!book || !book.tabs || book.tabs.length === 0) return null;
  const byKey = book.tabs.find((t) => t.fixedKey === key);
  if (byKey) return byKey;
  const byTitle = book.tabs.find((t) => inferFixedTabKey(t.title) === key);
  if (byTitle) return byTitle;
  const sorted = [...book.tabs].sort((a, b) => a.orderIndex - b.orderIndex);
  return sorted[0] ?? null;
}

export function resolveInitialGlobalTabKey(
  ws: Pick<GradebookWorkspace, 'classes' | 'activeClassId' | 'activeTabByBook' | 'settings'>
): FixedTabKey {
  if (isFixedTabKey(ws.settings?.globalTabKey)) {
    return ws.settings.globalTabKey;
  }
  const activeCls =
    ws.classes.find((c) => c.id === ws.activeClassId) ?? ws.classes[0] ?? null;
  if (activeCls) {
    const savedId = ws.activeTabByBook?.[activeCls.id];
    const savedTab = activeCls.tabs.find((t) => t.id === savedId);
    const inferred = getTabFixedKey(savedTab);
    if (inferred) return inferred;
  }
  return DEFAULT_GLOBAL_TAB_KEY;
}
