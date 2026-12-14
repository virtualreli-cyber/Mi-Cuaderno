import { describe, expect, it } from 'vitest';
import { createSeedWorkspace } from '../../data/seedData';
import { hydrateWorkspace } from '../../services/storage';
import { getActiveTabPendingCountForBook } from '../classPendingFilter';
import {
  createDefaultFixedTabs,
  ensureFixedTabsForBook,
  findFixedTabInBook,
  FIXED_TABS,
  inferFixedTabKey,
  isFixedTab,
  resolveInitialGlobalTabKey,
} from '../fixedTabs';
import { mergeWorkspaces3Way } from '../syncEngine';

describe('Fixed standard tabs & global tab selector', () => {
  it('recognizes standard tab titles across Spanish/Valencian/iDoceo variants without catching custom suffixed tabs', () => {
    expect(inferFixedTabKey('General')).toBe('GENERAL');
    expect(inferFixedTabKey('  general  ')).toBe('GENERAL');
    expect(inferFixedTabKey('1ª Evaluación')).toBe('EVAL_1');
    expect(inferFixedTabKey('1.ª Evaluación')).toBe('EVAL_1');
    expect(inferFixedTabKey('1a Avaluació')).toBe('EVAL_1');
    expect(inferFixedTabKey('2.ª Evaluación')).toBe('EVAL_2');
    expect(inferFixedTabKey('3º Trimestre')).toBe('EVAL_3');
    expect(inferFixedTabKey('1.ª Evaluación (Copia)')).toBeNull();
    expect(inferFixedTabKey('Recuperación 2ª Ev.')).toBeNull();
    expect(inferFixedTabKey('Proyecto Extra')).toBeNull();
  });

  it('provisions all 4 fixed tabs in canonical order while preserving existing tab IDs, content and custom tabs', () => {
    const seed = createSeedWorkspace();
    const hydrated = hydrateWorkspace(seed)!;

    for (const cls of hydrated.classes) {
      expect(cls.tabs.slice(0, 4).map((t) => t.fixedKey)).toEqual([
        'GENERAL',
        'EVAL_1',
        'EVAL_2',
        'EVAL_3',
      ]);
      expect(cls.tabs.slice(0, 4).map((t) => t.title)).toEqual(FIXED_TABS.map((f) => f.title));
      expect(cls.tabs.slice(0, 4).map((t) => t.orderIndex)).toEqual([0, 1, 2, 3]);
      for (const fixedTab of cls.tabs.slice(0, 4)) {
        expect(isFixedTab(fixedTab, false)).toBe(true);
      }
    }

    // Class 1 kept its existing c1-tab-1 & c1-tab-2 IDs and columns intact
    const cls1 = hydrated.classes[0];
    const eval1 = findFixedTabInBook(cls1, 'EVAL_1')!;
    const eval2 = findFixedTabInBook(cls1, 'EVAL_2')!;
    expect(eval1.id).toBe('c1-tab-1');
    expect(eval1.columns.length).toBeGreaterThan(0);
    expect(eval2.id).toBe('c1-tab-2');
    expect(eval2.columns.length).toBeGreaterThan(0);

    // Class 3 had a custom tab ("Evaluación Única") which is preserved after the 4 fixed tabs
    const cls3 = hydrated.classes[2];
    expect(cls3.tabs).toHaveLength(5);
    expect(cls3.tabs[4].title).toBe('Evaluación Única');
    expect(cls3.tabs[4].orderIndex).toBe(4);
    expect(isFixedTab(cls3.tabs[4], false)).toBe(false);

    // Templates are NOT forced to have fixed tabs
    expect(hydrated.templates[0].tabs.every((t) => !isFixedTab(t, true))).toBe(true);
  });

  it('creates all 4 fixed tabs for brand-new classes and produces deterministic IDs across devices', () => {
    const tabsA = createDefaultFixedTabs('cls-new-1');
    const tabsB = createDefaultFixedTabs('cls-new-1');
    expect(tabsA.map((t) => t.id)).toEqual(tabsB.map((t) => t.id));
    expect(tabsA.map((t) => t.fixedKey)).toEqual(['GENERAL', 'EVAL_1', 'EVAL_2', 'EVAL_3']);

    // Two offline devices hydrating the same legacy workspace merge cleanly without duplicating fixed tabs
    const raw = createSeedWorkspace();
    const deviceA = hydrateWorkspace(structuredClone(raw))!;
    const deviceB = hydrateWorkspace(structuredClone(raw))!;
    const merged = mergeWorkspaces3Way(deviceA, deviceA, deviceB);
    expect(merged.workspace.classes[0].tabs).toHaveLength(4);
    expect(merged.workspace.classes[0].tabs.map((t) => t.fixedKey)).toEqual([
      'GENERAL',
      'EVAL_1',
      'EVAL_2',
      'EVAL_3',
    ]);
  });

  it('resolves globalTabKey and computes per-class pending counts using globalTabKey for inactive classes', () => {
    const ws = hydrateWorkspace(createSeedWorkspace())!;
    expect(resolveInitialGlobalTabKey(ws)).toBe('EVAL_1');

    const cls1 = ws.classes[0];
    const eval1Tab = findFixedTabInBook(cls1, 'EVAL_1')!;
    const generalTab = findFixedTabInBook(cls1, 'GENERAL')!;

    // Even if activeTabByBook points to General, inactive class count follows globalTabKey (EVAL_1)
    const activeTabByBook = { ...ws.activeTabByBook, [cls1.id]: generalTab.id };
    const countOnGeneralActive = getActiveTabPendingCountForBook(cls1, activeTabByBook, ws.rubrics, {
      isCurrentActiveClass: true,
      globalTabKey: 'EVAL_1',
    });
    const countOnEval1Inactive = getActiveTabPendingCountForBook(cls1, activeTabByBook, ws.rubrics, {
      isCurrentActiveClass: false,
      globalTabKey: 'EVAL_1',
    });
    const directEval1Count = getActiveTabPendingCountForBook(
      cls1,
      { [cls1.id]: eval1Tab.id },
      ws.rubrics
    );

    expect(countOnGeneralActive).toBe(0);
    expect(countOnEval1Inactive).toBe(directEval1Count);
    expect(ensureFixedTabsForBook(cls1).tabs.slice(0, 4).map((t) => t.fixedKey)).toEqual([
      'GENERAL',
      'EVAL_1',
      'EVAL_2',
      'EVAL_3',
    ]);
  });
});
