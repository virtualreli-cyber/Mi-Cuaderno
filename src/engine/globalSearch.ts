import { resolveStudentTags } from '../constants/studentTags';
import { getStudentActiveGroup } from './gradeMath';
import { compareCoursesAscending } from './pendingItems';
import type { GradebookWorkspace } from '../types/gradebook';

export type GlobalSearchKind = 'STUDENT' | 'COLUMN' | 'FOLDER' | 'TAB' | 'CLASS';

export type GlobalSearchFilter = 'ALL' | 'STUDENT' | 'COLUMN' | 'FOLDER' | 'CLASS';

export interface GlobalSearchItem {
  id: string;
  kind: GlobalSearchKind;
  bookId: string;
  bookName: string;
  bookColor: string;
  school: string;
  tabId: string;
  tabTitle?: string;
  folderId?: string | null;
  folderTitle?: string | null;
  columnId?: string;
  studentId?: string;
  title: string;
  subtitle: string;
  snippet?: string;
  badge: string;
  /** Pre-normalized text for multi-token matching */
  searchTitleNorm: string;
  searchAllNorm: string;
}

export function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function buildGlobalSearchIndex(
  workspace: Pick<GradebookWorkspace, 'classes' | 'activeTabByBook' | 'settings'>
): GlobalSearchItem[] {
  const items: GlobalSearchItem[] = [];
  const nameFormat = workspace.settings?.nameFormat ?? 'LAST_FIRST';

  const sortedClasses = [...(workspace.classes ?? [])]
    .filter((c) => !c.isTemplate)
    .sort((a, b) => compareCoursesAscending(a.name, b.name));

  for (const book of sortedClasses) {
    const school = book.school?.trim() || 'Otras clases';
    const sortedTabs = [...(book.tabs ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
    const preferredTabId =
      workspace.activeTabByBook?.[book.id] &&
      sortedTabs.some((t) => t.id === workspace.activeTabByBook[book.id])
        ? workspace.activeTabByBook[book.id]
        : (sortedTabs[0]?.id ?? '');

    // 1. Class entry
    const classMetaParts = [book.subject, school, book.tutor ? `Tutor: ${book.tutor}` : '', book.year]
      .filter(Boolean)
      .join(' · ');
    const classTitleNorm = normalizeSearchText(book.name);
    const classAllNorm = normalizeSearchText(
      [book.name, book.subject, school, book.tutor ?? '', book.year, book.notes ?? ''].join(' ')
    );
    items.push({
      id: `cls::${book.id}`,
      kind: 'CLASS',
      bookId: book.id,
      bookName: book.name,
      bookColor: book.color,
      school,
      tabId: preferredTabId,
      title: book.name,
      subtitle: classMetaParts || `${book.students.filter((s) => !s.isHidden).length} alumnos`,
      snippet: book.notes?.trim() ? book.notes.trim() : undefined,
      badge: 'Clase',
      searchTitleNorm: classTitleNorm,
      searchAllNorm: classAllNorm,
    });

    // 2. Students in class
    const activeStudents = [...(book.students ?? [])]
      .filter((s) => !s.isHidden)
      .sort(
        (a, b) =>
          a.lastName.localeCompare(b.lastName, 'es') ||
          a.firstName.localeCompare(b.firstName, 'es')
      );

    for (const st of activeStudents) {
      const displayName =
        nameFormat === 'FIRST_LAST'
          ? `${st.firstName} ${st.lastName}`.trim()
          : `${st.lastName}, ${st.firstName}`.trim();
      const groupName = getStudentActiveGroup(st, book);
      const tags = resolveStudentTags(st.tags);
      const tagLabels = tags.map((t) => `${t.label} ${t.shortLabel} ${t.rawKey}`).join(' ');
      const subParts = [book.name, groupName ? `Grupo ${groupName}` : '', school].filter(Boolean);
      const notesClean = st.notes?.trim();

      items.push({
        id: `st::${book.id}::${st.id}`,
        kind: 'STUDENT',
        bookId: book.id,
        bookName: book.name,
        bookColor: book.color,
        school,
        tabId: preferredTabId,
        studentId: st.id,
        title: displayName,
        subtitle: subParts.join(' · '),
        snippet: notesClean || (tags.length > 0 ? tags.map((t) => t.shortLabel).join(' · ') : undefined),
        badge: 'Alumno',
        searchTitleNorm: normalizeSearchText(`${st.firstName} ${st.lastName} ${st.lastName}, ${st.firstName}`),
        searchAllNorm: normalizeSearchText(
          [
            st.firstName,
            st.lastName,
            book.name,
            book.subject,
            school,
            groupName ?? '',
            tagLabels,
            notesClean ?? '',
          ].join(' ')
        ),
      });
    }

    // 3. Tabs, Folders & Columns
    for (const tab of sortedTabs) {
      const tabAllNorm = normalizeSearchText([tab.title, book.name, school].join(' '));
      items.push({
        id: `tab::${book.id}::${tab.id}`,
        kind: 'TAB',
        bookId: book.id,
        bookName: book.name,
        bookColor: book.color,
        school,
        tabId: tab.id,
        tabTitle: tab.title,
        title: tab.title,
        subtitle: `${book.name} · ${school}`,
        badge: tab.isLocked ? 'Evaluación (bloqueada)' : 'Evaluación',
        searchTitleNorm: normalizeSearchText(tab.title),
        searchAllNorm: tabAllNorm,
      });

      const folderMap = new Map(tab.folders.map((f) => [f.id, f]));
      const sortedFolders = [...tab.folders].sort((a, b) => a.orderIndex - b.orderIndex);
      for (const folder of sortedFolders) {
        const childCount = tab.columns.filter((c) => c.folderId === folder.id).length;
        items.push({
          id: `fld::${book.id}::${folder.id}`,
          kind: 'FOLDER',
          bookId: book.id,
          bookName: book.name,
          bookColor: book.color,
          school,
          tabId: tab.id,
          tabTitle: tab.title,
          folderId: folder.id,
          folderTitle: folder.title,
          title: folder.title,
          subtitle: `${book.name} · ${tab.title} · ${childCount} ${
            childCount === 1 ? 'columna' : 'columnas'
          }`,
          badge: 'Carpeta',
          searchTitleNorm: normalizeSearchText(folder.title),
          searchAllNorm: normalizeSearchText(
            [folder.title, tab.title, book.name, school, 'carpeta'].join(' ')
          ),
        });
      }

      const sortedCols = [...tab.columns].sort((a, b) => a.orderIndex - b.orderIndex);
      for (const col of sortedCols) {
        const parentFolder = col.folderId ? folderMap.get(col.folderId) : undefined;
        const typeBadge =
          col.type === 'RUBRIC'
            ? 'Rúbrica'
            : col.type === 'AVERAGE'
              ? 'Media'
              : col.type === 'TEXT'
                ? 'Texto'
                : 'Tarea / Nota';
        const subParts = [
          book.name,
          tab.title,
          parentFolder ? `Carpeta: ${parentFolder.title}` : '',
          col.date ? col.date : '',
        ].filter(Boolean);

        items.push({
          id: `col::${book.id}::${col.id}`,
          kind: 'COLUMN',
          bookId: book.id,
          bookName: book.name,
          bookColor: book.color,
          school,
          tabId: tab.id,
          tabTitle: tab.title,
          folderId: col.folderId,
          folderTitle: parentFolder?.title ?? null,
          columnId: col.id,
          title: col.title,
          subtitle: subParts.join(' · '),
          snippet: col.description?.trim() ? col.description.trim() : undefined,
          badge: typeBadge,
          searchTitleNorm: normalizeSearchText(col.title),
          searchAllNorm: normalizeSearchText(
            [
              col.title,
              col.description ?? '',
              col.date ?? '',
              typeBadge,
              parentFolder?.title ?? '',
              tab.title,
              book.name,
              book.subject,
              school,
            ].join(' ')
          ),
        });
      }
    }
  }

  return items;
}

const KIND_PRIORITY: Record<GlobalSearchKind, number> = {
  STUDENT: 0,
  COLUMN: 1,
  FOLDER: 2,
  CLASS: 3,
  TAB: 4,
};

export function searchGlobalItems(
  index: GlobalSearchItem[],
  query: string,
  filter: GlobalSearchFilter = 'ALL',
  activeBookId?: string | null,
  limit = 80
): { items: GlobalSearchItem[]; totalMatches: number } {
  const filteredByKind = index.filter((item) => {
    if (filter === 'ALL') return true;
    if (filter === 'CLASS') return item.kind === 'CLASS' || item.kind === 'TAB';
    return item.kind === filter;
  });

  const normQuery = normalizeSearchText(query);
  if (!normQuery) {
    // When query is empty, show classes first (or items matching the selected filter)
    const emptyDefault =
      filter === 'ALL'
        ? filteredByKind.filter((i) => i.kind === 'CLASS')
        : filteredByKind;
    return {
      items: emptyDefault.slice(0, limit),
      totalMatches: emptyDefault.length,
    };
  }

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: GlobalSearchItem; score: number }> = [];

  for (const item of filteredByKind) {
    let matchesAll = true;
    for (const tk of tokens) {
      if (!item.searchAllNorm.includes(tk)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    let score = 100;
    if (item.searchTitleNorm === normQuery) score -= 60;
    else if (item.searchTitleNorm.startsWith(normQuery)) score -= 45;
    else if (tokens.every((tk) => item.searchTitleNorm.includes(tk))) score -= 30;
    else if (tokens.some((tk) => item.searchTitleNorm.includes(tk))) score -= 15;

    if (activeBookId && item.bookId === activeBookId) {
      score -= 3;
    }
    score += KIND_PRIORITY[item.kind] * 2;
    scored.push({ item, score });
  }

  scored.sort((a, b) => a.score - b.score);

  return {
    items: scored.slice(0, limit).map((s) => s.item),
    totalMatches: scored.length,
  };
}
