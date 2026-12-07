import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  AttemptRecord,
  ExamCategory,
  ParsedDraftQuestion,
  PublishedPaper,
  QuestionItem,
  StrictSubject,
} from '../types';
import { normalizeCategory, normalizeCorrectLetter, normalizeStrictSubject } from './excelUtils';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function ensureUserProfile(user: User): Promise<void> {
  const uid = user.uid;
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Candidate').slice(0, 120);
    const photoURL = (user.photoURL || '').slice(0, 500);

    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        userRef,
        {
          displayName,
          photoURL,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function fetchCloudPapers(): Promise<PublishedPaper[]> {
  const path = 'exams';
  try {
    const q = query(collection(db, path), where('published', '==', true), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Partial<PublishedPaper>;
      return {
        id: data.id || d.id,
        category: normalizeCategory(String(data.category || 'Others')),
        testType: data.testType === 'subjective' ? 'subjective' : 'full',
        primarySubject: data.primarySubject,
        topicName: data.topicName,
        languageMode:
          data.languageMode === 'english' || data.languageMode === 'hindi'
            ? data.languageMode
            : 'bilingual',
        title: String(data.title || 'Mock Paper'),
        shiftDate: String(data.shiftDate || ''),
        durationMinutes: Number(data.durationMinutes) || 120,
        positiveMarks: Number(data.positiveMarks) || 2,
        negativeMarks: Number(data.negativeMarks) || 0,
        subjects: Array.isArray(data.subjects)
          ? (data.subjects.map((s) => normalizeStrictSubject(String(s))) as StrictSubject[])
          : ['Rajasthan GK'],
        questionCount: Number(data.questionCount) || 0,
        createdAt: Number(data.createdAt) || Date.now(),
        updatedAt: Number(data.updatedAt) || Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchCloudQuestionsByPaper(paperId: string): Promise<QuestionItem[]> {
  const path = 'questions';
  try {
    const q = query(collection(db, path), where('examId', '==', paperId), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Partial<QuestionItem>;
        return {
          id: data.id || d.id,
          paperId,
          paperTitle: String(data.paperTitle || ''),
          category: normalizeCategory(String(data.category || 'Others')),
          questionNumber: Number(data.questionNumber) || 1,
          subject: normalizeStrictSubject(String(data.subject || '')),
          topic: String(data.topic || 'General'),
          questionTextEn: String(data.questionTextEn || ''),
          questionTextHi: String(data.questionTextHi || ''),
          optionsEn: (Array.isArray(data.optionsEn) ? data.optionsEn : ['', '', '', '']) as [
            string,
            string,
            string,
            string,
          ],
          optionsHi: (Array.isArray(data.optionsHi) ? data.optionsHi : ['', '', '', '']) as [
            string,
            string,
            string,
            string,
          ],
          correctOption: normalizeCorrectLetter(String(data.correctOption || 'A')),
          hasDiagram: Boolean(data.hasDiagram),
          diagramDescription: String(data.diagramDescription || ''),
          diagramSvg: String(data.diagramSvg || ''),
          explanationEn: String(data.explanationEn || ''),
          explanationHi: String(data.explanationHi || ''),
          createdAt: Number(data.createdAt) || Date.now(),
        };
      })
      .sort((a, b) => a.questionNumber - b.questionNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudAttempt(userId: string, attempt: AttemptRecord): Promise<void> {
  const path = `attempts/${attempt.id}`;
  try {
    await setDoc(doc(db, 'attempts', attempt.id), {
      ...attempt,
      userId,
      submittedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchCloudUserAttempts(userId: string): Promise<AttemptRecord[]> {
  const path = 'attempts';
  try {
    const q = query(
      collection(db, path),
      where('userId', '==', userId),
      orderBy('submittedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AttemptRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function publishCloudPaper(
  adminUid: string,
  config: {
    category: ExamCategory;
    title: string;
    shiftDate: string;
    durationMinutes: number;
    positiveMarks: number;
    negativeMarks: number;
  },
  draftQuestions: ParsedDraftQuestion[]
): Promise<string> {
  const examId = makeSafeId('exam');
  const uniqueSubjects = Array.from(
    new Set(draftQuestions.map((q) => normalizeStrictSubject(q.subject)))
  );

  try {
    await setDoc(doc(db, 'exams', examId), {
      id: examId,
      category: config.category,
      title: config.title.trim().slice(0, 180),
      shiftDate: config.shiftDate.trim().slice(0, 100),
      durationMinutes: Number(config.durationMinutes) || 120,
      positiveMarks: Number(config.positiveMarks) || 2,
      negativeMarks: Math.abs(Number(config.negativeMarks) ?? 0.5),
      subjects: uniqueSubjects.length > 0 ? uniqueSubjects : ['Rajasthan GK'],
      questionCount: draftQuestions.length,
      published: true,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const chunkSize = 200;
    for (let i = 0; i < draftQuestions.length; i += chunkSize) {
      const chunk = draftQuestions.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((q, offset) => {
        const qId = makeSafeId(`q_${i + offset + 1}`);
        batch.set(doc(db, 'questions', qId), {
          id: qId,
          examId,
          paperId: examId,
          paperTitle: config.title.trim().slice(0, 180),
          category: config.category,
          questionNumber: Math.min(400, Math.max(1, Number(q.questionNumber) || i + offset + 1)),
          subject: normalizeStrictSubject(q.subject),
          topic: (q.topic || 'General').trim().slice(0, 100) || 'General',
          questionTextEn: (q.questionTextEn || q.questionTextHi || '').trim().slice(0, 4000),
          questionTextHi: (q.questionTextHi || '').trim().slice(0, 4000),
          optionsEn: q.optionsEn.map((o) => String(o || '').slice(0, 1000)),
          optionsHi: q.optionsHi.map((o) => String(o || '').slice(0, 1000)),
          correctOption: normalizeCorrectLetter(q.correctOption),
          hasDiagram: Boolean(q.hasDiagram || q.diagramSvg),
          diagramDescription: (q.diagramDescription || '').slice(0, 1000),
          diagramSvg: (q.diagramSvg || '').slice(0, 16000),
          explanationEn: (q.explanationEn || '').slice(0, 4000),
          explanationHi: (q.explanationHi || '').slice(0, 4000),
          published: true,
          createdBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    return examId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `exams/${examId}`);
  }
}

export async function deleteCloudPaper(examId: string): Promise<void> {
  try {
    const qSnap = await getDocs(
      query(collection(db, 'questions'), where('examId', '==', examId), limit(300))
    );
    const batch = writeBatch(db);
    qSnap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    await deleteDoc(doc(db, 'exams', examId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `exams/${examId}`);
  }
}
