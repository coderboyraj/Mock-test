import {
  AttemptRecord,
  CATEGORY_PRESETS,
  EXAM_CATEGORIES,
  ExamCategory,
  ExamDatabaseBackup,
  LockedBatchMock,
  ParsedDraftQuestion,
  PublishedPaper,
  QuestionItem,
  STRICT_SUBJECTS,
  SUBJECT_BATCH_SIZE,
  StrictSubject,
  SubjectPoolProgress,
  TOPIC_BATCH_SIZE,
  TopicPoolProgress,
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
  subjectMocks: LockedBatchMock[];
  topicMocks: LockedBatchMock[];
  subjectPools: SubjectPoolProgress[];
  topicPools: TopicPoolProgress[];
  totalBankQuestions: number;
}

export interface ExamRepository {
  getAllPapers(): Promise<PublishedPaper[]>;
  getAllQuestions(): Promise<QuestionItem[]>;
  getQuestionsByPaper(paperId: string): Promise<QuestionItem[]>;
  getAllAttempts(): Promise<AttemptRecord[]>;
  publishPaperWithQuestions(
    config: {
      category: ExamCategory;
      title: string;
      shiftDate: string;
      durationMinutes: number;
      positiveMarks: number;
      negativeMarks: number;
    },
    drafts: ParsedDraftQuestion[]
  ): Promise<{ paper: PublishedPaper; addedCount: number; skippedDuplicates: number }>;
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

function normalizeTextKey(text: string): string {
  return (text || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 140);
}

export class IndexedDBExamRepository implements ExamRepository {
  async getAllPapers(): Promise<PublishedPaper[]> {
    const items = await idbGetAll<PublishedPaper>(STORE_PAPERS);
    return items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  async getAllQuestions(): Promise<QuestionItem[]> {
    const items = await idbGetAll<QuestionItem>(STORE_QUESTIONS);
    return items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.questionNumber - b.questionNumber);
  }

  async getQuestionsByPaper(paperId: string): Promise<QuestionItem[]> {
    const all = await this.getAllQuestions();
    return all
      .filter((q) => q.paperId === paperId)
      .sort((a, b) => a.questionNumber - b.questionNumber);
  }

  async getAllAttempts(): Promise<AttemptRecord[]> {
    const items = await idbGetAll<AttemptRecord>(STORE_ATTEMPTS);
    return items.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  }

  async publishPaperWithQuestions(
    config: {
      category: ExamCategory;
      title: string;
      shiftDate: string;
      durationMinutes: number;
      positiveMarks: number;
      negativeMarks: number;
    },
    drafts: ParsedDraftQuestion[]
  ): Promise<{ paper: PublishedPaper; addedCount: number; skippedDuplicates: number }> {
    const now = Date.now();
    const paperId = makeUniqueId('paper');
    const category = normalizeCategory(config.category, 'RSSB');

    const existingCatQuestions = (await this.getAllQuestions()).filter(
      (q) => q.category === category
    );
    const seenFingerprints = new Set(
      existingCatQuestions.map(
        (q) => `${q.subject}|${normalizeTextKey(q.questionTextEn || q.questionTextHi)}`
      )
    );

    const uniqueSubjects = Array.from(
      new Set(drafts.map((d) => normalizeStrictSubject(d.subject)))
    );

    const paper: PublishedPaper = {
      id: paperId,
      category,
      title: config.title.trim() || `${category} Official Paper`,
      shiftDate: config.shiftDate.trim() || 'Official Paper',
      durationMinutes: Math.max(1, Number(config.durationMinutes) || 120),
      positiveMarks: Math.max(0, Number(config.positiveMarks) || 2),
      negativeMarks: Math.max(0, Number(config.negativeMarks) || 0),
      subjects: uniqueSubjects.length > 0 ? uniqueSubjects : ['Rajasthan GK'],
      questionCount: drafts.length,
      createdAt: now,
      updatedAt: now,
    };

    const newQuestions: QuestionItem[] = [];
    let skippedDuplicates = 0;

    drafts.forEach((d, idx) => {
      const strictSubj = normalizeStrictSubject(d.subject);
      const qEn = (d.questionTextEn || d.questionTextHi || `Question ${d.questionNumber || idx + 1}`).trim();
      const qHi = (d.questionTextHi || '').trim();
      const optEn: [string, string, string, string] = [
        (d.optionsEn[0] || d.optionsHi[0] || '').trim() || 'Option A',
        (d.optionsEn[1] || d.optionsHi[1] || '').trim() || 'Option B',
        (d.optionsEn[2] || d.optionsHi[2] || '').trim() || 'Option C',
        (d.optionsEn[3] || d.optionsHi[3] || '').trim() || 'Option D',
      ];
      const optHi: [string, string, string, string] = [
        (d.optionsHi[0] || '').trim(),
        (d.optionsHi[1] || '').trim(),
        (d.optionsHi[2] || '').trim(),
        (d.optionsHi[3] || '').trim(),
      ];

      const fp = `${strictSubj}|${normalizeTextKey(qEn)}`;
      if (seenFingerprints.has(fp)) {
        skippedDuplicates += 1;
      } else {
        seenFingerprints.add(fp);
      }

      newQuestions.push({
        id: makeUniqueId(`q_${idx + 1}`),
        paperId,
        paperTitle: paper.title,
        category,
        questionNumber: Number(d.questionNumber) || idx + 1,
        subject: strictSubj,
        topic: (d.topic || 'General').trim().slice(0, 100) || 'General',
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
      });
    });

    await idbPutMany(STORE_PAPERS, [paper]);
    await idbPutMany(STORE_QUESTIONS, newQuestions);

    return {
      paper,
      addedCount: newQuestions.length,
      skippedDuplicates,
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
    await idbDeleteKey(STORE_QUESTIONS, questionId);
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
      tx.onerror = () => reject(tx.error || new Error('Failed deleting paper.'));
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
      version: 1,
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
      ? obj.attempts.filter((a): a is AttemptRecord => Boolean(a && a.id && a.examId))
      : [];

    if (mode === 'replace') {
      await idbClearAndPutAll({
        version: 1,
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

/**
 * Computes Full-Length Mocks, Locked Subject-Wise Mocks (40 Qs each),
 * Locked Topic-Wise Mocks (25 Qs each), and Live Accumulation Progress Bars
 * strictly segregated by Exam Category.
 */
export function computeCategoryDashboard(
  category: ExamCategory,
  allPapers: PublishedPaper[],
  allQuestions: QuestionItem[]
): CategoryDashboardData {
  const fullMocks = allPapers.filter((p) => p.category === category);
  const catQuestions = allQuestions.filter((q) => q.category === category);

  // Deduplicate pooled questions within category for bank batching
  const pooledUnique: QuestionItem[] = [];
  const seen = new Set<string>();
  for (const q of catQuestions) {
    const key = `${q.subject}|${normalizeTextKey(q.questionTextEn || q.questionTextHi)}`;
    if (!seen.has(key)) {
      seen.add(key);
      pooledUnique.push(q);
    }
  }

  const latestPaper = fullMocks[0];
  const preset = CATEGORY_PRESETS[category];
  const pos = latestPaper ? latestPaper.positiveMarks : preset.positiveMarks;
  const neg = latestPaper ? latestPaper.negativeMarks : preset.negativeMarks;

  const subjectMocks: LockedBatchMock[] = [];
  const subjectPools: SubjectPoolProgress[] = [];

  for (const subject of STRICT_SUBJECTS) {
    const subjQs = pooledUnique.filter((q) => q.subject === subject);
    const lockedCount = Math.floor(subjQs.length / SUBJECT_BATCH_SIZE);
    const remainder = subjQs.length % SUBJECT_BATCH_SIZE;

    for (let b = 0; b < lockedCount; b += 1) {
      const slice = subjQs.slice(b * SUBJECT_BATCH_SIZE, (b + 1) * SUBJECT_BATCH_SIZE);
      subjectMocks.push({
        id: `subj_${category}_${subject.replace(/\s+/g, '_')}_${b + 1}`,
        category,
        mode: 'subject',
        subject,
        batchIndex: b + 1,
        title: `${subject} · Mock ${b + 1} (${SUBJECT_BATCH_SIZE} Qs)`,
        questionIds: slice.map((x) => x.id),
        questionCount: SUBJECT_BATCH_SIZE,
        durationMinutes: 35,
        positiveMarks: pos,
        negativeMarks: neg,
      });
    }

    if (subjQs.length > 0) {
      subjectPools.push({
        subject,
        totalQuestions: subjQs.length,
        lockedMocksCount: lockedCount,
        remainderCount: remainder,
        targetBatchSize: SUBJECT_BATCH_SIZE,
      });
    }
  }

  // Topic-Wise Mocks: Pool by (Subject -> Topic) inside Category, lock at 25 Qs
  const topicGroups = new Map<string, { subject: StrictSubject; topic: string; items: QuestionItem[] }>();
  for (const q of pooledUnique) {
    const cleanTopic = (q.topic || 'General').trim() || 'General';
    const key = `${q.subject}::${cleanTopic.toLowerCase()}`;
    const existing = topicGroups.get(key);
    if (existing) {
      existing.items.push(q);
    } else {
      topicGroups.set(key, { subject: q.subject, topic: cleanTopic, items: [q] });
    }
  }

  const topicMocks: LockedBatchMock[] = [];
  const topicPools: TopicPoolProgress[] = [];

  Array.from(topicGroups.values())
    .sort((a, b) => b.items.length - a.items.length || a.topic.localeCompare(b.topic))
    .forEach((group) => {
      const lockedCount = Math.floor(group.items.length / TOPIC_BATCH_SIZE);
      const remainder = group.items.length % TOPIC_BATCH_SIZE;

      for (let b = 0; b < lockedCount; b += 1) {
        const slice = group.items.slice(b * TOPIC_BATCH_SIZE, (b + 1) * TOPIC_BATCH_SIZE);
        topicMocks.push({
          id: `topic_${category}_${group.subject.replace(/\s+/g, '_')}_${group.topic
            .replace(/[^a-zA-Z0-9]+/g, '_')
            .slice(0, 30)}_${b + 1}`,
          category,
          mode: 'topic',
          subject: group.subject,
          topic: group.topic,
          batchIndex: b + 1,
          title: `${group.topic} · Mock ${b + 1} (${TOPIC_BATCH_SIZE} Qs)`,
          questionIds: slice.map((x) => x.id),
          questionCount: TOPIC_BATCH_SIZE,
          durationMinutes: 25,
          positiveMarks: pos,
          negativeMarks: neg,
        });
      }

      topicPools.push({
        subject: group.subject,
        topic: group.topic,
        totalQuestions: group.items.length,
        lockedMocksCount: lockedCount,
        remainderCount: remainder,
        targetBatchSize: TOPIC_BATCH_SIZE,
      });
    });

  return {
    category,
    fullMocks,
    subjectMocks,
    topicMocks,
    subjectPools,
    topicPools,
    totalBankQuestions: pooledUnique.length,
  };
}

export function computeAllCategoryCounts(
  allPapers: PublishedPaper[],
  allQuestions: QuestionItem[]
): Record<ExamCategory, { fullCount: number; subjectMockCount: number; topicMockCount: number; bankCount: number }> {
  const result = {} as Record<
    ExamCategory,
    { fullCount: number; subjectMockCount: number; topicMockCount: number; bankCount: number }
  >;
  for (const cat of EXAM_CATEGORIES) {
    const view = computeCategoryDashboard(cat, allPapers, allQuestions);
    result[cat] = {
      fullCount: view.fullMocks.length,
      subjectMockCount: view.subjectMocks.length,
      topicMockCount: view.topicMocks.length,
      bankCount: view.totalBankQuestions,
    };
  }
  return result;
}
