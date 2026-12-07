import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BarChart3,
  BookMarked,
  BookOpen,
  Clock,
  FileCheck2,
  FolderKanban,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  Trophy,
  User,
  X,
} from 'lucide-react';
import {
  ActiveTestSession,
  AttemptRecord,
  CATEGORY_PRESETS,
  EXAM_CATEGORIES,
  ExamCategory,
  ExamLanguage,
  PublishedPaper,
  QuestionItem,
} from './types';
import {
  computeAllCategoryCounts,
  computeCategoryDashboard,
  computeTopScorecardForTest,
  examRepository,
} from './lib/examStorage';
import { AdminDashboard } from './components/AdminDashboard';
import { StudentExamInterface } from './components/StudentExamInterface';
import { ResultAnalyticsDashboard } from './components/ResultAnalyticsDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';

type CategoryTab = 'full' | 'subjective';
type MainRoute = 'home' | 'category' | 'scorecards' | 'admin';

const HERO_BANNER_IMAGE = '/src/assets/images/hero_luxury_academy_1796585174771.jpg';
const CANDIDATE_NAME_KEY = 'cbt_candidate_name_v1';
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const LATIN_WORD_RE = /[A-Za-z]{2,}/;

function needsHindiRepairClient(hi: string, en: string, subject: string): boolean {
  if (subject.trim().toLowerCase() === 'english') return false;
  const cleanHi = (hi || '').trim();
  const cleanEn = (en || '').trim();
  if (!cleanHi) return Boolean(cleanEn);
  return !DEVANAGARI_RE.test(cleanHi) && LATIN_WORD_RE.test(cleanHi);
}

function formatDurationShort(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function getPaperLanguageLabel(paper: PublishedPaper): string {
  if (paper.languageMode === 'english') return 'English Fixed';
  if (paper.languageMode === 'hindi') return 'हिन्दी Fixed';
  return 'Pre-Select En / हिं';
}

export default function App() {
  // Default landing view is strictly Student Mode
  const [route, setRoute] = useState<MainRoute>('home');
  const [selectedCategory, setSelectedCategory] = useState<ExamCategory>('RSSB');
  const [categoryTab, setCategoryTab] = useState<CategoryTab>('full');
  const [subjectiveFilter, setSubjectiveFilter] = useState<string>('ALL');

  // Admin PIN Authentication (Bearer token stored strictly in React memory)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [isVerifyingPin, setIsVerifyingPin] = useState(false);

  // Local Persistent Database Snapshot (IndexedDB)
  const [papers, setPapers] = useState<PublishedPaper[]>([]);
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);
  const [dbError, setDbError] = useState('');

  // Pre-Test Start & Language Selection Modal
  const [pendingStartPaper, setPendingStartPaper] = useState<PublishedPaper | null>(null);
  const [candidateNameInput, setCandidateNameInput] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CANDIDATE_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [chosenLang, setChosenLang] = useState<ExamLanguage>('en');
  const [isPreparingTest, setIsPreparingTest] = useState(false);

  // Per-Test Top 5 Scorecard Modal
  const [scorecardModalPaper, setScorecardModalPaper] = useState<PublishedPaper | null>(null);

  // Live CBT Exam / Result Analytics View
  const [activeSession, setActiveSession] = useState<ActiveTestSession | null>(null);
  const [activeResult, setActiveResult] = useState<{
    attempt: AttemptRecord;
    questions: QuestionItem[];
  } | null>(null);

  const loadDatabase = useCallback(async () => {
    setLoadingDb(true);
    setDbError('');
    try {
      const [allPapers, allQuestions, allAttempts] = await Promise.all([
        examRepository.getAllPapers(),
        examRepository.getAllQuestions(),
        examRepository.getAllAttempts(),
      ]);
      setPapers(allPapers);
      setQuestions(allQuestions);
      setAttempts(allAttempts);
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Unable to load stored mock tests.');
    } finally {
      setLoadingDb(false);
    }
  }, []);

  useEffect(() => {
    void loadDatabase();
  }, [loadDatabase]);

  const categoryCounts = useMemo(
    () => computeAllCategoryCounts(papers, questions),
    [papers, questions]
  );

  const categoryDashboard = useMemo(
    () => computeCategoryDashboard(selectedCategory, papers, questions),
    [selectedCategory, papers, questions]
  );

  const filteredSubjectiveTests = useMemo(() => {
    if (subjectiveFilter === 'ALL') return categoryDashboard.subjectiveTests;
    return categoryDashboard.subjectiveTests.filter(
      (t) => (t.primarySubject || t.subjects[0]) === subjectiveFilter
    );
  }, [categoryDashboard.subjectiveTests, subjectiveFilter]);

  const totalFullMocksCount = useMemo(
    () => papers.filter((p) => (p.testType || 'full') === 'full').length,
    [papers]
  );

  const totalSubjectiveCount = useMemo(
    () => papers.filter((p) => p.testType === 'subjective').length,
    [papers]
  );

  const handleOpenCategory = (cat: ExamCategory) => {
    setSelectedCategory(cat);
    setCategoryTab('full');
    setSubjectiveFilter('ALL');
    setRoute('category');
  };

  const openPreTestModal = (paper: PublishedPaper) => {
    setDbError('');
    if (paper.languageMode === 'hindi') {
      setChosenLang('hi');
    } else if (paper.languageMode === 'english') {
      setChosenLang('en');
    } else {
      setChosenLang('en');
    }
    setPendingStartPaper(paper);
  };

  const handleLaunchConfirmedTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingStartPaper || isPreparingTest) return;

    const paper = pendingStartPaper;
    let paperQuestions = questions
      .filter((q) => q.paperId === paper.id)
      .sort((a, b) => a.questionNumber - b.questionNumber);

    if (paperQuestions.length === 0) {
      setDbError('This test has no questions yet.');
      setPendingStartPaper(null);
      return;
    }

    const cleanName = candidateNameInput.trim() || 'Candidate';
    try {
      window.localStorage.setItem(CANDIDATE_NAME_KEY, cleanName);
    } catch {
      // Ignore storage failures
    }

    const lockedLang: ExamLanguage =
      paper.languageMode === 'hindi'
        ? 'hi'
        : paper.languageMode === 'english'
        ? 'en'
        : chosenLang;

    // Auto-hydrate any missing Hindi question text or Hindi options (including legacy/Excel uploads)
    if (lockedLang === 'hi') {
      const missingHindi = paperQuestions.filter((q) => {
        if (needsHindiRepairClient(q.questionTextHi, q.questionTextEn, q.subject)) return true;
        return q.optionsEn.some((oEn, idx) =>
          needsHindiRepairClient(q.optionsHi[idx] || '', oEn, q.subject)
        );
      });

      if (missingHindi.length > 0) {
        setIsPreparingTest(true);
        try {
          const translatedMap = new Map<
            string,
            { questionTextHi: string; optionsHi: [string, string, string, string] }
          >();

          for (let start = 0; start < missingHindi.length; start += 25) {
            const slice = missingHindi.slice(start, start + 25);
            const resp = await fetch('/api/translate-questions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                questions: slice.map((q) => ({
                  id: q.id,
                  subject: q.subject,
                  questionTextEn: q.questionTextEn,
                  questionTextHi: q.questionTextHi,
                  optionsEn: q.optionsEn,
                  optionsHi: q.optionsHi,
                })),
              }),
            });
            if (resp.ok) {
              const payload = (await resp.json()) as {
                translations?: Record<
                  string,
                  { questionTextHi: string; optionsHi: [string, string, string, string] }
                >;
              };
              if (payload.translations) {
                Object.entries(payload.translations).forEach(([k, v]) => {
                  translatedMap.set(k, v);
                });
              }
            }
          }

          if (translatedMap.size > 0) {
            const updatedQs: QuestionItem[] = [];
            paperQuestions = paperQuestions.map((q) => {
              const tr = translatedMap.get(q.id);
              if (!tr) return q;
              const nextQHi = needsHindiRepairClient(q.questionTextHi, q.questionTextEn, q.subject)
                ? tr.questionTextHi || q.questionTextHi
                : q.questionTextHi;
              const nextOptsHi: [string, string, string, string] = [
                needsHindiRepairClient(q.optionsHi[0] || '', q.optionsEn[0], q.subject)
                  ? tr.optionsHi[0] || q.optionsHi[0] || ''
                  : q.optionsHi[0] || '',
                needsHindiRepairClient(q.optionsHi[1] || '', q.optionsEn[1], q.subject)
                  ? tr.optionsHi[1] || q.optionsHi[1] || ''
                  : q.optionsHi[1] || '',
                needsHindiRepairClient(q.optionsHi[2] || '', q.optionsEn[2], q.subject)
                  ? tr.optionsHi[2] || q.optionsHi[2] || ''
                  : q.optionsHi[2] || '',
                needsHindiRepairClient(q.optionsHi[3] || '', q.optionsEn[3], q.subject)
                  ? tr.optionsHi[3] || q.optionsHi[3] || ''
                  : q.optionsHi[3] || '',
              ];
              const patched: QuestionItem = {
                ...q,
                questionTextHi: nextQHi,
                optionsHi: nextOptsHi,
              };
              updatedQs.push(patched);
              return patched;
            });

            await Promise.all(updatedQs.map((u) => examRepository.updateQuestion(u)));
            setQuestions((prev) =>
              prev.map((existing) => updatedQs.find((u) => u.id === existing.id) || existing)
            );
          }
        } catch {
          // Proceed cleanly if translation service fails
        } finally {
          setIsPreparingTest(false);
        }
      }
    }

    const isSubj = paper.testType === 'subjective';
    const filterLabel = isSubj
      ? `${paper.primarySubject || paper.subjects[0] || 'Subjective'} · ${paper.topicName || paper.shiftDate} (${paperQuestions.length} Qs)`
      : `Full Mock (${paperQuestions.length} Qs)`;

    setPendingStartPaper(null);
    setActiveResult(null);
    setActiveSession({
      id: paper.id,
      category: paper.category,
      title: paper.title,
      subtitle: isSubj ? `${paper.primarySubject || ''} · ${paper.topicName || ''}` : paper.shiftDate,
      mode: isSubj ? 'subjective' : 'full',
      filterLabel,
      candidateName: cleanName,
      selectedLanguage: lockedLang,
      languageLocked: true,
      durationSeconds: Math.max(60, Math.round(paper.durationMinutes * 60)),
      positiveMarks: paper.positiveMarks,
      negativeMarks: paper.negativeMarks,
      questions: paperQuestions,
    });
  };

  const handleOpenSavedScorecard = (att: AttemptRecord) => {
    const idSet = new Set(att.questionIds || []);
    const matched = questions.filter((q) => idSet.has(q.id));
    setActiveResult({
      attempt: att,
      questions: matched,
    });
  };

  const handleAdminPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    setIsVerifyingPin(true);
    try {
      const res = await fetch('/api/admin/login-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Invalid Admin PIN.');
      }
      setAdminToken(data.token);
      setPinInput('');
      setShowPinModal(false);
      setRoute('admin');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Admin authentication failed.');
    } finally {
      setIsVerifyingPin(false);
    }
  };

  const handleExitAdmin = () => {
    setAdminToken(null);
    setRoute('home');
  };

  // 1. Live CBT Exam Interface
  if (activeSession) {
    return (
      <ErrorBoundary>
        <StudentExamInterface
          session={activeSession}
          onComplete={(attempt, qs) => {
            setActiveSession(null);
            setActiveResult({ attempt, questions: qs });
            void loadDatabase();
          }}
          onExit={() => setActiveSession(null)}
        />
      </ErrorBoundary>
    );
  }

  // 2. Result & Detailed Solutions Analytics View
  if (activeResult) {
    return (
      <ErrorBoundary>
        <div className="min-h-screen bg-[#F8F7F4]">
          <ResultAnalyticsDashboard
            attempt={activeResult.attempt}
            questions={activeResult.questions}
            allAttempts={attempts}
            onBackToPortal={() => setActiveResult(null)}
          />
        </div>
      </ErrorBoundary>
    );
  }

  const modalTopFive = scorecardModalPaper
    ? computeTopScorecardForTest(scorecardModalPaper.id, attempts, 5)
    : [];

  const pendingTopThree = pendingStartPaper
    ? computeTopScorecardForTest(pendingStartPaper.id, attempts, 5)
    : [];

  return (
    <ErrorBoundary>
      <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#F8F7F4] flex flex-col">
        {/* Strict 3-Zone Luxury Top Navigation Bar (Mobile & Laptop Fitted) */}
        <header className="bg-white/95 backdrop-blur border-b border-stone-200 sticky top-0 z-30 w-full">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
            {/* Zone 1: Single-line Brand Wordmark */}
            <button
              type="button"
              onClick={() => setRoute('home')}
              className="flex items-center gap-2 text-left min-w-0 shrink whitespace-nowrap"
            >
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-[#0B132B] text-[#E5C17B] flex items-center justify-center font-luxury font-bold text-base sm:text-lg shrink-0">
                S
              </span>
              <span className="font-luxury text-lg sm:text-2xl font-bold tracking-tight text-[#0B132B] truncate">
                <span className="sm:hidden">Sovereign</span>
                <span className="hidden sm:inline">Sovereign CBT</span>
              </span>
            </button>

            {/* Zone 2: Single-line Navigation Links */}
            <nav className="flex items-center gap-1 sm:gap-4 text-[11px] sm:text-sm font-medium text-slate-600 shrink-0">
              <button
                type="button"
                onClick={() => setRoute('home')}
                className={`px-2 sm:px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  route === 'home' || route === 'category'
                    ? 'text-[#0B132B] bg-stone-100 font-semibold'
                    : 'hover:text-[#0B132B] hover:bg-stone-50'
                }`}
              >
                <span className="sm:hidden">Exams</span>
                <span className="hidden sm:inline">Exam Categories</span>
              </button>
              <button
                type="button"
                onClick={() => setRoute('scorecards')}
                className={`px-2 sm:px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  route === 'scorecards'
                    ? 'text-[#0B132B] bg-stone-100 font-semibold'
                    : 'hover:text-[#0B132B] hover:bg-stone-50'
                }`}
              >
                <span className="sm:hidden">Scores ({attempts.length})</span>
                <span className="hidden sm:inline">My Scorecards ({attempts.length})</span>
              </button>
            </nav>

            {/* Zone 3: Single Discreet Admin Action */}
            <div className="shrink-0">
              {adminToken ? (
                <button
                  type="button"
                  onClick={() => setRoute('admin')}
                  className={`inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors ${
                    route === 'admin'
                      ? 'bg-[#0B132B] text-[#E5C17B]'
                      : 'bg-amber-100 text-amber-950 hover:bg-amber-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Studio</span>
                  <span className="hidden sm:inline">Admin Studio</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPinError('');
                    setShowPinModal(true);
                  }}
                  className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-600 hover:text-[#0B132B] border border-stone-300 rounded-lg hover:bg-stone-50 whitespace-nowrap"
                >
                  <Lock className="w-3 h-3 shrink-0" />
                  <span className="sm:hidden">Admin</span>
                  <span className="hidden sm:inline">Admin Login</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0">
          {route === 'admin' && adminToken ? (
            <AdminDashboard
              adminToken={adminToken}
              onDataChanged={() => {
                void loadDatabase();
              }}
              onExitAdmin={handleExitAdmin}
            />
          ) : route === 'scorecards' ? (
            /* STUDENT SCORECARDS & LEADERBOARD VIEW */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
              <div className="flex items-end justify-between border-b border-stone-200 pb-4">
                <div>
                  <h1 className="font-luxury text-3xl font-bold text-[#0B132B]">
                    My Test Scorecards &amp; Solutions
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Review your attempt history, section accuracy, and Top 5 standings for each test.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRoute('home')}
                  className="text-xs font-semibold text-[#8B6B2E] hover:text-[#0B132B] whitespace-nowrap"
                >
                  Browse Exam Categories →
                </button>
              </div>

              {attempts.length === 0 ? (
                <div className="bg-white border border-stone-200 rounded-xl p-12 text-center space-y-3">
                  <Award className="w-8 h-8 text-[#8B6B2E] mx-auto" />
                  <h2 className="font-luxury text-2xl font-bold text-[#0B132B]">
                    No Tests Attempted Yet
                  </h2>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Select any Exam Category to attempt a Full Mock Test or Subjective Topic-Wise Test.
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-stone-200 rounded-xl divide-y divide-stone-200">
                  {attempts.map((att) => (
                    <div
                      key={att.id}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-stone-50/70"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-semibold text-[#8B6B2E]">{att.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{att.candidateName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{att.languageUsed === 'hi' ? 'हिन्दी' : 'English'}</span>
                        </div>
                        <h3 className="font-display text-base font-bold text-[#0B132B]">
                          {att.examTitle}
                        </h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                          <span>{att.filterLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#0B132B]">
                            Score: {att.score} / {att.maxScore}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Accuracy: {att.accuracy}%</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700">{att.correctCount} Correct</span>
                          <span>/</span>
                          <span className="text-red-700">{att.incorrectCount} Wrong</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenSavedScorecard(att)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B132B] rounded-lg hover:bg-slate-800 self-start sm:self-auto whitespace-nowrap"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#E5C17B]" />
                        Scorecard &amp; Solutions
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : route === 'category' ? (
            /* INSIDE SELECTED EXAM CATEGORY: FULL MOCKS & SUBJECTIVE TOPIC-WISE TESTS */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-7">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-stone-200 pb-6">
                <div>
                  <button
                    type="button"
                    onClick={() => setRoute('home')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#8B6B2E] hover:text-[#0B132B] mb-2"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    All Exam Categories
                  </button>
                  <h1 className="font-luxury text-3xl sm:text-4xl font-bold text-[#0B132B] tracking-tight">
                    {selectedCategory} Examination Suite
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    {CATEGORY_PRESETS[selectedCategory].subtitle} · Default Marking: +
                    {CATEGORY_PRESETS[selectedCategory].positiveMarks} /{' '}
                    {CATEGORY_PRESETS[selectedCategory].negativeLabel}
                  </p>
                </div>

                {/* Quick Category Switcher */}
                <div className="flex flex-wrap gap-1.5">
                  {EXAM_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleOpenCategory(cat)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                        selectedCategory === cat
                          ? 'bg-[#0B132B] text-[#E5C17B] border-[#0B132B]'
                          : 'bg-white text-slate-700 border-stone-200 hover:border-[#8B6B2E]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {dbError && (
                <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">
                  {dbError}
                </div>
              )}

              {/* 2 Distinct Test Modes: Full Mock Tests & Subjective Topic-Wise Tests */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setCategoryTab('full')}
                  className={`p-5 rounded-xl border text-left transition-all ${
                    categoryTab === 'full'
                      ? 'border-[#0B132B] bg-[#0B132B] text-white shadow-sm'
                      : 'border-stone-200 bg-white text-slate-900 hover:border-[#8B6B2E]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold">Full Mock Tests</span>
                    <span
                      className={`font-mono-tabular text-sm font-bold ${
                        categoryTab === 'full' ? 'text-[#E5C17B]' : 'text-[#0B132B]'
                      }`}
                    >
                      {categoryDashboard.fullMocks.length} Tests
                    </span>
                  </div>
                  <p
                    className={`text-xs mt-1.5 ${
                      categoryTab === 'full' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    Complete examination papers uploaded with exact question counts and Top 5 scorecards.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCategoryTab('subjective')}
                  className={`p-5 rounded-xl border text-left transition-all ${
                    categoryTab === 'subjective'
                      ? 'border-[#0B132B] bg-[#0B132B] text-white shadow-sm'
                      : 'border-stone-200 bg-white text-slate-900 hover:border-[#8B6B2E]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold">
                      Subjective &amp; Topic-Wise Tests
                    </span>
                    <span
                      className={`font-mono-tabular text-sm font-bold ${
                        categoryTab === 'subjective' ? 'text-[#E5C17B]' : 'text-[#0B132B]'
                      }`}
                    >
                      {categoryDashboard.subjectiveTests.length} Topics
                    </span>
                  </div>
                  <p
                    className={`text-xs mt-1.5 ${
                      categoryTab === 'subjective' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    Dedicated subject &amp; topic drills uploaded separately with original Hindi/English script preservation.
                  </p>
                </button>
              </div>

              {/* Tab 1: Full Mock Tests */}
              {categoryTab === 'full' && (
                categoryDashboard.fullMocks.length === 0 ? (
                  <div className="bg-white border border-stone-200 rounded-xl p-12 text-center space-y-2">
                    <FileCheck2 className="w-8 h-8 text-[#8B6B2E] mx-auto" />
                    <h2 className="font-luxury text-2xl font-bold text-[#0B132B]">
                      No Full Mock Tests in {selectedCategory} Yet
                    </h2>
                    <p className="text-sm text-slate-500 max-w-md mx-auto">
                      Upload a Full Mock Paper via Admin Login to publish tests here.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {categoryDashboard.fullMocks.map((paper) => {
                      const topEntries = computeTopScorecardForTest(paper.id, attempts, 5);
                      const topScore = topEntries[0];

                      return (
                        <div
                          key={paper.id}
                          className="bg-white border border-stone-200 rounded-xl p-6 flex flex-col justify-between gap-5 hover:border-[#8B6B2E] transition-colors"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between text-xs text-slate-500">
                              <span className="font-semibold text-[#8B6B2E]">
                                {paper.category} · Full Mock
                              </span>
                              <span className="font-mono-tabular">
                                +{paper.positiveMarks} / -{paper.negativeMarks}
                              </span>
                            </div>
                            <h3 className="font-display text-lg font-bold text-[#0B132B] leading-snug">
                              {paper.title}
                            </h3>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {paper.shiftDate} · {paper.questionCount} Questions · {paper.durationMinutes} Mins ·{' '}
                              {getPaperLanguageLabel(paper)}
                            </p>

                            {topScore && (
                              <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-xs text-slate-600">
                                <span className="inline-flex items-center gap-1 font-medium text-[#0B132B]">
                                  <Trophy className="w-3.5 h-3.5 text-[#8B6B2E]" />
                                  Rank #1: {topScore.candidateName}
                                </span>
                                <span className="font-mono-tabular font-semibold text-emerald-700">
                                  {topScore.score}/{topScore.maxScore}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              onClick={() => setScorecardModalPaper(paper)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#0B132B] bg-stone-100 border border-stone-200 rounded-lg hover:bg-stone-200 transition-colors whitespace-nowrap"
                            >
                              <Trophy className="w-3.5 h-3.5 text-[#8B6B2E]" />
                              Top 5 ({topEntries.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => openPreTestModal(paper)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#E5C17B] bg-[#0B132B] rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Start Test
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {/* Tab 2: Subjective & Topic-Wise Tests */}
              {categoryTab === 'subjective' && (
                <div className="space-y-5">
                  {categoryDashboard.subjectiveSubjects.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSubjectiveFilter('ALL')}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          subjectiveFilter === 'ALL'
                            ? 'bg-[#0B132B] text-[#E5C17B] border-[#0B132B]'
                            : 'bg-white text-slate-700 border-stone-200 hover:border-[#8B6B2E]'
                        }`}
                      >
                        All Subjects ({categoryDashboard.subjectiveTests.length})
                      </button>
                      {categoryDashboard.subjectiveSubjects.map((subj) => (
                        <button
                          key={subj}
                          type="button"
                          onClick={() => setSubjectiveFilter(subj)}
                          className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                            subjectiveFilter === subj
                              ? 'bg-[#0B132B] text-[#E5C17B] border-[#0B132B]'
                              : 'bg-white text-slate-700 border-stone-200 hover:border-[#8B6B2E]'
                          }`}
                        >
                          {subj}
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredSubjectiveTests.length === 0 ? (
                    <div className="bg-white border border-stone-200 rounded-xl p-12 text-center space-y-2">
                      <BookMarked className="w-8 h-8 text-[#8B6B2E] mx-auto" />
                      <h2 className="font-luxury text-2xl font-bold text-[#0B132B]">
                        No Subjective Topic Tests in {selectedCategory} Yet
                      </h2>
                      <p className="text-sm text-slate-500 max-w-md mx-auto">
                        Admins can upload separate Subject &amp; Topic-Wise tests (with exact PDF/Excel question counts) from Admin Studio.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                      {filteredSubjectiveTests.map((paper) => {
                        const subjLabel = paper.primarySubject || paper.subjects[0] || 'Subject';
                        const topicLabel = paper.topicName || paper.shiftDate || 'Topic Drill';
                        const topEntries = computeTopScorecardForTest(paper.id, attempts, 5);
                        const topScore = topEntries[0];

                        return (
                          <div
                            key={paper.id}
                            className="bg-white border border-stone-200 rounded-xl p-6 flex flex-col justify-between gap-5 hover:border-[#8B6B2E] transition-colors"
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-center justify-between text-xs text-slate-500">
                                <span className="font-semibold text-[#8B6B2E] truncate">
                                  {subjLabel} · {topicLabel}
                                </span>
                                <span className="font-mono-tabular shrink-0 ml-2">
                                  +{paper.positiveMarks} / -{paper.negativeMarks}
                                </span>
                              </div>
                              <h3 className="font-display text-lg font-bold text-[#0B132B] leading-snug">
                                {paper.title}
                              </h3>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {paper.questionCount} Questions · {paper.durationMinutes} Mins ·{' '}
                                {getPaperLanguageLabel(paper)}
                              </p>

                              {topScore && (
                                <div className="pt-2 border-t border-stone-100 flex items-center justify-between text-xs text-slate-600">
                                  <span className="inline-flex items-center gap-1 font-medium text-[#0B132B]">
                                    <Trophy className="w-3.5 h-3.5 text-[#8B6B2E]" />
                                    Rank #1: {topScore.candidateName}
                                  </span>
                                  <span className="font-mono-tabular font-semibold text-emerald-700">
                                    {topScore.score}/{topScore.maxScore}
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                              <button
                                type="button"
                                onClick={() => setScorecardModalPaper(paper)}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#0B132B] bg-stone-100 border border-stone-200 rounded-lg hover:bg-stone-200 transition-colors whitespace-nowrap"
                              >
                                <Trophy className="w-3.5 h-3.5 text-[#8B6B2E]" />
                                Top 5 ({topEntries.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => openPreTestModal(paper)}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-[#E5C17B] bg-[#0B132B] rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
                              >
                                <Play className="w-3.5 h-3.5" />
                                Start Topic Test
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* LUXURY HOME PAGE: HERO BANNER + EXAM CATEGORIES + FEATURE HIGHLIGHTS */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-12">
              {/* Luxury Editorial Hero Banner */}
              <section className="relative rounded-2xl overflow-hidden bg-[#0B132B] text-white shadow-lg border border-slate-800">
                <img
                  src={HERO_BANNER_IMAGE}
                  alt="Examination Academy Hall"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-55"
                />
                <div
                  className="absolute inset-0 bg-gradient-to-r from-[#0B132B]/95 via-[#0B132B]/85 to-[#0B132B]/45"
                  aria-hidden="true"
                />

                <div className="relative z-10 p-5 sm:p-11 lg:p-14 flex flex-col lg:flex-row lg:items-end justify-between gap-6 sm:gap-8">
                  <div className="max-w-2xl space-y-4 min-w-0">
                    <p className="text-[11px] sm:text-xs font-semibold tracking-[0.16em] sm:tracking-[0.2em] uppercase text-[#E5C17B]">
                      Official CBT Simulator · SSC · RSSB · RPSC · Patwar · VDO
                    </p>
                    <h1 className="font-luxury text-3xl sm:text-5xl lg:text-6xl font-bold text-white leading-[1.08] tracking-tight">
                      Precision Mock Tests &amp; Topic Mastery
                    </h1>
                    <p className="text-sm sm:text-base text-slate-200 leading-relaxed max-w-xl">
                      Select your target examination board, choose your preferred test language before launch, and benchmark yourself against Top 5 Scorecards in an authentic TCS iON exam interface.
                    </p>
                    <div className="pt-2 flex flex-wrap items-center gap-3 sm:gap-4">
                      <a
                        href="#exam-categories"
                        className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-lg bg-[#E5C17B] text-[#0B132B] text-xs sm:text-sm font-semibold hover:bg-[#efd294] transition-colors whitespace-nowrap"
                      >
                        Explore Exam Categories
                        <ArrowRight className="w-4 h-4" />
                      </a>
                      {attempts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setRoute('scorecards')}
                          className="inline-flex items-center gap-2 px-4 sm:px-5 py-2.5 sm:py-3 rounded-lg border border-white/25 text-white text-xs sm:text-sm font-medium hover:bg-white/10 transition-colors whitespace-nowrap"
                        >
                          View My Scorecards ({attempts.length})
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Clean Tabular Summary Strip */}
                  <div className="grid grid-cols-3 gap-3 sm:gap-7 pt-5 lg:pt-0 border-t lg:border-t-0 lg:border-l border-white/15 lg:pl-8 shrink-0 tabular-nums">
                    <div>
                      <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-slate-300">
                        Full Mocks
                      </p>
                      <p className="mt-1 font-luxury text-2xl sm:text-4xl font-bold text-[#E5C17B]">
                        {totalFullMocksCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-slate-300">
                        Subjective
                      </p>
                      <p className="mt-1 font-luxury text-2xl sm:text-4xl font-bold text-white">
                        {totalSubjectiveCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-slate-300">
                        Questions
                      </p>
                      <p className="mt-1 font-luxury text-2xl sm:text-4xl font-bold text-white">
                        {questions.length}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* 8 Clickable Exam Categories Grid */}
              <section id="exam-categories" className="space-y-5 scroll-mt-24">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-stone-200 pb-3">
                  <div>
                    <h2 className="font-luxury text-2xl sm:text-3xl font-bold text-[#0B132B]">
                      Exam Categories
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                      Each board includes dedicated Full Mock Tests and Subjective Topic-Wise Tests with Top 5 Scorecards.
                    </p>
                  </div>
                </div>

                {loadingDb ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {EXAM_CATEGORIES.map((cat) => (
                      <div
                        key={cat}
                        className="h-44 rounded-xl border border-stone-200 bg-white animate-pulse p-5"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {EXAM_CATEGORIES.map((cat) => {
                      const preset = CATEGORY_PRESETS[cat];
                      const counts = categoryCounts[cat];

                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => handleOpenCategory(cat)}
                          className="group bg-white border border-stone-200 rounded-xl p-6 text-left hover:border-[#8B6B2E] hover:shadow-md transition-all flex flex-col justify-between gap-5"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="w-10 h-10 rounded-lg bg-[#0B132B]/5 text-[#0B132B] flex items-center justify-center group-hover:bg-[#0B132B] group-hover:text-[#E5C17B] transition-colors">
                                <FolderKanban className="w-5 h-5" />
                              </span>
                              <span className="text-[11px] font-medium text-slate-500">
                                {preset.negativeLabel}
                              </span>
                            </div>
                            <h3 className="font-luxury text-2xl font-bold text-[#0B132B] pt-1">
                              {preset.label}
                            </h3>
                            <p className="text-xs text-slate-500 line-clamp-1">{preset.subtitle}</p>
                          </div>

                          <div className="pt-3 border-t border-stone-100 flex items-center justify-between text-xs tabular-nums">
                            <div className="text-slate-600">
                              <span className="font-bold text-[#0B132B]">{counts.fullCount}</span> Full ·{' '}
                              <span className="font-bold text-[#8B6B2E]">{counts.subjectiveCount}</span>{' '}
                              Subjective
                            </div>
                            <span className="font-semibold text-[#0B132B] group-hover:text-[#8B6B2E] transition-colors">
                              Open →
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Editorial Exam Features */}
              <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-2">
                  <Clock className="w-5 h-5 text-[#8B6B2E]" />
                  <h3 className="font-display text-sm font-bold text-[#0B132B]">
                    Authentic TCS iON Timer &amp; Palette
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Exact color-coded question states (Answered, Not Answered, Marked for Review) with live countdown auto-submit.
                  </p>
                </div>
                <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-2">
                  <BookOpen className="w-5 h-5 text-[#8B6B2E]" />
                  <h3 className="font-display text-sm font-bold text-[#0B132B]">
                    Pre-Test Medium Lock &amp; Script Integrity
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Pick English or हिन्दी before starting the exam. Hindi &amp; English language subjects remain locked in their native scripts.
                  </p>
                </div>
                <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-2">
                  <Trophy className="w-5 h-5 text-[#8B6B2E]" />
                  <h3 className="font-display text-sm font-bold text-[#0B132B]">
                    Per-Test Top 5 Scorecards
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Every Full Mock and Subjective Topic Test tracks its own Top 5 leaderboard ranked by score, accuracy, and speed.
                  </p>
                </div>
              </section>
            </div>
          )}
        </main>

        {/* Discreet Footer with Admin Login Entry */}
        <footer className="bg-white border-t border-stone-200 py-5 px-4 sm:px-6 mt-auto">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <span>Sovereign CBT · SSC, RSSB, VDO, Patwar, RPSC, SI &amp; CET Examination Suite</span>
            <div className="flex items-center gap-4">
              {adminToken ? (
                <button
                  type="button"
                  onClick={() => setRoute('admin')}
                  className="font-semibold text-[#8B6B2E] hover:underline"
                >
                  Open Admin Studio
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPinError('');
                    setShowPinModal(true);
                  }}
                  className="inline-flex items-center gap-1 hover:text-[#0B132B]"
                >
                  <KeyRound className="w-3 h-3" />
                  Admin Login
                </button>
              )}
            </div>
          </div>
        </footer>

        {/* Pre-Test Start & Language Selection Modal */}
        {pendingStartPaper && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
            <form
              onSubmit={handleLaunchConfirmedTest}
              className="bg-white border border-stone-200 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl"
            >
              <div className="px-6 py-4 bg-[#0B132B] text-white flex items-center justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#E5C17B] font-semibold">
                    {pendingStartPaper.category} ·{' '}
                    {pendingStartPaper.testType === 'subjective'
                      ? `${pendingStartPaper.primarySubject || 'Subjective'} · ${pendingStartPaper.topicName || 'Topic'}`
                      : 'Full Mock Examination'}
                  </p>
                  <h3 className="font-display font-bold text-base mt-0.5">
                    {pendingStartPaper.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingStartPaper(null)}
                  className="text-slate-300 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                <div className="grid grid-cols-3 gap-3 bg-stone-50 border border-stone-200 rounded-xl p-3.5 text-center tabular-nums text-xs">
                  <div>
                    <p className="text-slate-500">Questions</p>
                    <p className="font-bold text-[#0B132B] text-sm mt-0.5">
                      {pendingStartPaper.questionCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Duration</p>
                    <p className="font-bold text-[#0B132B] text-sm mt-0.5">
                      {pendingStartPaper.durationMinutes} Mins
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Marking</p>
                    <p className="font-bold text-[#0B132B] text-sm mt-0.5">
                      +{pendingStartPaper.positiveMarks} / -{pendingStartPaper.negativeMarks}
                    </p>
                  </div>
                </div>

                {/* Candidate Name */}
                <div>
                  <label
                    htmlFor="pretest-candidate-name"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Candidate Name (Recorded on Top 5 Scorecard)
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="pretest-candidate-name"
                      type="text"
                      required
                      value={candidateNameInput}
                      onChange={(e) => setCandidateNameInput(e.target.value)}
                      placeholder="Enter your full name"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B132B]"
                    />
                  </div>
                </div>

                {/* Pre-Test Language Selection (Zero Mid-Test Language Toggle) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#8B6B2E]" />
                      Select Examination Medium
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Locked once test starts
                    </span>
                  </div>

                  {pendingStartPaper.languageMode === 'bilingual' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setChosenLang('en')}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          chosenLang === 'en'
                            ? 'border-[#0B132B] bg-[#0B132B] text-white'
                            : 'border-stone-300 bg-white text-slate-800 hover:border-[#8B6B2E]'
                        }`}
                      >
                        <p className="text-sm font-bold">English</p>
                        <p
                          className={`text-[11px] mt-0.5 ${
                            chosenLang === 'en' ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          Questions &amp; options in English
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setChosenLang('hi')}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          chosenLang === 'hi'
                            ? 'border-[#0B132B] bg-[#0B132B] text-white'
                            : 'border-stone-300 bg-white text-slate-800 hover:border-[#8B6B2E]'
                        }`}
                      >
                        <p className="text-sm font-bold">हिन्दी (Hindi)</p>
                        <p
                          className={`text-[11px] mt-0.5 ${
                            chosenLang === 'hi' ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          प्रश्न और विकल्प हिन्दी में
                        </p>
                      </button>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50 text-xs text-slate-700">
                      This paper is fixed to{' '}
                      <span className="font-bold text-[#0B132B]">
                        {pendingStartPaper.languageMode === 'hindi' ? 'हिन्दी (Hindi)' : 'English'}
                      </span>{' '}
                      medium by the test administrator.
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Note: Dedicated Hindi &amp; English language-subject questions always remain in their original script regardless of test medium.
                  </p>
                </div>

                {pendingTopThree.length > 0 && (
                  <div className="border-t border-stone-200 pt-3">
                    <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
                      <Trophy className="w-3.5 h-3.5 text-[#8B6B2E]" />
                      Current Top Scorer: {pendingTopThree[0].candidateName} ({pendingTopThree[0].score}/
                      {pendingTopThree[0].maxScore})
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={isPreparingTest}
                    onClick={() => setPendingStartPaper(null)}
                    className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isPreparingTest}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-[#E5C17B] bg-[#0B132B] rounded-lg hover:bg-slate-800 disabled:opacity-75"
                  >
                    {isPreparingTest ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Preparing Hindi Options...
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4" />
                        Begin Examination
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Per-Test Top 5 Scorecard Modal */}
        {scorecardModalPaper && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
            <div className="bg-white border border-stone-200 rounded-2xl max-w-xl w-full overflow-hidden shadow-2xl">
              <div className="px-6 py-4 bg-[#0B132B] text-white flex items-center justify-between">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Trophy className="w-5 h-5 text-[#E5C17B] shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-display font-bold text-base truncate">
                      Top 5 Scorecard — {scorecardModalPaper.title}
                    </h3>
                    <p className="text-[11px] text-slate-300 truncate">
                      {scorecardModalPaper.category} ·{' '}
                      {scorecardModalPaper.testType === 'subjective'
                        ? `${scorecardModalPaper.primarySubject || ''} · ${scorecardModalPaper.topicName || ''}`
                        : 'Full Mock'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setScorecardModalPaper(null)}
                  className="text-slate-300 hover:text-white shrink-0 ml-2"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {modalTopFive.length === 0 ? (
                  <div className="py-8 text-center space-y-2">
                    <Award className="w-8 h-8 text-[#8B6B2E] mx-auto" />
                    <p className="text-sm font-semibold text-[#0B132B]">
                      No Top 5 Entries Recorded Yet
                    </p>
                    <p className="text-xs text-slate-500">
                      Be the first candidate to complete this test and set the Rank #1 score.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-stone-200 rounded-xl">
                    <table className="w-full text-xs sm:text-sm text-left">
                      <thead className="bg-stone-50 text-xs font-semibold text-slate-600 border-b border-stone-200">
                        <tr>
                          <th className="px-4 py-2.5">Rank</th>
                          <th className="px-4 py-2.5">Candidate</th>
                          <th className="px-3 py-2.5 text-right">Score</th>
                          <th className="px-3 py-2.5 text-right">Accuracy</th>
                          <th className="px-4 py-2.5 text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200 tabular-nums">
                        {modalTopFive.map((entry, idx) => (
                          <tr key={entry.id} className="hover:bg-stone-50">
                            <td className="px-4 py-2.5 font-mono-tabular font-bold text-[#0B132B]">
                              #{idx + 1}
                            </td>
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {entry.candidateName}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono-tabular font-semibold text-[#0B132B]">
                              {entry.score}/{entry.maxScore}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono-tabular text-emerald-700">
                              {entry.accuracy}%
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono-tabular text-slate-500">
                              {formatDurationShort(entry.timeTakenSeconds)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setScorecardModalPaper(null)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = scorecardModalPaper;
                      setScorecardModalPaper(null);
                      openPreTestModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#E5C17B] bg-[#0B132B] rounded-lg hover:bg-slate-800"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Attempt This Test
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Admin PIN Modal */}
        {showPinModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
            <form
              onSubmit={(e) => void handleAdminPinSubmit(e)}
              className="bg-white border border-stone-200 rounded-2xl max-w-sm w-full overflow-hidden shadow-2xl"
            >
              <div className="px-5 py-4 bg-[#0B132B] text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#E5C17B]" />
                  <h3 className="font-display font-bold text-sm">Admin Studio Access</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPinModal(false)}
                  className="text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs text-slate-600">
                  Enter the Admin PIN to upload Full Mock or Subjective Topic Tests via PDF or Excel, edit questions, and manage backups.
                </p>

                {pinError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {pinError}
                  </p>
                )}

                <div>
                  <label htmlFor="admin-pin-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin PIN
                  </label>
                  <input
                    id="admin-pin-input"
                    type="password"
                    autoFocus
                    required
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="Enter PIN (default: 1234)"
                    className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0B132B]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPinModal(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isVerifyingPin}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#E5C17B] bg-[#0B132B] rounded-lg hover:bg-slate-800 disabled:opacity-60"
                  >
                    {isVerifyingPin && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Unlock Admin
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
