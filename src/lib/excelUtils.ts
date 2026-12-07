import * as XLSX from 'xlsx';
import {
  EXAM_CATEGORIES,
  ExamCategory,
  OptionLetter,
  ParsedDraftQuestion,
  STRICT_SUBJECTS,
  StrictSubject,
} from '../types';

export const EXCEL_COLUMNS = [
  'Exam_Category',
  'Question_No',
  'Question_Text',
  'Option_A',
  'Option_B',
  'Option_C',
  'Option_D',
  'Correct_Answer',
  'Subject',
  'Topic',
] as const;

export interface ExcelQuestionRow {
  Exam_Category: ExamCategory;
  Question_No: number;
  Question_Text: string;
  Option_A: string;
  Option_B: string;
  Option_C: string;
  Option_D: string;
  Correct_Answer: OptionLetter;
  Subject: StrictSubject;
  Topic: string;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function normalizeCategory(raw: string, fallback: ExamCategory = 'RSSB'): ExamCategory {
  const clean = (raw || '').trim().toLowerCase();
  const exact = EXAM_CATEGORIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes('ssc')) return 'SSC';
  if (clean.includes('vdo')) return 'VDO';
  if (clean.includes('patwar')) return 'Patwar';
  if (clean.includes('rpsc') || clean.includes('ras')) return 'RPSC';
  if (clean === 'si' || clean.includes('sub inspector') || clean.includes('sub-inspector')) return 'SI';
  if (clean.includes('cet')) return 'CET';
  if (clean.includes('rssb') || clean.includes('rsmssb')) return 'RSSB';
  return fallback;
}

export function normalizeStrictSubject(raw: string): StrictSubject {
  const clean = (raw || '').trim().toLowerCase();
  const exact = STRICT_SUBJECTS.find((s) => s.toLowerCase() === clean);
  if (exact) return exact;

  if (clean.includes('art') || clean.includes('culture') || clean.includes('कला') || clean.includes('संस्कृति') || clean.includes('dance') || clean.includes('festival') || clean.includes('fort')) {
    return 'Art & Culture';
  }
  if (clean.includes('rajasthan') || clean.includes('राजस्थान')) {
    return 'Rajasthan GK';
  }
  if (clean.includes('history') || clean.includes('इतिहास') || clean.includes('ancient') || clean.includes('medieval') || clean.includes('modern') || clean.includes('dynasty')) {
    return 'History';
  }
  if (clean.includes('geo') || clean.includes('भूगोल') || clean.includes('river') || clean.includes('climate') || clean.includes('soil') || clean.includes('mineral')) {
    return 'Geography';
  }
  if (clean.includes('polity') || clean.includes('constit') || clean.includes('राजव्यवस्था') || clean.includes('panchayat') || clean.includes('parliament')) {
    return 'Polity';
  }
  if (clean.includes('econ') || clean.includes('अर्थ') || clean.includes('budget') || clean.includes('gdp') || clean.includes('bank')) {
    return 'Economics';
  }
  if (clean.includes('computer') || clean.includes('कंप्यूटर') || clean.includes('ms ') || clean.includes('dbms') || clean.includes('network')) {
    return 'Computer';
  }
  if (clean.includes('current') || clean.includes('करेंट') || clean.includes('समसामयिक') || clean.includes('award') || clean.includes('sport')) {
    return 'Current Affairs';
  }
  if (clean.includes('hindi') || clean.includes('हिन्दी') || clean.includes('हिंदी') || clean.includes('सन्धि') || clean.includes('समास')) {
    return 'Hindi';
  }
  if (clean.includes('english') || clean.includes('comprehension') || clean.includes('grammar') || clean.includes('synonym')) {
    return 'English';
  }
  if (clean.includes('reason') || clean.includes('mental') || clean.includes('intelligence') || clean.includes('तर्क') || clean.includes('syllogism') || clean.includes('blood')) {
    return 'Reasoning';
  }
  if (clean.includes('math') || clean.includes('quant') || clean.includes('गणित') || clean.includes('arithmetic') || clean.includes('trigon') || clean.includes('algebra')) {
    return 'Mathematics';
  }
  if (clean.includes('science') || clean.includes('physics') || clean.includes('chem') || clean.includes('bio') || clean.includes('विज्ञान') || clean.includes('agri') || clean.includes('horti') || clean.includes('animal')) {
    return 'Science';
  }

  return 'Rajasthan GK';
}

export function normalizeCorrectLetter(raw: string): OptionLetter {
  const clean = (raw || '').trim().toUpperCase();
  if (clean === '1' || clean === 'A' || clean.startsWith('(A)') || clean === 'अ') return 'A';
  if (clean === '2' || clean === 'B' || clean.startsWith('(B)') || clean === 'ब') return 'B';
  if (clean === '3' || clean === 'C' || clean.startsWith('(C)') || clean === 'स') return 'C';
  if (clean === '4' || clean === 'D' || clean.startsWith('(D)') || clean === 'द') return 'D';
  if (clean.includes('B')) return 'B';
  if (clean.includes('C')) return 'C';
  if (clean.includes('D')) return 'D';
  return 'A';
}

export function formatBilingualCell(en: string, hi: string): string {
  const e = (en || '').trim();
  const h = (hi || '').trim();
  if (e && h && e !== h) {
    return `${e}\n---\n${h}`;
  }
  return e || h;
}

export function splitBilingualCell(raw: string): { en: string; hi: string } {
  const text = (raw || '').trim();
  if (!text) return { en: '', hi: '' };

  if (text.includes('\n---\n')) {
    const [first, ...rest] = text.split('\n---\n');
    const second = rest.join('\n---\n').trim();
    return { en: first.trim(), hi: second || first.trim() };
  }
  if (text.includes(' || ')) {
    const [first, ...rest] = text.split(' || ');
    const second = rest.join(' || ').trim();
    return { en: first.trim(), hi: second || first.trim() };
  }
  if (DEVANAGARI_RE.test(text) || !/[A-Za-z]/.test(text)) {
    return { en: text, hi: text };
  }
  return { en: text, hi: '' };
}

export function hasQuestionMissingFields(q: ParsedDraftQuestion): boolean {
  const missingQuestion = !q.questionTextEn.trim() && !q.questionTextHi.trim();
  const missingOption = q.optionsEn.some((opt, idx) => {
    const enEmpty = !opt.trim();
    const hiEmpty = !(q.optionsHi[idx] || '').trim();
    return enEmpty && hiEmpty;
  });
  return missingQuestion || missingOption;
}

export function draftQuestionsToExcelRows(questions: ParsedDraftQuestion[]): ExcelQuestionRow[] {
  return questions.map((q) => ({
    Exam_Category: q.category,
    Question_No: q.questionNumber,
    Question_Text: formatBilingualCell(q.questionTextEn, q.questionTextHi),
    Option_A: formatBilingualCell(q.optionsEn[0], q.optionsHi[0]),
    Option_B: formatBilingualCell(q.optionsEn[1], q.optionsHi[1]),
    Option_C: formatBilingualCell(q.optionsEn[2], q.optionsHi[2]),
    Option_D: formatBilingualCell(q.optionsEn[3], q.optionsHi[3]),
    Correct_Answer: q.correctOption,
    Subject: q.subject,
    Topic: q.topic || 'General',
  }));
}

export function downloadAsExcel(questions: ParsedDraftQuestion[], baseName: string): void {
  const rows = draftQuestionsToExcelRows(questions);
  const worksheet = XLSX.utils.json_to_sheet(rows, { header: [...EXCEL_COLUMNS] });
  worksheet['!cols'] = [
    { wch: 15 },
    { wch: 12 },
    { wch: 60 },
    { wch: 24 },
    { wch: 24 },
    { wch: 24 },
    { wch: 24 },
    { wch: 15 },
    { wch: 18 },
    { wch: 22 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Questions');
  const safeName = baseName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'exam_questions';
  XLSX.writeFile(workbook, `${safeName}.xlsx`);
}

export function downloadAsCsv(questions: ParsedDraftQuestion[], baseName: string): void {
  const rows = draftQuestionsToExcelRows(questions);
  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const headerLine = EXCEL_COLUMNS.join(',');
  const dataLines = rows.map((row) =>
    EXCEL_COLUMNS.map((col) => escapeCsv(row[col])).join(',')
  );
  // UTF-8 BOM ensures Hindi Devanagari characters render properly in Excel
  const csvContent = '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = baseName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'exam_questions';
  link.href = url;
  link.download = `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadSampleExcelTemplate(category: ExamCategory): void {
  const sample: ParsedDraftQuestion[] = [
    {
      tempId: 'tpl_1',
      category,
      questionNumber: 1,
      questionTextEn: 'Who presided over the Hurda Conference in 1734?',
      questionTextHi: '1734 में हुरड़ा सम्मेलन की अध्यक्षता किसने की थी?',
      optionsEn: ['Sawai Jai Singh', 'Maharana Jagat Singh II', 'Abhay Singh', 'Bakht Singh'],
      optionsHi: ['सवाई जयसिंह', 'महाराणा जगत सिंह द्वितीय', 'अभय सिंह', 'बख्त सिंह'],
      correctOption: 'B',
      subject: 'History',
      topic: 'Mewar & Marwar History',
      hasDiagram: false,
      diagramDescription: '',
      diagramSvg: '',
      explanationEn: '',
      explanationHi: '',
    },
  ];
  downloadAsExcel(sample, `${category}_Template`);
}

function getFieldCaseInsensitive(row: Record<string, unknown>, keys: string[]): string {
  const normalizedMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    normalizedMap.set(k.trim().toLowerCase().replace(/[\s_-]+/g, ''), v);
  }
  for (const candidate of keys) {
    const val = normalizedMap.get(candidate.toLowerCase().replace(/[\s_-]+/g, ''));
    if (val !== undefined && val !== null) {
      return String(val).trim();
    }
  }
  return '';
}

export async function parseExcelOrCsvFile(
  file: File,
  defaultCategory: ExamCategory
): Promise<ParsedDraftQuestion[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', codepage: 65001 });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded spreadsheet has no sheets.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  if (rawRows.length === 0) {
    throw new Error('No question rows found in the uploaded spreadsheet.');
  }

  return rawRows.map((row, idx) => {
    const catRaw = getFieldCaseInsensitive(row, ['Exam_Category', 'Category', 'Exam']);
    const qNoRaw = getFieldCaseInsensitive(row, ['Question_No', 'QNo', 'QuestionNumber', 'No']);
    const qTextRaw = getFieldCaseInsensitive(row, ['Question_Text', 'Question', 'QuestionText']);
    const optARaw = getFieldCaseInsensitive(row, ['Option_A', 'OptionA', 'A']);
    const optBRaw = getFieldCaseInsensitive(row, ['Option_B', 'OptionB', 'B']);
    const optCRaw = getFieldCaseInsensitive(row, ['Option_C', 'OptionC', 'C']);
    const optDRaw = getFieldCaseInsensitive(row, ['Option_D', 'OptionD', 'D']);
    const ansRaw = getFieldCaseInsensitive(row, ['Correct_Answer', 'Answer', 'CorrectOption', 'Key']);
    const subjRaw = getFieldCaseInsensitive(row, ['Subject']);
    const topicRaw = getFieldCaseInsensitive(row, ['Topic']);

    const qParts = splitBilingualCell(qTextRaw);
    const aParts = splitBilingualCell(optARaw);
    const bParts = splitBilingualCell(optBRaw);
    const cParts = splitBilingualCell(optCRaw);
    const dParts = splitBilingualCell(optDRaw);

    const qNum = Number(qNoRaw) || idx + 1;

    return {
      tempId: `xls_${Date.now()}_${idx}`,
      category: normalizeCategory(catRaw, defaultCategory),
      questionNumber: qNum,
      questionTextEn: qParts.en,
      questionTextHi: qParts.hi,
      optionsEn: [aParts.en, bParts.en, cParts.en, dParts.en],
      optionsHi: [aParts.hi, bParts.hi, cParts.hi, dParts.hi],
      correctOption: normalizeCorrectLetter(ansRaw),
      subject: normalizeStrictSubject(subjRaw),
      topic: topicRaw.slice(0, 100) || 'General',
      hasDiagram: false,
      diagramDescription: '',
      diagramSvg: '',
      explanationEn: '',
      explanationHi: '',
    };
  });
}
