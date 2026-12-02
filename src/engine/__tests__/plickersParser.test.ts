import { describe, expect, it } from 'vitest';
import {
  buildPlickersCopyText,
  matchPlickersToClass,
  parsePlickersCsv,
  splitPlickersCsvLine,
  suggestClassBookForPlickersCsv,
} from '../plickersParser';
import type { ClassBook, StudentEntity } from '../../types/gradebook';

function mkStudent(id: string, lastName: string, firstName: string): StudentEntity {
  return {
    id,
    firstName,
    lastName,
    tags: [],
    orderIndex: 0,
    isHidden: false,
  };
}

function mkClassBook(id: string, name: string, school: string, students: StudentEntity[]): ClassBook {
  return {
    id,
    name,
    subject: 'Religión Católica',
    school,
    year: '2026-2027',
    color: '#DBEAFE',
    passThreshold: 5,
    sortMode: 'LAST_ASC',
    tabs: [],
    students,
    cells: {},
  };
}

describe('plickersParser engine', () => {
  it('splits CSV lines with Plickers unescaped internal quotes and trailing commas inside quoted fields', () => {
    const headerLine =
      '"Card Number","First name","Last Name","Score","Correct","Answered","¿Cuál es el gran límite?","¿Qué significa que algo es "espiritual"?","¿Qué simboliza el "tesoro" dentro del cofre?"';
    const fields = splitPlickersCsvLine(headerLine);
    expect(fields).toHaveLength(9);
    expect(fields[7]).toBe('¿Qué significa que algo es "espiritual"?');
    expect(fields[8]).toBe('¿Qué simboliza el "tesoro" dentro del cofre?');

    const studentLine = '"1","SARA","PERIAÑEZ ALPUENTE,","100%","4","4","C","B","D"';
    const sFields = splitPlickersCsvLine(studentLine);
    expect(sFields).toHaveLength(9);
    expect(sFields[2]).toBe('PERIAÑEZ ALPUENTE,');
  });

  it('parses real Plickers 6-row header CSV, matches broken accents/double spaces/trailing commas, handles Guest cards, and flags partial answers and missing students', () => {
    const csv = [
      '"Manises - 1 B - 26/27 30/11/2026-02/12/2026"',
      '',
      '"Card Number","First name","Last Name","Score","Correct","Answered","Q1","¿Qué simboliza el "tesoro" dentro del cofre?","¿Qué significa que algo es "espiritual"?","Q4","Q5"',
      '"","","","","","","¿Para qué somos? 1","¿Para qué somos? 1","¿Para qué somos? 1","¿Para qué somos? 1","¿Para qué somos? 1"',
      '"","","","","","","https://www.plickers.com/setreport/1/a","https://www.plickers.com/setreport/1/b","https://www.plickers.com/setreport/1/c","https://www.plickers.com/setreport/1/d","https://www.plickers.com/setreport/1/e"',
      '"","","","","","","C","C","B","D","A"',
      '"8","RAUL","BAUTISTA MART\uFFFDNEZ","100%","5","5","C","C","B","D","A"',
      '"1","SARA","PERIAÑEZ ALPUENTE,","80%","4","5","C","C","B","D","B"',
      '"11","JOAQUIM NOAH","DA SILVA  REIS","100%","5","5","C","C","B","D","A"',
      '"20","MARIO","RODRÍGUEZ MORAL","-","0","0","-","-","-","-","-"',
      '"22","Guest 22","","100%","5","5","C","C","B","D","A"',
      '"24","Guest 24","","33%","1","3","D","C","-","-","D"',
    ].join('\n');

    const parsed = parsePlickersCsv(csv);
    expect(parsed.classNameHint).toBe('Manises - 1 B - 26/27');
    expect(parsed.dateRangeHint).toBe('30/11/2026-02/12/2026');
    expect(parsed.quizzes).toHaveLength(1);
    expect(parsed.quizzes[0].title).toBe('¿Para qué somos? 1');
    expect(parsed.quizzes[0].totalQuestions).toBe(5);
    expect(parsed.rows).toHaveLength(6);

    const students = [
      mkStudent('st-raul', 'Bautista Martínez', 'Raul'),
      mkStudent('st-joaquim', 'Da Silva Reis', 'Joaquim Noah'),
      mkStudent('st-noa', 'Hernández Reyes', 'Noa'),
      mkStudent('st-sara', 'Periañez Alpuente', 'Sara'),
      mkStudent('st-mario', 'Rodríguez Moral', 'Mario'),
      mkStudent('st-nuria', 'Romero Valverde', 'Nuria'),
      mkStudent('st-luis', 'Solano Rangel', 'Luis Alejandro'),
    ];
    const book = mkClassBook('cls-1b-m', '1º ESO B · Manises', 'Manises', students);
    const otherBook = mkClassBook('cls-1a-m', '1º ESO A · Manises', 'Manises', []);

    expect(suggestClassBookForPlickersCsv(parsed.classNameHint, [otherBook, book])).toBe('cls-1b-m');

    // First without guest assignments: Guests 22 & 24 are NEVER randomly guessed
    const resUnassigned = matchPlickersToClass(parsed, parsed.quizzes[0], book, {
      scoreMode: 'TOTAL_QUESTIONS',
      allClasses: [otherBook, book],
    });
    expect(resUnassigned.unmatchedRows.map((u) => u.row.cardNumber)).toEqual(['22', '24']);
    expect(resUnassigned.unmatchedRows.every((u) => u.reason === 'GUEST')).toBe(true);

    // Now assign Guest 22 -> Noa and Guest 24 -> Luis
    const resAssigned = matchPlickersToClass(parsed, parsed.quizzes[0], book, {
      scoreMode: 'TOTAL_QUESTIONS',
      manualAssignments: {
        'card:22': 'st-noa',
        'card:24': 'st-luis',
      },
      allClasses: [otherBook, book],
    });

    expect(resAssigned.unmatchedRows).toHaveLength(0);
    // Ordered strictly Apellidos A-Z!
    expect(resAssigned.studentEntries.map((e) => e.student.id)).toEqual([
      'st-raul',
      'st-joaquim',
      'st-noa',
      'st-sara',
      'st-mario',
      'st-nuria',
      'st-luis',
    ]);

    const byId = new Map(resAssigned.studentEntries.map((e) => [e.student.id, e]));
    expect(byId.get('st-raul')?.matchConfidence).toBe('EXACT');
    expect(byId.get('st-raul')?.score?.grade).toBe(10);
    expect(byId.get('st-sara')?.matchConfidence).toBe('EXACT');
    expect(byId.get('st-sara')?.score?.grade).toBe(8);
    expect(byId.get('st-joaquim')?.matchConfidence).toBe('EXACT');
    expect(byId.get('st-noa')?.matchConfidence).toBe('MANUAL');
    expect(byId.get('st-noa')?.score?.grade).toBe(10);
    expect(byId.get('st-mario')?.score?.isAbsent).toBe(true);
    expect(byId.get('st-mario')?.score?.grade).toBeNull();
    expect(byId.get('st-nuria')?.matchConfidence).toBe('UNMATCHED');
    expect(byId.get('st-nuria')?.warnings[0]).toContain('No aparece');

    // Luis (1 correct out of 3 answered, 5 total): TOTAL_QUESTIONS -> 2.00 + partial warning!
    const luis = byId.get('st-luis')!;
    expect(luis.score?.isPartialAnswered).toBe(true);
    expect(luis.score?.grade).toBe(2);
    expect(luis.warnings[0]).toContain('3/5');

    // Same match in PLICKERS_PCT mode -> Luis gets 3.30 (from 33%)
    const resPct = matchPlickersToClass(parsed, parsed.quizzes[0], book, {
      scoreMode: 'PLICKERS_PCT',
      manualAssignments: { 'card:24': 'st-luis' },
    });
    const luisPct = resPct.studentEntries.find((e) => e.student.id === 'st-luis')!;
    expect(luisPct.score?.grade).toBe(3.3);

    // Copy text in Spanish comma format, empty lines for absent/missing
    const copy = buildPlickersCopyText(resAssigned);
    expect(copy.split('\n')).toEqual(['10,00', '10,00', '10,00', '8,00', '', '', '2,00']);
  });

  it('splits multi-quiz CSVs cleanly and marks per-quiz absences independently without confusing twins', () => {
    const csv = [
      '"Manises - 2 A - 26/27 01/11/2026-30/11/2026"',
      '',
      '"Card Number","First name","Last Name","Score","Correct","Answered","Q1","Q2","Q3","Q4"',
      '"","","","","","","Quiz 1","Quiz 1","Quiz 2","Quiz 2"',
      '"","","","","","","https://www.plickers.com/setreport/a/1","https://www.plickers.com/setreport/a/2","https://www.plickers.com/setreport/b/1","https://www.plickers.com/setreport/b/2"',
      '"","","","","","","A","B","C","D"',
      '"1","ALEX","COLOM S\uFFFDNCHEZ","50%","1","2","-","-","C","A"',
      '"2","HECTOR","COLOM S\uFFFDNCHEZ","100%","4","4","A","B","C","D"',
    ].join('\n');

    const parsed = parsePlickersCsv(csv);
    expect(parsed.quizzes).toHaveLength(3); // Quiz 1, Quiz 2, Total
    const book = mkClassBook('cls-2a-m', '2º ESO A · Manises', 'Manises', [
      mkStudent('st-alex', 'Colom Sánchez', 'Álex'),
      mkStudent('st-hector', 'Colom Sánchez', 'Héctor'),
    ]);

    const resQuiz1 = matchPlickersToClass(parsed, parsed.quizzes[0], book);
    const alexQ1 = resQuiz1.studentEntries.find((e) => e.student.id === 'st-alex')!;
    const hectorQ1 = resQuiz1.studentEntries.find((e) => e.student.id === 'st-hector')!;
    expect(alexQ1.score?.isAbsent).toBe(true);
    expect(alexQ1.score?.grade).toBeNull();
    expect(hectorQ1.score?.grade).toBe(10);

    const resQuiz2 = matchPlickersToClass(parsed, parsed.quizzes[1], book);
    const alexQ2 = resQuiz2.studentEntries.find((e) => e.student.id === 'st-alex')!;
    expect(alexQ2.score?.isAbsent).toBe(false);
    expect(alexQ2.score?.grade).toBe(5);
  });
});
