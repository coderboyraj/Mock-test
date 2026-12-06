export const EXAM_CATEGORIES = [
  'SSC',
  'RSSB',
  'VDO',
  'Patwar',
  'RPSC',
  'SI',
  'CET',
  'Others',
] as const;

export type ExamCategory = (typeof EXAM_CATEGORIES)[number];

export const STRICT_SUBJECTS = [
  'Rajasthan GK',
  'History',
  'Art & Culture',
  'Geography',
  'Polity',
  'Economics',
  'Science',
  'Reasoning',
  'Mathematics',
  'Hindi',
  'English',
  'Current Affairs',
  'Computer',
] as const;

export type StrictSubject = (typeof STRICT_SUBJECTS)[number];

export const SUBJECT_BATCH_SIZE = 40;
export const TOPIC_BATCH_SIZE = 25;

export interface CategoryPreset {
  label: string;
  subtitle: string;
  durationMinutes: number;
  positiveMarks: number;
  negativeMarks: number;
  negativeLabel: string;
}

export const CATEGORY_PRESETS: Record<ExamCategory, CategoryPreset> = {
  SSC: {
    label: 'SSC',
    subtitle: 'CGL, CHSL, MTS, GD & CPO',
    durationMinutes: 60,
    positiveMarks: 2,
    negativeMarks: 0.5,
    negativeLabel: '1/4th (-0.50)',
  },
  RSSB: {
    label: 'RSSB',
    subtitle: 'Ag. Supervisor, LDC, Clerk & Boards',
    durationMinutes: 120,
    positiveMarks: 3,
    negativeMarks: 1,
    negativeLabel: '1/3rd (-1.00)',
  },
  VDO: {
    label: 'VDO',
    subtitle: 'Village Development Officer',
    durationMinutes: 180,
    positiveMarks: 1.25,
    negativeMarks: 0.42,
    negativeLabel: '1/3rd (-0.42)',
  },
  Patwar: {
    label: 'Patwar',
    subtitle: 'RSSB Patwari Direct Recruitment',
    durationMinutes: 180,
    positiveMarks: 2,
    negativeMarks: 0.67,
    negativeLabel: '1/3rd (-0.67)',
  },
  RPSC: {
    label: 'RPSC',
    subtitle: 'RAS, 1st/2nd Grade & EO/RO',
    durationMinutes: 180,
    positiveMarks: 2,
    negativeMarks: 0.67,
    negativeLabel: '1/3rd (-0.67)',
  },
  SI: {
    label: 'SI',
    subtitle: 'Sub-Inspector & Platoon Commander',
    durationMinutes: 120,
    positiveMarks: 2,
    negativeMarks: 0.67,
    negativeLabel: '1/3rd (-0.67)',
  },
  CET: {
    label: 'CET',
    subtitle: 'Graduate & Senior Secondary Level',
    durationMinutes: 180,
    positiveMarks: 2,
    negativeMarks: 0,
    negativeLabel: 'No Negative (0)',
  },
  Others: {
    label: 'Others',
    subtitle: 'Custom State & Central Exams',
    durationMinutes: 120,
    positiveMarks: 1,
    negativeMarks: 0.25,
    negativeLabel: '1/4th (-0.25)',
  },
};

export type OptionLetter = 'A' | 'B' | 'C' | 'D';

export type TestMode = 'full' | 'subject' | 'topic';

export type LanguageMode = 'en' | 'hi' | 'both';

export type QuestionPaletteStatus =
  | 'not_visited'
  | 'not_answered'
  | 'answered'
  | 'marked'
  | 'answered_marked';

export interface PublishedPaper {
  id: string;
  category: ExamCategory;
  title: string;
  shiftDate: string;
  durationMinutes: number;
  positiveMarks: number;
  negativeMarks: number;
  subjects: StrictSubject[];
  questionCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuestionItem {
  id: string;
  paperId: string;
  paperTitle: string;
  category: ExamCategory;
  questionNumber: number;
  subject: StrictSubject;
  topic: string;
  questionTextEn: string;
  questionTextHi: string;
  optionsEn: [string, string, string, string];
  optionsHi: [string, string, string, string];
  correctOption: OptionLetter;
  hasDiagram: boolean;
  diagramDescription: string;
  diagramSvg: string;
  explanationEn: string;
  explanationHi: string;
  createdAt: number;
}

export interface ParsedDraftQuestion {
  tempId: string;
  category: ExamCategory;
  questionNumber: number;
  subject: StrictSubject;
  topic: string;
  questionTextEn: string;
  questionTextHi: string;
  optionsEn: [string, string, string, string];
  optionsHi: [string, string, string, string];
  correctOption: OptionLetter;
  hasDiagram: boolean;
  diagramDescription: string;
  diagramSvg: string;
  explanationEn: string;
  explanationHi: string;
}

export interface LockedBatchMock {
  id: string;
  category: ExamCategory;
  mode: 'subject' | 'topic';
  subject: StrictSubject;
  topic?: string;
  batchIndex: number;
  title: string;
  questionIds: string[];
  questionCount: number;
  durationMinutes: number;
  positiveMarks: number;
  negativeMarks: number;
}

export interface SubjectPoolProgress {
  subject: StrictSubject;
  totalQuestions: number;
  lockedMocksCount: number;
  remainderCount: number;
  targetBatchSize: number;
}

export interface TopicPoolProgress {
  subject: StrictSubject;
  topic: string;
  totalQuestions: number;
  lockedMocksCount: number;
  remainderCount: number;
  targetBatchSize: number;
}

export interface SectionPerformance {
  subject: string;
  total: number;
  attempted: number;
  correct: number;
  incorrect: number;
  score: number;
  maxScore: number;
  accuracy: number;
}

export interface AttemptRecord {
  id: string;
  category: ExamCategory;
  examId: string;
  examTitle: string;
  mode: TestMode;
  filterLabel: string;
  positiveMarks: number;
  negativeMarks: number;
  score: number;
  maxScore: number;
  accuracy: number;
  totalQuestions: number;
  attemptedCount: number;
  correctCount: number;
  incorrectCount: number;
  timeTakenSeconds: number;
  answers: Record<string, OptionLetter>;
  sectionStats: SectionPerformance[];
  questionIds: string[];
  submittedAt: number;
}

export interface ActiveTestSession {
  id: string;
  category: ExamCategory;
  title: string;
  subtitle: string;
  mode: TestMode;
  filterLabel: string;
  durationSeconds: number;
  positiveMarks: number;
  negativeMarks: number;
  questions: QuestionItem[];
}

export interface ExamDatabaseBackup {
  version: number;
  exportedAt: string;
  papers: PublishedPaper[];
  questions: QuestionItem[];
  attempts: AttemptRecord[];
}
