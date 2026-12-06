import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BarChart3,
  BookMarked,
  BookOpen,
  Clock,
  FileCheck2,
  FolderKanban,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ActiveTestSession,
  AttemptRecord,
  CATEGORY_PRESETS,
  EXAM_CATEGORIES,
  ExamCategory,
  LockedBatchMock,
  PublishedPaper,
  QuestionItem,
  SUBJECT_BATCH_SIZE,
  TOPIC_BATCH_SIZE,
} from './types';
import {
  computeAllCategoryCounts,
  computeCategoryDashboard,
  examRepository,
} from './lib/examStorage';
import { AdminDashboard } from './components/AdminDashboard';
import { StudentExamInterface } from './components/StudentExamInterface';
import { ResultAnalyticsDashboard } from './components/ResultAnalyticsDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';

type CategoryTab = 'full' | 'subject' | 'topic';
type MainRoute = 'home' | 'category' | 'scorecards' | 'admin';

export default function App() {
  // Default landing view is strictly Student Mode
  const [route, setRoute] = useState<MainRoute>('home');
  const [selectedCategory, setSelectedCategory] = useState<ExamCategory>('RSSB');
  const [categoryTab, setCategoryTab] = useState<CategoryTab>('full');
  const [topicSubjectFilter, setTopicSubjectFilter] = useState<string>('ALL');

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

  const topicSubjectsInCategory = useMemo(
    () => Array.from(new Set(categoryDashboard.topicMocks.map((m) => m.subject))),
    [categoryDashboard.topicMocks]
  );

  const filteredTopicMocks = useMemo(() => {
    if (topicSubjectFilter === 'ALL') return categoryDashboard.topicMocks;
    return categoryDashboard.topicMocks.filter((m) => m.subject === topicSubjectFilter);
  }, [categoryDashboard.topicMocks, topicSubjectFilter]);

  const handleOpenCategory = (cat: ExamCategory) => {
    setSelectedCategory(cat);
    setCategoryTab('full');
    setTopicSubjectFilter('ALL');
    setRoute('category');
  };

  const handleStartFullMock = (paper: PublishedPaper) => {
    const paperQuestions = questions
      .filter((q) => q.paperId === paper.id)
      .sort((a, b) => a.questionNumber - b.questionNumber);

    if (paperQuestions.length === 0) {
      setDbError('This mock paper has no questions.');
      return;
    }

    setActiveResult(null);
    setActiveSession({
      id: paper.id,
      category: paper.category,
      title: paper.title,
      subtitle: paper.shiftDate,
      mode: 'full',
      filterLabel: `Full-Length Mock (${paperQuestions.length} Qs)`,
      durationSeconds: Math.max(60, Math.round(paper.durationMinutes * 60)),
      positiveMarks: paper.positiveMarks,
      negativeMarks: paper.negativeMarks,
      questions: paperQuestions,
    });
  };

  const handleStartLockedBatchMock = (mock: LockedBatchMock) => {
    const idSet = new Set(mock.questionIds);
    const batchQs = questions.filter((q) => idSet.has(q.id));
    if (batchQs.length === 0) {
      setDbError('Questions for this mock batch could not be loaded.');
      return;
    }

    setActiveResult(null);
    setActiveSession({
      id: mock.id,
      category: mock.category,
      title: mock.title,
      subtitle: mock.mode === 'subject' ? `${mock.subject} · ${mock.category}` : `${mock.topic} · ${mock.subject}`,
      mode: mock.mode,
      filterLabel: mock.mode === 'subject' ? `${mock.subject} (40 Qs)` : `${mock.topic} (25 Qs)`,
      durationSeconds: Math.max(60, mock.durationMinutes * 60),
      positiveMarks: mock.positiveMarks,
      negativeMarks: mock.negativeMarks,
      questions: batchQs,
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
        <div className="min-h-screen bg-slate-50">
          <ResultAnalyticsDashboard
            attempt={activeResult.attempt}
            questions={activeResult.questions}
            onBackToPortal={() => setActiveResult(null)}
          />
        </div>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 flex flex-col">
        {/* Top Student Navbar + Discreet Admin Login */}
        <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setRoute('home')}
              className="flex items-center gap-2.5 text-left shrink-0"
            >
              <span className="w-8 h-8 rounded-lg bg-[#1e3a8a] text-white flex items-center justify-center font-display font-bold text-sm">
                CBT
              </span>
              <div>
                <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 block leading-none">
                  Exam CBT Portal
                </span>
                <span className="text-[11px] text-slate-500 hidden sm:block">
                  SSC · RSSB · RPSC · Patwar · VDO · SI · CET
                </span>
              </div>
            </button>

            <nav className="flex items-center gap-2 sm:gap-5 text-xs sm:text-sm font-medium text-slate-600">
              <button
                type="button"
                onClick={() => setRoute('home')}
                className={`px-2.5 py-1.5 rounded-lg whitespace-nowrap transition-colors ${
                  route === 'home' || route === 'category'
                    ? 'text-blue-900 bg-blue-50 font-semibold'
                    : 'hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                Exam Categories
              </button>
              <button
                type="button"
                onClick={() => setRoute('scorecards')}
                className={`px-2.5 py-1.5 rounded-lg whitespace-nowrap transition-colors ${
                  route === 'scorecards'
                    ? 'text-blue-900 bg-blue-50 font-semibold'
                    : 'hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                My Scorecards ({attempts.length})
              </button>

              {adminToken ? (
                <button
                  type="button"
                  onClick={() => setRoute('admin')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    route === 'admin'
                      ? 'bg-amber-600 text-white'
                      : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin Studio
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPinError('');
                    setShowPinModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  <Lock className="w-3 h-3" />
                  Admin Login
                </button>
              )}
            </nav>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="flex-1">
          {route === 'admin' && adminToken ? (
            <AdminDashboard
              adminToken={adminToken}
              onDataChanged={() => {
                void loadDatabase();
              }}
              onExitAdmin={handleExitAdmin}
            />
          ) : route === 'scorecards' ? (
            /* STUDENT SCORECARDS VIEW */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
              <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-slate-900">
                    My Test Scorecards &amp; Solutions
                  </h1>
                  <p className="text-sm text-slate-600 mt-1">
                    Review accuracy, negative marks breakdown, and bilingual AI solutions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRoute('home')}
                  className="text-xs font-semibold text-blue-800 hover:underline"
                >
                  Browse Mock Tests →
                </button>
              </div>

              {attempts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <Award className="w-8 h-8 text-slate-400 mx-auto" />
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    No Mock Tests Attempted Yet
                  </h2>
                  <p className="text-sm text-slate-600">
                    Pick an exam category and attempt any Full-Length, Subject-Wise, or Topic-Wise mock test.
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                  {attempts.map((att) => (
                    <div
                      key={att.id}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-blue-50 text-blue-800">
                            {att.category}
                          </span>
                          <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                            {att.examTitle}
                          </h3>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                          <span>{att.filterLabel}</span>
                          <span>·</span>
                          <span className="font-semibold text-blue-800">
                            Score: {att.score} / {att.maxScore}
                          </span>
                          <span>·</span>
                          <span>Accuracy: {att.accuracy}%</span>
                          <span>·</span>
                          <span className="text-emerald-700">{att.correctCount} Correct</span>
                          <span>/</span>
                          <span className="text-red-700">{att.incorrectCount} Wrong</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenSavedScorecard(att)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 self-start sm:self-auto"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        View Scorecard &amp; Solutions
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : route === 'category' ? (
            /* INSIDE SELECTED EXAM CATEGORY: 3 TABS (Full / 40Q Subject / 25Q Topic) */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
                <div>
                  <button
                    type="button"
                    onClick={() => setRoute('home')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 hover:underline mb-2"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    All Exam Categories
                  </button>
                  <div className="flex items-center gap-3">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                      {selectedCategory} Mock Tests
                    </h1>
                    <span className="px-2.5 py-0.5 text-xs font-semibold bg-slate-100 text-slate-700 rounded">
                      {CATEGORY_PRESETS[selectedCategory].negativeLabel}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 mt-1">
                    {CATEGORY_PRESETS[selectedCategory].subtitle} · Bilingual Hindi &amp; English CBT Simulator
                  </p>
                </div>

                {/* Quick Switch Category */}
                <div className="flex flex-wrap gap-1.5">
                  {EXAM_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleOpenCategory(cat)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        selectedCategory === cat
                          ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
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

              {/* 3 Clear Tabs Inside Category */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setCategoryTab('full')}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    categoryTab === 'full'
                      ? 'border-blue-800 bg-blue-50/70 ring-1 ring-blue-800'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">Full-Length Mocks</span>
                    <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-900">
                      {categoryDashboard.fullMocks.length}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Complete official papers (100 / 150 / 200 Qs)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCategoryTab('subject')}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    categoryTab === 'subject'
                      ? 'border-blue-800 bg-blue-50/70 ring-1 ring-blue-800'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">Subject-Wise Mocks</span>
                    <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                      {categoryDashboard.subjectMocks.length}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {SUBJECT_BATCH_SIZE} Questions per mock · Strict single subjects
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCategoryTab('topic')}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    categoryTab === 'topic'
                      ? 'border-blue-800 bg-blue-50/70 ring-1 ring-blue-800'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900">Topic-Wise Mocks</span>
                    <span className="font-mono-tabular text-xs font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-900">
                      {categoryDashboard.topicMocks.length}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {TOPIC_BATCH_SIZE} Questions per mock · Micro-topic drills
                  </p>
                </button>
              </div>

              {/* Tab Content: a) Full-Length Mocks */}
              {categoryTab === 'full' && (
                categoryDashboard.fullMocks.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                    <FileCheck2 className="w-8 h-8 text-slate-400 mx-auto" />
                    <h2 className="font-display text-base font-bold text-slate-900">
                      No Full-Length {selectedCategory} Mocks Available Yet
                    </h2>
                    <p className="text-sm text-slate-500 max-w-md mx-auto">
                      Full-length papers for {selectedCategory} will appear here once published.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {categoryDashboard.fullMocks.map((paper) => (
                      <div
                        key={paper.id}
                        className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-blue-800">{paper.category} · Full Mock</span>
                            <span className="font-mono-tabular text-slate-500">
                              +{paper.positiveMarks} / -{paper.negativeMarks}
                            </span>
                          </div>
                          <h3 className="font-display text-lg font-bold text-slate-900 leading-snug">
                            {paper.title}
                          </h3>
                          <p className="text-xs text-slate-500">
                            {paper.shiftDate} · {paper.questionCount} Questions · {paper.durationMinutes} Mins
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleStartFullMock(paper)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#1e3a8a] rounded-lg hover:bg-blue-900 transition-colors"
                        >
                          <Play className="w-4 h-4" />
                          Start Full-Length Mock
                        </button>
                      </div>
                    ))}
                  </div>
                )
              )}

              {/* Tab Content: b) Subject-Wise Mocks (40 Qs per mock) */}
              {categoryTab === 'subject' && (
                categoryDashboard.subjectMocks.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                    <Layers className="w-8 h-8 text-slate-400 mx-auto" />
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Subject-Wise Mocks Unlock at {SUBJECT_BATCH_SIZE} Questions Each
                    </h2>
                    <p className="text-sm text-slate-500 max-w-lg mx-auto">
                      {categoryDashboard.subjectPools.length > 0
                        ? `Current ${selectedCategory} bank has questions collecting toward the 40-question threshold (${categoryDashboard.subjectPools
                            .slice(0, 4)
                            .map((p) => `${p.subject}: ${p.totalQuestions}/${SUBJECT_BATCH_SIZE}`)
                            .join(', ')}).`
                        : `No ${selectedCategory} questions have been published yet.`}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {categoryDashboard.subjectMocks.map((mock) => (
                      <div
                        key={mock.id}
                        className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                      >
                        <div className="space-y-2">
                          <span className="text-xs font-bold text-emerald-700">
                            {mock.category} · Subject Mock #{mock.batchIndex}
                          </span>
                          <h3 className="font-display text-lg font-bold text-slate-900">
                            {mock.title}
                          </h3>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {mock.questionCount} Qs · {mock.durationMinutes} Mins · +{mock.positiveMarks} / -{mock.negativeMarks}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleStartLockedBatchMock(mock)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors"
                        >
                          <Play className="w-4 h-4" />
                          Start 40-Q Subject Mock
                        </button>
                      </div>
                    ))}
                  </div>
                )
              )}

              {/* Tab Content: c) Topic-Wise Mocks (25 Qs per mock) */}
              {categoryTab === 'topic' && (
                <div className="space-y-4">
                  {topicSubjectsInCategory.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTopicSubjectFilter('ALL')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                          topicSubjectFilter === 'ALL'
                            ? 'bg-blue-800 text-white border-blue-800'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        All Subjects ({categoryDashboard.topicMocks.length})
                      </button>
                      {topicSubjectsInCategory.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setTopicSubjectFilter(s)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                            topicSubjectFilter === s
                              ? 'bg-blue-800 text-white border-blue-800'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredTopicMocks.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                      <BookMarked className="w-8 h-8 text-slate-400 mx-auto" />
                      <h2 className="font-display text-base font-bold text-slate-900">
                        Topic-Wise Mocks Unlock at {TOPIC_BATCH_SIZE} Questions Each
                      </h2>
                      <p className="text-sm text-slate-500 max-w-lg mx-auto">
                        {categoryDashboard.topicPools.length > 0
                          ? `Questions are pooling by topic (${categoryDashboard.topicPools
                              .slice(0, 4)
                              .map((p) => `${p.topic}: ${p.totalQuestions}/${TOPIC_BATCH_SIZE}`)
                              .join(', ')}).`
                          : `No ${selectedCategory} topic pools exist yet.`}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                      {filteredTopicMocks.map((mock) => (
                        <div
                          key={mock.id}
                          className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                        >
                          <div className="space-y-2">
                            <span className="text-xs font-bold text-indigo-700">
                              {mock.subject} · Topic Mock #{mock.batchIndex}
                            </span>
                            <h3 className="font-display text-lg font-bold text-slate-900">
                              {mock.title}
                            </h3>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {mock.questionCount} Qs · {mock.durationMinutes} Mins · +{mock.positiveMarks} / -{mock.negativeMarks}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleStartLockedBatchMock(mock)}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 transition-colors"
                          >
                            <Play className="w-4 h-4" />
                            Start 25-Q Topic Mock
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* HOME PAGE: CLEAN EXAM CATEGORY DASHBOARD (DEFAULT STUDENT VIEW) */
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-10">
              {/* Hero Strip */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-2.5 max-w-2xl">
                  <span className="inline-block text-xs font-bold text-blue-800 uppercase tracking-wider">
                    Official TCS iON / RSSB CBT Simulator
                  </span>
                  <h1 className="font-display text-2xl sm:text-4xl font-bold text-slate-900 tracking-tight">
                    Choose Your Target Exam Category
                  </h1>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    Select your exam board below to practice Full-Length Mock Papers, 40-Question Subject Mocks, and 25-Question Topic Drills with Hindi/English toggle and official negative marking.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-3 shrink-0 bg-slate-50 border border-slate-200 rounded-xl p-4 text-center tabular-nums">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Full Mocks</p>
                    <p className="text-xl font-bold text-slate-900">{papers.length}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Question Bank</p>
                    <p className="text-xl font-bold text-blue-800">{questions.length}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Your Attempts</p>
                    <p className="text-xl font-bold text-emerald-700">{attempts.length}</p>
                  </div>
                </div>
              </div>

              {/* 8 Clickable Exam Categories Grid */}
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Exam Categories
                  </h2>
                  <span className="text-xs text-slate-500">
                    Click any category to view Full, Subject (40 Qs), &amp; Topic (25 Qs) mocks
                  </span>
                </div>

                {loadingDb ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {EXAM_CATEGORIES.map((cat) => (
                      <div
                        key={cat}
                        className="h-44 rounded-xl border border-slate-200 bg-white animate-pulse p-5"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {EXAM_CATEGORIES.map((cat) => {
                      const preset = CATEGORY_PRESETS[cat];
                      const counts = categoryCounts[cat];
                      const totalAvailableMocks =
                        counts.fullCount + counts.subjectMockCount + counts.topicMockCount;

                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => handleOpenCategory(cat)}
                          className="group bg-white border border-slate-200 rounded-xl p-6 text-left hover:border-blue-800 hover:shadow-md transition-all flex flex-col justify-between gap-5"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="w-10 h-10 rounded-lg bg-blue-50 text-blue-800 flex items-center justify-center group-hover:bg-[#1e3a8a] group-hover:text-white transition-colors">
                                <FolderKanban className="w-5 h-5" />
                              </span>
                              <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                {preset.negativeLabel}
                              </span>
                            </div>
                            <h3 className="font-display text-xl font-bold text-slate-900 pt-1">
                              {preset.label}
                            </h3>
                            <p className="text-xs text-slate-500 line-clamp-1">{preset.subtitle}</p>
                          </div>

                          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs tabular-nums">
                            <div className="text-slate-600">
                              <span className="font-bold text-slate-900">{counts.fullCount}</span> Full ·{' '}
                              <span className="font-bold text-emerald-700">{counts.subjectMockCount}</span> Subj ·{' '}
                              <span className="font-bold text-indigo-700">{counts.topicMockCount}</span> Topic
                            </div>
                            <span className="font-semibold text-blue-800 group-hover:translate-x-0.5 transition-transform">
                              {totalAvailableMocks > 0 ? 'Open →' : 'View →'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Student Feature Highlights */}
              <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                  <Clock className="w-5 h-5 text-blue-800" />
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Real Exam Timer &amp; TCS iON Palette
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Exact color/shape status tracking (Answered, Not Answered, Marked for Review) with live countdown auto-submit.
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                  <BookOpen className="w-5 h-5 text-blue-800" />
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Bilingual Hindi &amp; English Toggle
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Switch cleanly between English, हिन्दी (Devanagari), or Both side-by-side at any point during the exam.
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
                  <BarChart3 className="w-5 h-5 text-blue-800" />
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Scorecard &amp; Negative Marking Analytics
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Instant section accuracy breakdown, official negative mark deduction, and bilingual AI solution walkthroughs.
                  </p>
                </div>
              </section>
            </div>
          )}
        </main>

        {/* Discreet Footer with Admin Login Entry */}
        <footer className="bg-white border-t border-slate-200 py-5 px-4 sm:px-6 mt-auto">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
            <span>Exam CBT Portal · SSC, RSSB, VDO, Patwar, RPSC, SI &amp; CET Practice Simulator</span>
            <div className="flex items-center gap-4">
              {adminToken ? (
                <button
                  type="button"
                  onClick={() => setRoute('admin')}
                  className="font-semibold text-amber-800 hover:underline"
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
                  className="inline-flex items-center gap-1 hover:text-slate-800"
                >
                  <KeyRound className="w-3 h-3" />
                  Admin Login
                </button>
              )}
            </div>
          </div>
        </footer>

        {/* Admin PIN Modal */}
        {showPinModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
            <form
              onSubmit={(e) => void handleAdminPinSubmit(e)}
              className="bg-white border border-slate-200 rounded-xl max-w-sm w-full overflow-hidden shadow-xl"
            >
              <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-400" />
                  <h3 className="font-display font-bold text-sm">Admin Dashboard Access</h3>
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
                  Enter the Admin PIN to unlock PDF Upload, Excel Import/Export, Question Bank Manager, and JSON Backups.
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
                    className="w-full px-3.5 py-2.5 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-800"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPinModal(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isVerifyingPin}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 disabled:opacity-60"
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
