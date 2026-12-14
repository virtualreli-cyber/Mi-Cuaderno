import { ensureFixedTabsForBook } from './fixedTabs';
import { makeId } from './gradeMath';
import type {
  ClassBook,
  ColumnEntity,
  FolderEntity,
  TabEntity,
} from '../types/gradebook';

function remapWeights(
  weights: Record<string, number> | undefined,
  idMap: Map<string, string>
): Record<string, number> {
  if (!weights) return {};
  return Object.fromEntries(
    Object.entries(weights).map(([k, v]) => [idMap.get(k) ?? k, v])
  );
}

export function cloneTabsWithRemappedIds(sourceTabs: TabEntity[]): TabEntity[] {
  const folderMap = new Map<string, string>();
  const colMap = new Map<string, string>();

  for (const tab of sourceTabs) {
    for (const f of tab.folders) folderMap.set(f.id, makeId('fld'));
    for (const c of tab.columns) colMap.set(c.id, makeId('col'));
  }

  const combinedMap = new Map<string, string>([...folderMap, ...colMap]);

  return sourceTabs.map((tab) => {
    const { fixedKey: _fixedKey, ...tabWithoutFixed } = tab;
    return {
    ...tabWithoutFixed,
    id: makeId('tab'),
    itemOrder: tab.itemOrder
      ? tab.itemOrder.map((id) => combinedMap.get(id) ?? id)
      : undefined,
    folders: tab.folders.map((f) => {
      const remappedParent = f.parentFolderId ? (folderMap.get(f.parentFolderId) ?? undefined) : undefined;
      return {
        ...f,
        id: folderMap.get(f.id)!,
        ...(remappedParent ? { parentFolderId: remappedParent } : { parentFolderId: undefined }),
        columnWeights: f.columnWeights ? remapWeights(f.columnWeights, combinedMap) : undefined,
      };
    }),
    columns: tab.columns.map((c) => ({
      ...c,
      id: colMap.get(c.id)!,
      folderId: c.folderId ? (folderMap.get(c.folderId) ?? null) : null,
      educamos: undefined,
      averageConfig: c.averageConfig
        ? {
            ...c.averageConfig,
            sourceColumnIds: c.averageConfig.sourceColumnIds.map((id) => combinedMap.get(id) ?? id),
            weights: remapWeights(c.averageConfig.weights, combinedMap),
          }
        : undefined,
    })),
    };
  });
}

export function cloneSingleColumn(
  col: ColumnEntity,
  orderIndex: number,
  targetFolderId: string | null = null
): ColumnEntity {
  return {
    ...structuredClone(col),
    id: makeId('col'),
    folderId: targetFolderId,
    orderIndex,
    educamos: undefined,
  };
}

export function cloneColumnBatch(
  cols: ColumnEntity[],
  startOrderIndex: number,
  targetFolderId: string | null = null
): ColumnEntity[] {
  const colMap = new Map<string, string>();
  for (const col of cols) {
    colMap.set(col.id, makeId('col'));
  }

  return cols.map((col, idx) => ({
    ...structuredClone(col),
    id: colMap.get(col.id)!,
    folderId: targetFolderId,
    orderIndex: startOrderIndex + idx,
    educamos: undefined,
    averageConfig: col.averageConfig
      ? {
          ...col.averageConfig,
          sourceColumnIds: col.averageConfig.sourceColumnIds.map((id) => colMap.get(id) ?? id),
          weights: remapWeights(col.averageConfig.weights, colMap),
        }
      : undefined,
  }));
}

export function cloneFolderWithColumns(
  folder: FolderEntity,
  childCols: ColumnEntity[],
  folderOrderIndex: number,
  startColOrderIndex: number
): { folder: FolderEntity; columns: ColumnEntity[] } {
  const newFolderId = makeId('fld');
  const colMap = new Map<string, string>();
  const sortedChildren = [...childCols].sort((a, b) => a.orderIndex - b.orderIndex);
  for (const c of sortedChildren) {
    colMap.set(c.id, makeId('col'));
  }

  const clonedFolder: FolderEntity = {
    ...structuredClone(folder),
    id: newFolderId,
    orderIndex: folderOrderIndex,
    columnWeights: folder.columnWeights ? remapWeights(folder.columnWeights, colMap) : undefined,
  };

  const clonedCols: ColumnEntity[] = sortedChildren.map((c, idx) => ({
    ...structuredClone(c),
    id: colMap.get(c.id)!,
    folderId: newFolderId,
    orderIndex: startColOrderIndex + idx,
    educamos: undefined,
    averageConfig: c.averageConfig
      ? {
          ...c.averageConfig,
          sourceColumnIds: c.averageConfig.sourceColumnIds.map((id) => colMap.get(id) ?? id),
          weights: remapWeights(c.averageConfig.weights, colMap),
        }
      : undefined,
  }));

  return { folder: clonedFolder, columns: clonedCols };
}

/**
 * Recursively clones a folder along with all nested subfolders and all columns inside
 * its subtree, remapping folder IDs, parentFolderId links, column IDs, columnWeights,
 * and internal AVERAGE references. The cloned root folder becomes a top-level folder
 * (or can be assigned an explicit `targetParentFolderId`).
 */
export function cloneFolderSubtree(
  srcTab: TabEntity,
  rootFolderId: string,
  startFolderOrderIndex: number,
  startColOrderIndex: number,
  targetParentFolderId?: string | null
): { rootFolder: FolderEntity; folders: FolderEntity[]; columns: ColumnEntity[] } {
  const folderById = new Map(srcTab.folders.map((f) => [f.id, f] as const));
  const rootSrc = folderById.get(rootFolderId);
  if (!rootSrc) {
    throw new Error(`Folder ${rootFolderId} not found in source tab`);
  }

  // Collect entire subtree of folders (DFS with cycle protection)
  const subtreeFolders: FolderEntity[] = [];
  const seenFolders = new Set<string>();
  const collectFolders = (fid: string) => {
    if (seenFolders.has(fid)) return;
    const f = folderById.get(fid);
    if (!f) return;
    seenFolders.add(fid);
    subtreeFolders.push(f);
    const children = srcTab.folders
      .filter((sf) => sf.parentFolderId === fid)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    for (const child of children) {
      collectFolders(child.id);
    }
  };
  collectFolders(rootFolderId);

  const subtreeCols = srcTab.columns
    .filter((c) => c.folderId && seenFolders.has(c.folderId))
    .sort((a, b) => a.orderIndex - b.orderIndex);

  const folderMap = new Map<string, string>();
  for (const f of subtreeFolders) folderMap.set(f.id, makeId('fld'));
  const colMap = new Map<string, string>();
  for (const c of subtreeCols) colMap.set(c.id, makeId('col'));
  const combinedMap = new Map<string, string>([...folderMap, ...colMap]);

  const clonedFolders: FolderEntity[] = subtreeFolders.map((f, idx) => {
    const isRoot = f.id === rootFolderId;
    const nextParent = isRoot
      ? targetParentFolderId ?? undefined
      : f.parentFolderId
        ? (folderMap.get(f.parentFolderId) ?? undefined)
        : undefined;
    const base = structuredClone(f);
    delete base.parentFolderId;
    return {
      ...base,
      id: folderMap.get(f.id)!,
      ...(nextParent ? { parentFolderId: nextParent } : {}),
      orderIndex: startFolderOrderIndex + idx,
      columnWeights: f.columnWeights ? remapWeights(f.columnWeights, combinedMap) : undefined,
    };
  });

  const clonedCols: ColumnEntity[] = subtreeCols.map((c, idx) => ({
    ...structuredClone(c),
    id: colMap.get(c.id)!,
    folderId: c.folderId ? (folderMap.get(c.folderId) ?? null) : null,
    orderIndex: startColOrderIndex + idx,
    educamos: undefined,
    averageConfig: c.averageConfig
      ? {
          ...c.averageConfig,
          sourceColumnIds: c.averageConfig.sourceColumnIds.map((id) => combinedMap.get(id) ?? id),
          weights: remapWeights(c.averageConfig.weights, combinedMap),
        }
      : undefined,
  }));

  return {
    rootFolder: clonedFolders[0],
    folders: clonedFolders,
    columns: clonedCols,
  };
}

export function cloneTabEntity(tab: TabEntity, orderIndex: number): TabEntity {
  const [cloned] = cloneTabsWithRemappedIds([tab]);
  return {
    ...cloned,
    orderIndex,
  };
}

export function cloneFolderEntity(folder: FolderEntity, orderIndex: number): FolderEntity {
  return {
    ...structuredClone(folder),
    id: makeId('fld'),
    orderIndex,
  };
}

export function createClassBookFromTemplate(
  template: ClassBook,
  name: string,
  subject: string,
  color: string
): ClassBook {
  const clonedTabs = cloneTabsWithRemappedIds(template.tabs);
  return ensureFixedTabsForBook({
    id: makeId('cls'),
    name: name.trim() || template.name,
    subject: subject.trim() || template.subject,
    year: '2026-2027',
    color: color || template.color,
    passThreshold: template.passThreshold,
    sortMode: template.sortMode,
    isTemplate: false,
    tabs: clonedTabs,
    students: [],
    cells: {},
  });
}
