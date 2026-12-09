import type { ColumnEntity, FolderEntity, TabEntity } from '../types/gradebook';

export type TopLevelItem =
  | { kind: 'COL'; col: ColumnEntity }
  | {
      kind: 'FOLDER';
      folder: FolderEntity;
      /** Direct child columns of this folder (kept for backward compatibility) */
      childCols: ColumnEntity[];
      /** Ordered direct children (both columns and nested subfolders, interleaved by orderIndex) */
      children: TopLevelItem[];
    };

export type FolderDirectChild =
  | { kind: 'COL'; col: ColumnEntity }
  | { kind: 'FOLDER'; folder: FolderEntity };

export interface DragItemPayload {
  kind: 'COL' | 'FOLDER';
  id: string;
}

export interface DropTargetPayload {
  kind: 'COL' | 'FOLDER' | 'END_OUTSIDE' | 'START_OUTSIDE';
  id?: string;
  position?: 'BEFORE' | 'AFTER' | 'INSIDE';
}

/**
 * Resolves a folder's valid, acyclic parent folder ID within `tab` (or `null` if top-level).
 */
export function getValidParentFolderId(tab: TabEntity, folderId: string): string | null {
  const folderMap = new Map(tab.folders.map((f) => [f.id, f] as const));
  const folder = folderMap.get(folderId);
  if (!folder?.parentFolderId || folder.parentFolderId === folderId) return null;
  if (!folderMap.has(folder.parentFolderId)) return null;

  // Cycle guard
  const seen = new Set<string>([folderId]);
  let cur: string | null = folder.parentFolderId;
  while (cur) {
    if (seen.has(cur)) return null;
    seen.add(cur);
    const parent = folderMap.get(cur);
    cur = parent?.parentFolderId && folderMap.has(parent.parentFolderId) ? parent.parentFolderId : null;
  }
  return folder.parentFolderId;
}

/**
 * Returns ancestor folders from outermost root down to immediate parent (excluding `folderId` itself).
 */
export function getFolderAncestors(tab: TabEntity, folderId: string): FolderEntity[] {
  const folderMap = new Map(tab.folders.map((f) => [f.id, f] as const));
  const ancestors: FolderEntity[] = [];
  const seen = new Set<string>([folderId]);
  let cur = getValidParentFolderId(tab, folderId);
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const parent = folderMap.get(cur);
    if (!parent) break;
    ancestors.unshift(parent);
    cur = getValidParentFolderId(tab, cur);
  }
  return ancestors;
}

/**
 * Returns the set of all descendant folder IDs nested inside `folderId` (excluding `folderId`).
 */
export function getFolderDescendantIds(tab: TabEntity, folderId: string): Set<string> {
  const result = new Set<string>();
  const childrenByParent = new Map<string, string[]>();
  for (const f of tab.folders) {
    const pid = getValidParentFolderId(tab, f.id);
    if (pid) {
      const list = childrenByParent.get(pid) ?? [];
      list.push(f.id);
      childrenByParent.set(pid, list);
    }
  }
  const stack = [...(childrenByParent.get(folderId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === folderId || result.has(cur)) continue;
    result.add(cur);
    for (const next of childrenByParent.get(cur) ?? []) {
      stack.push(next);
    }
  }
  return result;
}

/**
 * True when `candidateId` is nested anywhere inside `ancestorId` (or equal to `ancestorId`).
 */
export function isFolderDescendantOf(
  tab: TabEntity,
  candidateId: string,
  ancestorId: string
): boolean {
  if (candidateId === ancestorId) return true;
  return getFolderDescendantIds(tab, ancestorId).has(candidateId);
}

/**
 * 0-based nesting depth of a folder (0 = root folder, 1 = subfolder inside root, etc.).
 */
export function getFolderDepth(tab: TabEntity, folderId: string): number {
  return getFolderAncestors(tab, folderId).length;
}

/**
 * Maximum folder canopy depth present in a tab (0 = no folders, 1 = only root folders,
 * 2 = folder inside folder, etc.). Counts only visible levels when `onlyVisible` is true.
 */
export function getMaxFolderDepth(tab: TabEntity, onlyVisible = false): number {
  if (tab.folders.length === 0) return 0;
  let max = 0;
  for (const f of tab.folders) {
    const ancestors = getFolderAncestors(tab, f.id);
    if (onlyVisible && ancestors.some((a) => a.isCollapsed)) continue;
    const level = ancestors.length + 1;
    if (level > max) max = level;
  }
  return max;
}

/**
 * Breadcrumb path label for dropdowns/pickers, e.g. "Libreta › Plickers".
 */
export function getFolderHierarchyLabel(tab: TabEntity, folderId: string): string {
  const folder = tab.folders.find((f) => f.id === folderId);
  if (!folder) return '';
  const ancestors = getFolderAncestors(tab, folderId);
  return [...ancestors.map((a) => a.title), folder.title].join(' › ');
}

/**
 * Returns direct children (columns and subfolders) of `folderId`, sorted by `orderIndex`.
 */
export function getFolderDirectChildren(tab: TabEntity, folderId: string): FolderDirectChild[] {
  const directCols: FolderDirectChild[] = tab.columns
    .filter((c) => c.folderId === folderId)
    .map((col) => ({ kind: 'COL', col }));
  const directFolders: FolderDirectChild[] = tab.folders
    .filter((f) => getValidParentFolderId(tab, f.id) === folderId)
    .map((folder) => ({ kind: 'FOLDER', folder }));
  return [...directCols, ...directFolders].sort((a, b) => {
    const ao = a.kind === 'COL' ? a.col.orderIndex : a.folder.orderIndex;
    const bo = b.kind === 'COL' ? b.col.orderIndex : b.folder.orderIndex;
    if (ao !== bo) return ao - bo;
    // Deterministic tie-breaker: columns before subfolders if orderIndex happens to match
    if (a.kind !== b.kind) return a.kind === 'COL' ? -1 : 1;
    return 0;
  });
}

/**
 * Returns all columns nested anywhere inside `folderId` (direct + all descendant subfolders)
 * in visual depth-first order.
 */
export function getFolderAllDescendantColumns(tab: TabEntity, folderId: string): ColumnEntity[] {
  const out: ColumnEntity[] = [];
  const visited = new Set<string>();
  const walk = (fid: string) => {
    if (visited.has(fid)) return;
    visited.add(fid);
    for (const child of getFolderDirectChildren(tab, fid)) {
      if (child.kind === 'COL') out.push(child.col);
      else walk(child.folder.id);
    }
  };
  walk(folderId);
  return out;
}

/**
 * Returns all folders in visual depth-first order with depth & breadcrumb label,
 * optionally excluding a folder and its entire subtree (useful for parent-folder selectors).
 */
export function getOrderedFolderOptions(
  tab: TabEntity,
  excludeSubtreeOfId?: string
): Array<{ folder: FolderEntity; depth: number; label: string }> {
  const excluded = new Set<string>();
  if (excludeSubtreeOfId) {
    excluded.add(excludeSubtreeOfId);
    for (const d of getFolderDescendantIds(tab, excludeSubtreeOfId)) {
      excluded.add(d);
    }
  }

  const out: Array<{ folder: FolderEntity; depth: number; label: string }> = [];
  const walk = (items: TopLevelItem[], depth: number, prefix: string[]) => {
    for (const item of items) {
      if (item.kind !== 'FOLDER') continue;
      if (excluded.has(item.folder.id)) continue;
      const trail = [...prefix, item.folder.title];
      out.push({
        folder: item.folder,
        depth,
        label: trail.join(' › '),
      });
      walk(item.children, depth + 1, trail);
    }
  };
  walk(getTabDisplayOrder(tab), 0, []);
  return out;
}

/**
 * Computes a clean, deduplicated canonical top-level order of ROOT folder IDs and
 * standalone (folderId === null) column IDs. Backward-compatible with tabs that
 * were created before `itemOrder` or `parentFolderId` existed.
 */
export function getCanonicalItemOrder(tab: TabEntity): string[] {
  const folderIds = new Set(tab.folders.map((f) => f.id));
  const rootFolderIds = new Set(
    tab.folders.filter((f) => getValidParentFolderId(tab, f.id) === null).map((f) => f.id)
  );
  const looseColIds = new Set(
    tab.columns.filter((c) => !c.folderId || !folderIds.has(c.folderId)).map((c) => c.id)
  );
  const validTopLevel = new Set<string>([...rootFolderIds, ...looseColIds]);

  const getRootAncestorId = (fid: string): string => {
    const ancestors = getFolderAncestors(tab, fid);
    return ancestors.length > 0 ? ancestors[0].id : fid;
  };

  const seen = new Set<string>();
  const order: string[] = [];

  if (tab.itemOrder && tab.itemOrder.length > 0) {
    for (const id of tab.itemOrder) {
      if (validTopLevel.has(id) && !seen.has(id)) {
        seen.add(id);
        order.push(id);
      }
    }
  }

  // Fill any missing items deterministically from column orderIndex, then root folder orderIndex
  const sortedCols = [...tab.columns].sort((a, b) => a.orderIndex - b.orderIndex);
  for (const col of sortedCols) {
    const topId =
      col.folderId && folderIds.has(col.folderId) ? getRootAncestorId(col.folderId) : col.id;
    if (validTopLevel.has(topId) && !seen.has(topId)) {
      seen.add(topId);
      order.push(topId);
    }
  }

  const sortedRootFolders = tab.folders
    .filter((f) => rootFolderIds.has(f.id))
    .sort((a, b) => a.orderIndex - b.orderIndex);
  for (const f of sortedRootFolders) {
    if (!seen.has(f.id)) {
      seen.add(f.id);
      order.push(f.id);
    }
  }

  return order;
}

/**
 * Returns the ordered recursive visual structure of a tab: standalone columns
 * interleaved with folder trees (including nested subfolders and empty folders).
 */
export function getTabDisplayOrder(tab: TabEntity): TopLevelItem[] {
  const order = getCanonicalItemOrder(tab);
  const folderMap = new Map(tab.folders.map((f) => [f.id, f]));
  const colMap = new Map(tab.columns.map((c) => [c.id, c]));

  const buildFolderItem = (folder: FolderEntity, visited: Set<string>): TopLevelItem => {
    const directChildren = getFolderDirectChildren(tab, folder.id);
    const childCols: ColumnEntity[] = [];
    const children: TopLevelItem[] = [];

    for (const ch of directChildren) {
      if (ch.kind === 'COL') {
        childCols.push(ch.col);
        children.push({ kind: 'COL', col: ch.col });
      } else if (!visited.has(ch.folder.id)) {
        const nextVisited = new Set(visited);
        nextVisited.add(ch.folder.id);
        children.push(buildFolderItem(ch.folder, nextVisited));
      }
    }

    return {
      kind: 'FOLDER',
      folder,
      childCols,
      children,
    };
  };

  const result: TopLevelItem[] = [];
  for (const id of order) {
    const folder = folderMap.get(id);
    if (folder) {
      result.push(buildFolderItem(folder, new Set([folder.id])));
      continue;
    }
    const col = colMap.get(id);
    if (col) {
      result.push({ kind: 'COL', col });
    }
  }
  return result;
}

/**
 * Re-synchronizes folder.orderIndex, column.orderIndex, and tab.itemOrder recursively
 * using a unified visual depth-first sequence so mixed siblings (columns + subfolders)
 * inside any folder preserve their exact left-to-right order.
 */
export function syncTabOrderIndices(tab: TabEntity, desiredItemOrder?: string[]): TabEntity {
  const baseTab = desiredItemOrder ? { ...tab, itemOrder: desiredItemOrder } : tab;
  const order = getCanonicalItemOrder(baseTab);
  const folderMap = new Map(baseTab.folders.map((f) => [f.id, f]));
  const colMap = new Map(baseTab.columns.map((c) => [c.id, c]));

  const nextFolders: FolderEntity[] = [];
  const nextColumns: ColumnEntity[] = [];
  let seq = 0;

  const emitFolder = (folder: FolderEntity, parentId: string | null, visited: Set<string>) => {
    const cleanFolder: FolderEntity = { ...folder, orderIndex: seq++ };
    if (parentId) {
      cleanFolder.parentFolderId = parentId;
    } else {
      delete cleanFolder.parentFolderId;
    }
    nextFolders.push(cleanFolder);

    const directChildren = getFolderDirectChildren(baseTab, folder.id);
    for (const ch of directChildren) {
      if (ch.kind === 'COL') {
        nextColumns.push({ ...ch.col, folderId: folder.id, orderIndex: seq++ });
      } else if (!visited.has(ch.folder.id)) {
        const nextVisited = new Set(visited);
        nextVisited.add(ch.folder.id);
        emitFolder(ch.folder, folder.id, nextVisited);
      }
    }
  };

  for (const id of order) {
    const f = folderMap.get(id);
    if (f) {
      emitFolder(f, null, new Set([f.id]));
      continue;
    }
    const c = colMap.get(id);
    if (c) {
      nextColumns.push({ ...c, folderId: null, orderIndex: seq++ });
    }
  }

  return {
    ...baseTab,
    folders: nextFolders,
    columns: nextColumns,
    itemOrder: order,
  };
}

/**
 * Helper to insert a dragged item (folder or column) among the direct mixed siblings
 * of `parentFolderId` before/after `targetSiblingId` (or at the end if `targetSiblingId` is null).
 */
function placeItemInFolderSiblings(
  tab: TabEntity,
  drag: DragItemPayload,
  parentFolderId: string,
  targetSiblingId: string | null,
  position: 'BEFORE' | 'AFTER'
): TabEntity {
  const existingSiblings = getFolderDirectChildren(tab, parentFolderId).filter((ch) =>
    ch.kind === 'COL'
      ? !(drag.kind === 'COL' && ch.col.id === drag.id)
      : !(drag.kind === 'FOLDER' && ch.folder.id === drag.id)
  );

  const draggedEntry: FolderDirectChild | null =
    drag.kind === 'COL'
      ? (() => {
          const c = tab.columns.find((x) => x.id === drag.id);
          return c ? { kind: 'COL', col: { ...c, folderId: parentFolderId } } : null;
        })()
      : (() => {
          const f = tab.folders.find((x) => x.id === drag.id);
          return f ? { kind: 'FOLDER', folder: { ...f, parentFolderId } } : null;
        })();

  if (!draggedEntry) return tab;

  const targetIdx = targetSiblingId
    ? existingSiblings.findIndex((ch) =>
        ch.kind === 'COL' ? ch.col.id === targetSiblingId : ch.folder.id === targetSiblingId
      )
    : -1;
  const insertAt =
    targetIdx < 0 ? existingSiblings.length : position === 'AFTER' ? targetIdx + 1 : targetIdx;

  existingSiblings.splice(insertAt, 0, draggedEntry);

  const rankMap = new Map<string, number>();
  existingSiblings.forEach((ch, idx) => {
    rankMap.set(ch.kind === 'COL' ? ch.col.id : ch.folder.id, idx);
  });

  const nextFolders = tab.folders.map((f) => {
    if (drag.kind === 'FOLDER' && f.id === drag.id) {
      return { ...f, parentFolderId, orderIndex: rankMap.get(f.id) ?? 0 };
    }
    if (getValidParentFolderId(tab, f.id) === parentFolderId && rankMap.has(f.id)) {
      return { ...f, orderIndex: rankMap.get(f.id)! };
    }
    return f;
  });

  const nextCols = tab.columns.map((c) => {
    if (drag.kind === 'COL' && c.id === drag.id) {
      return { ...c, folderId: parentFolderId, orderIndex: rankMap.get(c.id) ?? 0 };
    }
    if (c.folderId === parentFolderId && rankMap.has(c.id)) {
      return { ...c, orderIndex: rankMap.get(c.id)! };
    }
    return c;
  });

  const nextOrder = getCanonicalItemOrder(tab).filter((x) => x !== drag.id);
  return syncTabOrderIndices({ ...tab, folders: nextFolders, columns: nextCols }, nextOrder);
}

/**
 * Moves ANY column or folder to ANY target position in the tab, including nesting
 * folders inside other folders (with full cycle protection) and unnesting them back out:
 * - Folder onto Folder ('INSIDE') -> nests folder inside target folder
 * - Folder onto Folder ('BEFORE' | 'AFTER') -> places folder beside target (same parent as target)
 * - Folder onto standalone Column -> pulls folder to top-level before/after target column
 * - Folder onto foldered Column -> nests folder inside target's folder before/after target column
 * - Folder onto 'START_OUTSIDE' / 'END_OUTSIDE' -> pulls folder to top-level start/end
 * - Column onto Folder ('INSIDE') -> puts column inside that folder
 * - Column onto Folder ('BEFORE' | 'AFTER') -> places column beside folder (in folder's parent or standalone)
 * - Column onto standalone Column -> pulls column out to top-level before/after target
 * - Column onto foldered Column -> moves column into target's folder before/after target
 */
export function moveItemInTab(
  tab: TabEntity,
  drag: DragItemPayload,
  target: DropTargetPayload
): TabEntity {
  const folderIds = new Set(tab.folders.map((f) => f.id));
  const itemOrder = getCanonicalItemOrder(tab);

  const insertInArray = (arr: string[], itemId: string, targetId: string, pos: 'BEFORE' | 'AFTER') => {
    const filtered = arr.filter((x) => x !== itemId);
    const idx = filtered.indexOf(targetId);
    if (idx < 0) return [...filtered, itemId];
    const insertAt = pos === 'AFTER' ? idx + 1 : idx;
    filtered.splice(insertAt, 0, itemId);
    return filtered;
  };

  const makeFolderRoot = (folders: FolderEntity[], folderId: string): FolderEntity[] =>
    folders.map((f) => {
      if (f.id !== folderId) return f;
      const next = { ...f };
      delete next.parentFolderId;
      return next;
    });

  // CASE 1: Dragging a FOLDER
  if (drag.kind === 'FOLDER') {
    if (!folderIds.has(drag.id)) return tab;

    if (target.kind === 'END_OUTSIDE') {
      const nextFolders = makeFolderRoot(tab.folders, drag.id);
      const nextOrder = [...itemOrder.filter((x) => x !== drag.id), drag.id];
      return syncTabOrderIndices({ ...tab, folders: nextFolders }, nextOrder);
    }
    if (target.kind === 'START_OUTSIDE') {
      const nextFolders = makeFolderRoot(tab.folders, drag.id);
      const nextOrder = [drag.id, ...itemOrder.filter((x) => x !== drag.id)];
      return syncTabOrderIndices({ ...tab, folders: nextFolders }, nextOrder);
    }

    // 1A: Dropping Folder onto another FOLDER
    if (target.kind === 'FOLDER' && target.id && folderIds.has(target.id)) {
      if (target.id === drag.id) return tab;
      // Prevent cycles: cannot drop a folder inside or beside its own descendant!
      if (isFolderDescendantOf(tab, target.id, drag.id)) return tab;

      if (target.position === 'INSIDE') {
        return placeItemInFolderSiblings(tab, drag, target.id, null, 'AFTER');
      }

      const targetParentId = getValidParentFolderId(tab, target.id);
      if (targetParentId) {
        // Target is a subfolder -> place dragged folder inside target's parent before/after target
        const siblings = getFolderDirectChildren(tab, targetParentId);
        const dragIdx = siblings.findIndex((ch) => ch.kind === 'FOLDER' && ch.folder.id === drag.id);
        const tgtIdx = siblings.findIndex((ch) => ch.kind === 'FOLDER' && ch.folder.id === target.id);
        const pos: 'BEFORE' | 'AFTER' =
          target.position === 'BEFORE' || target.position === 'AFTER'
            ? target.position
            : dragIdx >= 0 && dragIdx < tgtIdx
              ? 'AFTER'
              : 'BEFORE';
        return placeItemInFolderSiblings(tab, drag, targetParentId, target.id, pos);
      }

      // Target is a top-level folder -> pull dragged folder to top level before/after target
      const nextFolders = makeFolderRoot(tab.folders, drag.id);
      const fromIdx = itemOrder.indexOf(drag.id);
      const toIdx = itemOrder.indexOf(target.id);
      const pos: 'BEFORE' | 'AFTER' =
        target.position === 'BEFORE' || target.position === 'AFTER'
          ? target.position
          : fromIdx >= 0 && fromIdx < toIdx
            ? 'AFTER'
            : 'BEFORE';
      const nextOrder = insertInArray(itemOrder, drag.id, target.id, pos);
      return syncTabOrderIndices({ ...tab, folders: nextFolders }, nextOrder);
    }

    // 1B: Dropping Folder onto a COLUMN
    if (target.kind === 'COL' && target.id) {
      const targetCol = tab.columns.find((c) => c.id === target.id);
      if (!targetCol) return tab;

      const targetColFolderId =
        targetCol.folderId && folderIds.has(targetCol.folderId) ? targetCol.folderId : null;

      if (targetColFolderId) {
        // Target column is inside a folder -> nest dragged folder inside that folder beside targetCol (unless cyclic)
        if (targetColFolderId === drag.id || isFolderDescendantOf(tab, targetColFolderId, drag.id)) {
          return tab;
        }
        const siblings = getFolderDirectChildren(tab, targetColFolderId);
        const dragIdx = siblings.findIndex((ch) => ch.kind === 'FOLDER' && ch.folder.id === drag.id);
        const tgtIdx = siblings.findIndex((ch) => ch.kind === 'COL' && ch.col.id === targetCol.id);
        const pos: 'BEFORE' | 'AFTER' =
          target.position === 'BEFORE' || target.position === 'AFTER'
            ? target.position
            : dragIdx >= 0 && dragIdx < tgtIdx
              ? 'AFTER'
              : 'BEFORE';
        return placeItemInFolderSiblings(tab, drag, targetColFolderId, targetCol.id, pos);
      }

      // Target column is standalone -> pull dragged folder to top level before/after targetCol
      const nextFolders = makeFolderRoot(tab.folders, drag.id);
      const fromIdx = itemOrder.indexOf(drag.id);
      const toIdx = itemOrder.indexOf(targetCol.id);
      const pos: 'BEFORE' | 'AFTER' =
        target.position === 'BEFORE' || target.position === 'AFTER'
          ? target.position
          : fromIdx >= 0 && fromIdx < toIdx
            ? 'AFTER'
            : 'BEFORE';
      const nextOrder = insertInArray(itemOrder, drag.id, targetCol.id, pos);
      return syncTabOrderIndices({ ...tab, folders: nextFolders }, nextOrder);
    }

    return tab;
  }

  // CASE 2: Dragging a COLUMN
  const draggedCol = tab.columns.find((c) => c.id === drag.id);
  if (!draggedCol) return tab;

  // 2A: Pull out of folder to start or end
  if (target.kind === 'END_OUTSIDE') {
    const nextCols = tab.columns.map((c) => (c.id === drag.id ? { ...c, folderId: null } : c));
    const nextOrder = [...itemOrder.filter((x) => x !== drag.id), drag.id];
    return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
  }
  if (target.kind === 'START_OUTSIDE') {
    const nextCols = tab.columns.map((c) => (c.id === drag.id ? { ...c, folderId: null } : c));
    const nextOrder = [drag.id, ...itemOrder.filter((x) => x !== drag.id)];
    return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
  }

  // 2B: Dropping Column onto a FOLDER
  if (target.kind === 'FOLDER' && target.id && folderIds.has(target.id)) {
    const pos = target.position ?? 'INSIDE';
    if (pos === 'INSIDE') {
      return placeItemInFolderSiblings(tab, drag, target.id, null, 'AFTER');
    }

    const targetParentId = getValidParentFolderId(tab, target.id);
    if (targetParentId) {
      // Dropping BEFORE/AFTER a nested subfolder places the column inside the parent folder beside that subfolder
      return placeItemInFolderSiblings(tab, drag, targetParentId, target.id, pos);
    }

    // Drop BEFORE or AFTER a root folder -> make column standalone outside the folder!
    const nextCols = tab.columns.map((c) => (c.id === drag.id ? { ...c, folderId: null } : c));
    const nextOrder = insertInArray(itemOrder, drag.id, target.id, pos);
    return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
  }

  // 2C: Dropping Column onto another COLUMN
  if (target.kind === 'COL' && target.id && target.id !== drag.id) {
    const targetCol = tab.columns.find((c) => c.id === target.id);
    if (!targetCol) return tab;

    const targetFolderId =
      targetCol.folderId && folderIds.has(targetCol.folderId) ? targetCol.folderId : null;

    if (targetFolderId === null) {
      // Target is a standalone column -> dragged column becomes standalone
      const nextCols = tab.columns.map((c) => (c.id === drag.id ? { ...c, folderId: null } : c));
      const fromIdx = itemOrder.indexOf(drag.id);
      const toIdx = itemOrder.indexOf(targetCol.id);
      const pos: 'BEFORE' | 'AFTER' =
        target.position === 'BEFORE' || target.position === 'AFTER'
          ? target.position
          : fromIdx >= 0 && fromIdx < toIdx
            ? 'AFTER'
            : 'BEFORE';

      const nextOrder = insertInArray(itemOrder, drag.id, targetCol.id, pos);
      return syncTabOrderIndices({ ...tab, columns: nextCols }, nextOrder);
    }

    // Target is inside a folder -> insert dragged column inside that folder before/after targetCol
    const siblings = getFolderDirectChildren(tab, targetFolderId);
    const oldIndexInFolder = siblings.findIndex((ch) => ch.kind === 'COL' && ch.col.id === drag.id);
    const targetIndexInAll = siblings.findIndex(
      (ch) => ch.kind === 'COL' && ch.col.id === targetCol.id
    );
    const pos: 'BEFORE' | 'AFTER' =
      target.position === 'BEFORE' || target.position === 'AFTER'
        ? target.position
        : oldIndexInFolder >= 0 && oldIndexInFolder < targetIndexInAll
          ? 'AFTER'
          : 'BEFORE';
    return placeItemInFolderSiblings(tab, drag, targetFolderId, targetCol.id, pos);
  }

  return tab;
}

/**
 * Moves a column one step left or right. If the column is at the edge of a folder,
 * stepping past the boundary cleanly pulls it OUT of the folder right beside it!
 */
export function stepColumnHorizontally(
  tab: TabEntity,
  colId: string,
  dir: 'LEFT' | 'RIGHT'
): TabEntity {
  const col = tab.columns.find((c) => c.id === colId);
  if (!col) return tab;

  const folderIds = new Set(tab.folders.map((f) => f.id));
  const itemOrder = getCanonicalItemOrder(tab);

  if (col.folderId && folderIds.has(col.folderId)) {
    const siblings = getFolderDirectChildren(tab, col.folderId);
    const idx = siblings.findIndex((ch) => ch.kind === 'COL' && ch.col.id === colId);
    if (idx < 0) return tab;

    if (dir === 'LEFT') {
      if (idx > 0) {
        const prev = siblings[idx - 1];
        return moveItemInTab(
          tab,
          { kind: 'COL', id: colId },
          prev.kind === 'COL'
            ? { kind: 'COL', id: prev.col.id, position: 'BEFORE' }
            : { kind: 'FOLDER', id: prev.folder.id, position: 'BEFORE' }
        );
      }
      return moveItemInTab(
        tab,
        { kind: 'COL', id: colId },
        { kind: 'FOLDER', id: col.folderId, position: 'BEFORE' }
      );
    }

    if (idx < siblings.length - 1) {
      const next = siblings[idx + 1];
      return moveItemInTab(
        tab,
        { kind: 'COL', id: colId },
        next.kind === 'COL'
          ? { kind: 'COL', id: next.col.id, position: 'AFTER' }
          : { kind: 'FOLDER', id: next.folder.id, position: 'AFTER' }
      );
    }
    return moveItemInTab(
      tab,
      { kind: 'COL', id: colId },
      { kind: 'FOLDER', id: col.folderId, position: 'AFTER' }
    );
  }

  // Standalone column in itemOrder
  const idx = itemOrder.indexOf(colId);
  if (idx < 0) return tab;
  const targetIdx = dir === 'LEFT' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= itemOrder.length) return tab;

  const nextOrder = [...itemOrder];
  [nextOrder[idx], nextOrder[targetIdx]] = [nextOrder[targetIdx], nextOrder[idx]];
  return syncTabOrderIndices(tab, nextOrder);
}

/**
 * Moves a folder one step left or right within its current level (top-level or parent folder).
 * If a subfolder steps past its parent's edge, it steps out right beside its parent!
 */
export function stepFolderHorizontally(
  tab: TabEntity,
  folderId: string,
  dir: 'LEFT' | 'RIGHT'
): TabEntity {
  const parentId = getValidParentFolderId(tab, folderId);
  if (parentId) {
    const siblings = getFolderDirectChildren(tab, parentId);
    const idx = siblings.findIndex((ch) => ch.kind === 'FOLDER' && ch.folder.id === folderId);
    if (idx < 0) return tab;

    if (dir === 'LEFT') {
      if (idx > 0) {
        const prev = siblings[idx - 1];
        return moveItemInTab(
          tab,
          { kind: 'FOLDER', id: folderId },
          prev.kind === 'COL'
            ? { kind: 'COL', id: prev.col.id, position: 'BEFORE' }
            : { kind: 'FOLDER', id: prev.folder.id, position: 'BEFORE' }
        );
      }
      return moveItemInTab(
        tab,
        { kind: 'FOLDER', id: folderId },
        { kind: 'FOLDER', id: parentId, position: 'BEFORE' }
      );
    }

    if (idx < siblings.length - 1) {
      const next = siblings[idx + 1];
      return moveItemInTab(
        tab,
        { kind: 'FOLDER', id: folderId },
        next.kind === 'COL'
          ? { kind: 'COL', id: next.col.id, position: 'AFTER' }
          : { kind: 'FOLDER', id: next.folder.id, position: 'AFTER' }
      );
    }
    return moveItemInTab(
      tab,
      { kind: 'FOLDER', id: folderId },
      { kind: 'FOLDER', id: parentId, position: 'AFTER' }
    );
  }

  const itemOrder = getCanonicalItemOrder(tab);
  const idx = itemOrder.indexOf(folderId);
  if (idx < 0) return tab;
  const targetIdx = dir === 'LEFT' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= itemOrder.length) return tab;

  const nextOrder = [...itemOrder];
  [nextOrder[idx], nextOrder[targetIdx]] = [nextOrder[targetIdx], nextOrder[idx]];
  return syncTabOrderIndices(tab, nextOrder);
}
