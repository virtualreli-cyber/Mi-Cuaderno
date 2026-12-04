import { describe, expect, it } from 'vitest';
import { createSeedWorkspace } from '../../data/seedData';
import { buildGlobalSearchIndex, searchGlobalItems } from '../globalSearch';

describe('globalSearch engine', () => {
  it('indexes students, columns, folders, tabs, and classes across all non-template classes', () => {
    const ws = createSeedWorkspace();
    const index = buildGlobalSearchIndex(ws);

    const classes = index.filter((i) => i.kind === 'CLASS');
    const students = index.filter((i) => i.kind === 'STUDENT');
    const columns = index.filter((i) => i.kind === 'COLUMN');
    const folders = index.filter((i) => i.kind === 'FOLDER');

    expect(classes.length).toBe(ws.classes.filter((c) => !c.isTemplate).length);
    expect(students.length).toBeGreaterThan(0);
    expect(columns.length).toBeGreaterThan(0);
    expect(folders.length).toBeGreaterThan(0);
    expect(index.some((i) => ws.templates.some((t) => t.id === i.bookId))).toBe(false);
  });

  it('matches accent-insensitively across multiple tokens combining class and student/column', () => {
    const ws = createSeedWorkspace();
    ws.classes[0].students[0].firstName = 'Lucía';
    ws.classes[0].students[0].lastName = 'García Pérez';
    ws.classes[0].students[0].isHidden = false;
    ws.classes[1].students[0].isHidden = true;
    const hiddenId = ws.classes[1].students[0].id;

    const index = buildGlobalSearchIndex(ws);

    // Hidden students are excluded
    expect(index.some((i) => i.studentId === hiddenId)).toBe(false);

    // Accent-insensitive multi-token search combining class name + student surname
    const res = searchGlobalItems(index, `garcia ${ws.classes[0].name}`, 'STUDENT');
    expect(res.items.length).toBeGreaterThanOrEqual(1);
    expect(res.items[0].studentId).toBe(ws.classes[0].students[0].id);
    expect(res.items[0].bookId).toBe(ws.classes[0].id);

    // Column search
    const targetCol = ws.classes[1].tabs[0].columns[0];
    const colRes = searchGlobalItems(index, targetCol.title, 'COLUMN');
    expect(colRes.items.some((i) => i.columnId === targetCol.id && i.bookId === ws.classes[1].id)).toBe(
      true
    );
  });

  it('lists classes by default when query is empty and filters accurately by kind', () => {
    const ws = createSeedWorkspace();
    const index = buildGlobalSearchIndex(ws);

    const emptyAll = searchGlobalItems(index, '', 'ALL');
    expect(emptyAll.items.every((i) => i.kind === 'CLASS')).toBe(true);
    expect(emptyAll.items.length).toBe(ws.classes.length);

    const onlyFolders = searchGlobalItems(index, '', 'FOLDER');
    expect(onlyFolders.items.every((i) => i.kind === 'FOLDER')).toBe(true);
  });
});
