import {
  AttemptRecord,
  EXAM_CATEGORIES,
  ExamCategory,
  ExamDatabaseBackup,
  PaperKind,
  ParsedDraftQuestion,
  PublishedPaper,
  QuestionItem,
  StrictSubject,
  TestLanguageSetting,
} from '../types';
import { normalizeCategory, normalizeCorrectLetter, normalizeStrictSubject } from './excelUtils';

const DB_NAME = 'exam_cbt_platform_v1';
const DB_VERSION = 1;
const STORE_PAPERS = 'papers';
const STORE_QUESTIONS = 'questions';
const STORE_ATTEMPTS = 'attempts';

export interface CategoryDashboardData {
  category: ExamCategory;
  fullMocks: PublishedPaper[];
  subjectiveTests: PublishedPaper[];
  subjectiveSubjects: StrictSubject[];
  totalQuestionsCount: number;
}

export interface PublishPaperConfig {
  category: ExamCategory;
  testType: PaperKind;
  primarySubject?: StrictSubject;
  topicName?: string;
  languageMode: TestLanguageSetting;
  title: string;
  shiftDate: string;
  durationMinutes: number;
  positiveMarks: number;
  negativeMarks: number;
}

export interface ExamRepository {
  getAllPapers(): Promise<PublishedPaper[]>;
  getAllQuestions(): Promise<QuestionItem[]>;
  getQuestionsByPaper(paperId: string): Promise<QuestionItem[]>;
  getAllAttempts(): Promise<AttemptRecord[]>;
  publishPaperWithQuestions(
    config: PublishPaperConfig,
    drafts: ParsedDraftQuestion[]
  ): Promise<{ paper: PublishedPaper; addedCount: number }>;
  updateQuestion(question: QuestionItem): Promise<void>;
  deleteQuestion(questionId: string): Promise<void>;
  deletePaper(paperId: string): Promise<void>;
  saveAttempt(attempt: AttemptRecord): Promise<void>;
  exportBackup(): Promise<ExamDatabaseBackup>;
  restoreBackup(raw: unknown, mode?: 'replace' | 'merge'): Promise<{
    papersCount: number;
    questionsCount: number;
    attemptsCount: number;
  }>;
}

export function makeUniqueId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `${prefix}_${Date.now()}_${rand}`;
}

function openExamDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PAPERS)) {
        const s = db.createObjectStore(STORE_PAPERS, { keyPath: 'id' });
        s.createIndex('category', 'category', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_QUESTIONS)) {
        const s = db.createObjectStore(STORE_QUESTIONS, { keyPath: 'id' });
        s.createIndex('category', 'category', { unique: false });
        s.createIndex('paperId', 'paperId', { unique: false });
        s.createIndex('subject', 'subject', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ATTEMPTS)) {
        const s = db.createObjectStore(STORE_ATTEMPTS, { keyPath: 'id' });
        s.createIndex('category', 'category', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB storage.'));
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openExamDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result || []) as T[]);
    req.onerror = () => reject(req.error || new Error(`Failed reading ${storeName}`));
  });
}

async function idbPutMany<T>(storeName: string, items: T[]): Promise<void> {
  const db = await openExamDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`Failed writing ${storeName}`));
  });
}

async function idbDeleteKey(storeName: string, key: string): Promise<void> {
  const db = await openExamDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`Failed deleting from ${storeName}`));
  });
}

async function idbClearAndPutAll(backup: ExamDatabaseBackup): Promise<void> {
  const db = await openExamDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PAPERS, STORE_QUESTIONS, STORE_ATTEMPTS], 'readwrite');
    const papersStore = tx.objectStore(STORE_PAPERS);
    const qStore = tx.objectStore(STORE_QUESTIONS);
    const aStore = tx.objectStore(STORE_ATTEMPTS);

    papersStore.clear();
    qStore.clear();
    aStore.clear();

    for (const p of backup.papers) papersStore.put(p);
    for (const q of backup.questions) qStore.put(q);
    for (const a of backup.attempts) aStore.put(a);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed restoring IndexedDB backup.'));
  });
}

function normalizeLanguageSetting(raw: unknown): TestLanguageSetting {
  if (raw === 'english' || raw === 'hindi' || raw === 'bilingual') return raw;
  return 'bilingual';
}

export class IndexedDBExamRepository implements ExamRepository {
  async getAllPapers(): Promise<PublishedPaper[]> {
    const items = await idbGetAll<PublishedPaper>(STORE_PAPERS);
    return items
      .map((p) => ({
        ...p,
        testType: (p.testType === 'subjective' ? 'subjective' : 'full') as PaperKind,
        languageMode: normalizeLanguageSetting(p.languageMode),
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  async getAllQuestions(): Promise<QuestionItem[]> {
    const items = await idbGetAll<QuestionItem>(STORE_QUESTIONS);
    return items.sort(
      (a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.questionNumber - b.questionNumber
    );
  }

  async getQuestionsByPaper(paperId: string): Promise<QuestionItem[]> {
    const all = await this.getAllQuestions();
    return all
      .filter((q) => q.paperId === paperId)
      .sort((a, b) => a.questionNumber - b.questionNumber);
  }

  async getAllAttempts(): Promise<AttemptRecord[]> {
    const items = await idbGetAll<AttemptRecord>(STORE_ATTEMPTS);
    return items
      .map((a) => ({
        ...a,
        candidateName: a.candidateName || 'Candidate',
        languageUsed: a.languageUsed === 'hi' ? ('hi' as const) : ('en' as const),
      }))
      .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  }

  async publishPaperWithQuestions(
    config: PublishPaperConfig,
    drafts: ParsedDraftQuestion[]
  ): Promise<{ paper: PublishedPaper; addedCount: number }> {
    const now = Date.now();
    const paperId = makeUniqueId(config.testType === 'subjective' ? 'subj_test' : 'full_mock');
    const category = normalizeCategory(config.category, 'RSSB');
    const testType: PaperKind = config.testType === 'subjective' ? 'subjective' : 'full';
    const primarySubject = config.primarySubject
      ? normalizeStrictSubject(config.primarySubject)
      : undefined;
    const topicName = config.topicName ? config.topicName.trim().slice(0, 120) : undefined;

    const uniqueSubjects = Array.from(
      new Set(
        drafts.map((d) =>
          testType === 'subjective' && primarySubject
            ? primarySubject
            : normalizeStrictSubject(d.subject)
        )
      )
    );

    const paper: PublishedPaper = {
      id: paperId,
      category,
      testType,
      primarySubject: testType === 'subjective' ? primarySubject || uniqueSubjects[0] : undefined,
      topicName: testType === 'subjective' ? topicName || drafts[0]?.topic || 'General Topic' : undefined,
      languageMode: normalizeLanguageSetting(config.languageMode),
      title: config.title.trim() || `${category} ${testType === 'subjective' ? 'Subjective Test' : 'Full Mock'}`,
      shiftDate: config.shiftDate.trim() || (testType === 'subjective' ? topicName || 'Topic Practice' : 'Official Paper'),
      durationMinutes: Math.max(1, Number(config.durationMinutes) || 60),
      positiveMarks: Math.max(0, Number(config.positiveMarks) || 2),
      negativeMarks: Math.max(0, Number(config.negativeMarks) || 0),
      subjects:
        uniqueSubjects.length > 0
          ? uniqueSubjects
          : [primarySubject || 'Rajasthan GK'],
      questionCount: drafts.length,
      createdAt: now,
      updatedAt: now,
    };

    const newQuestions: QuestionItem[] = drafts.map((d, idx) => {
      const strictSubj =
        testType === 'subjective' && primarySubject
          ? primarySubject
          : normalizeStrictSubject(d.subject);
      const qEn = (d.questionTextEn || d.questionTextHi || `Question ${d.questionNumber || idx + 1}`).trim();
      const qHi = (d.questionTextHi || '').trim();
      const optEn: [string, string, string, string] = [
        (d.optionsEn[0] || d.optionsHi[0] || '').trim(),
        (d.optionsEn[1] || d.optionsHi[1] || '').trim(),
        (d.optionsEn[2] || d.optionsHi[2] || '').trim(),
        (d.optionsEn[3] || d.optionsHi[3] || '').trim(),
      ];
      const optHi: [string, string, string, string] = [
        (d.optionsHi[0] || '').trim(),
        (d.optionsHi[1] || '').trim(),
        (d.optionsHi[2] || '').trim(),
        (d.optionsHi[3] || '').trim(),
      ];

      return {
        id: makeUniqueId(`q_${idx + 1}`),
        paperId,
        paperTitle: paper.title,
        category,
        questionNumber: Number(d.questionNumber) || idx + 1,
        subject: strictSubj,
        topic:
          (testType === 'subjective' && topicName
            ? topicName
            : d.topic || 'General'
          )
            .trim()
            .slice(0, 100) || 'General',
        questionTextEn: qEn,
        questionTextHi: qHi,
        optionsEn: optEn,
        optionsHi: optHi,
        correctOption: normalizeCorrectLetter(d.correctOption),
        hasDiagram: Boolean(d.hasDiagram || d.diagramSvg),
        diagramDescription: d.diagramDescription || '',
        diagramSvg: d.diagramSvg || '',
        explanationEn: d.explanationEn || '',
        explanationHi: d.explanationHi || '',
        createdAt: now + idx,
      };
    });

    await idbPutMany(STORE_PAPERS, [paper]);
    await idbPutMany(STORE_QUESTIONS, newQuestions);

    return {
      paper,
      addedCount: newQuestions.length,
    };
  }

  async updateQuestion(question: QuestionItem): Promise<void> {
    await idbPutMany(STORE_QUESTIONS, [
      {
        ...question,
        subject: normalizeStrictSubject(question.subject),
        correctOption: normalizeCorrectLetter(question.correctOption),
      },
    ]);
  }

  async deleteQuestion(questionId: string): Promise<void> {
    const db = await openExamDb();
    const allQs = await this.getAllQuestions();
    const target = allQs.find((q) => q.id === questionId);
    await idbDeleteKey(STORE_QUESTIONS, questionId);

    if (target) {
      const remainingCount = allQs.filter(
        (q) => q.paperId === target.paperId && q.id !== questionId
      ).length;
      const allPapers = await this.getAllPapers();
      const parent = allPapers.find((p) => p.id === target.paperId);
      if (parent) {
        const tx = db.transaction(STORE_PAPERS, 'readwrite');
        tx.objectStore(STORE_PAPERS).put({
          ...parent,
          questionCount: remainingCount,
          updatedAt: Date.now(),
        });
      }
    }
  }

  async deletePaper(paperId: string): Promise<void> {
    const db = await openExamDb();
    const allQs = await this.getQuestionsByPaper(paperId);
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_PAPERS, STORE_QUESTIONS], 'readwrite');
      tx.objectStore(STORE_PAPERS).delete(paperId);
      const qStore = tx.objectStore(STORE_QUESTIONS);
      for (const q of allQs) {
        qStore.delete(q.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed deleting test paper.'));
    });
  }

  async saveAttempt(attempt: AttemptRecord): Promise<void> {
    await idbPutMany(STORE_ATTEMPTS, [attempt]);
  }

  async exportBackup(): Promise<ExamDatabaseBackup> {
    const [papers, questions, attempts] = await Promise.all([
      this.getAllPapers(),
      this.getAllQuestions(),
      this.getAllAttempts(),
    ]);
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      papers,
      questions,
      attempts,
    };
  }

  async restoreBackup(
    raw: unknown,
    mode: 'replace' | 'merge' = 'replace'
  ): Promise<{ papersCount: number; questionsCount: number; attemptsCount: number }> {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Invalid backup JSON file.');
    }
    const obj = raw as Partial<ExamDatabaseBackup>;
    if (!Array.isArray(obj.papers) || !Array.isArray(obj.questions)) {
      throw new Error('Backup JSON must contain "papers" and "questions" arrays.');
    }

    const sanitizedPapers: PublishedPaper[] = obj.papers
      .filter((p): p is PublishedPaper => Boolean(p && p.id && p.title))
      .map((p) => ({
        ...p,
        category: normalizeCategory(p.category, 'Others'),
        testType: p.testType === 'subjective' ? 'subjective' : 'full',
        languageMode: normalizeLanguageSetting(p.languageMode),
        subjects: Array.isArray(p.subjects)
          ? p.subjects.map((s) => normalizeStrictSubject(String(s)))
          : ['Rajasthan GK'],
      }));

    const sanitizedQuestions: QuestionItem[] = obj.questions
      .filter((q): q is QuestionItem => Boolean(q && q.id && (q.questionTextEn || q.questionTextHi)))
      .map((q) => ({
        ...q,
        category: normalizeCategory(q.category, 'Others'),
        subject: normalizeStrictSubject(q.subject),
        correctOption: normalizeCorrectLetter(q.correctOption),
      }));

    const sanitizedAttempts: AttemptRecord[] = Array.isArray(obj.attempts)
      ? obj.attempts
          .filter((a): a is AttemptRecord => Boolean(a && a.id && a.examId))
          .map((a) => ({
            ...a,
            candidateName: a.candidateName || 'Candidate',
            languageUsed: a.languageUsed === 'hi' ? 'hi' : 'en',
          }))
      : [];

    if (mode === 'replace') {
      await idbClearAndPutAll({
        version: 2,
        exportedAt: new Date().toISOString(),
        papers: sanitizedPapers,
        questions: sanitizedQuestions,
        attempts: sanitizedAttempts,
      });
    } else {
      await idbPutMany(STORE_PAPERS, sanitizedPapers);
      await idbPutMany(STORE_QUESTIONS, sanitizedQuestions);
      await idbPutMany(STORE_ATTEMPTS, sanitizedAttempts);
    }

    return {
      papersCount: sanitizedPapers.length,
      questionsCount: sanitizedQuestions.length,
      attemptsCount: sanitizedAttempts.length,
    };
  }
}

export const examRepository: ExamRepository = new IndexedDBExamRepository();

export function computeCategoryDashboard(
  category: ExamCategory,
  allPapers: PublishedPaper[],
  allQuestions: QuestionItem[]
): CategoryDashboardData {
  const catPapers = allPapers.filter((p) => p.category === category);
  const fullMocks = catPapers.filter((p) => (p.testType || 'full') === 'full');
  const subjectiveTests = catPapers.filter((p) => p.testType === 'subjective');

  const subjectiveSubjects = Array.from(
    new Set(
      subjectiveTests.map((t) => t.primarySubject || t.subjects[0] || 'Rajasthan GK')
    )
  ) as StrictSubject[];

  const totalQuestionsCount = allQuestions.filter((q) => q.category === category).length;

  return {
    category,
    fullMocks,
    subjectiveTests,
    subjectiveSubjects,
    totalQuestionsCount,
  };
}

export function computeAllCategoryCounts(
  allPapers: PublishedPaper[],
  allQuestions: QuestionItem[]
): Record<
  ExamCategory,
  { fullCount: number; subjectiveCount: number; questionCount: number }
> {
  const result = {} as Record<
    ExamCategory,
    { fullCount: number; subjectiveCount: number; questionCount: number }
  >;
  for (const cat of EXAM_CATEGORIES) {
    const view = computeCategoryDashboard(cat, allPapers, allQuestions);
    result[cat] = {
      fullCount: view.fullMocks.length,
      subjectiveCount: view.subjectiveTests.length,
      questionCount: view.totalQuestionsCount,
    };
  }
  return result;
}

/**
 * Returns the Top N (default 5) ranked student attempts for a specific test ID.
 * Ranked by highest score -> highest accuracy -> fastest completion time.
 */
export function computeTopScorecardForTest(
  testId: string,
  allAttempts: AttemptRecord[],
  limit = 5
): AttemptRecord[] {
  return allAttempts
    .filter((a) => a.examId === testId)
    .slice()
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
      if (a.timeTakenSeconds !== b.timeTakenSeconds) {
        return a.timeTakenSeconds - b.timeTakenSeconds;
      }
      return b.submittedAt - a.submittedAt;
    })
    .slice(0, limit);
}
