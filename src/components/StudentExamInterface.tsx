import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  FileSpreadsheet,
  Globe,
  HelpCircle,
  X,
} from 'lucide-react';
import {
  ActiveTestSession,
  AttemptRecord,
  LanguageMode,
  OptionLetter,
  QuestionItem,
  QuestionPaletteStatus,
  SectionPerformance,
} from '../types';
import { examRepository, makeUniqueId } from '../lib/examStorage';
import { DiagramPreview, MathText } from './MathText';

interface StudentExamInterfaceProps {
  studentName?: string;
  session: ActiveTestSession;
  onComplete: (attempt: AttemptRecord, questions: QuestionItem[]) => void;
  onExit: () => void;
}

const CANDIDATE_AVATAR = '/src/assets/images/student_avatar_default_1796496506552.jpg';

function formatTimer(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const StudentExamInterface: React.FC<StudentExamInterfaceProps> = ({
  studentName = 'Candidate',
  session,
  onComplete,
  onExit,
}) => {
  const questions = session.questions;

  const hasAnyHindi = useMemo(
    () =>
      questions.some(
        (q) => Boolean(q.questionTextHi?.trim()) && q.questionTextHi.trim() !== q.questionTextEn.trim()
      ),
    [questions]
  );

  const sections = useMemo(() => {
    const seen: string[] = [];
    questions.forEach((q) => {
      if (!seen.includes(q.subject)) seen.push(q.subject);
    });
    return seen;
  }, [questions]);

  const [activeSection, setActiveSection] = useState<string>(sections[0] || '');
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [language, setLanguage] = useState<LanguageMode>(hasAnyHindi ? 'both' : 'en');
  const [timeLeft, setTimeLeft] = useState<number>(session.durationSeconds);

  const [answers, setAnswers] = useState<Record<string, OptionLetter>>({});
  const [markedSet, setMarkedSet] = useState<Set<string>>(() => new Set());
  const [visitedSet, setVisitedSet] = useState<Set<string>>(() => {
    const s = new Set<string>();
    if (questions[0]) s.add(questions[0].id);
    return s;
  });

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showInstructionsModal, setShowInstructionsModal] = useState(false);
  const [showPaperModal, setShowPaperModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittedRef = useRef(false);
  const currentQuestion = questions[currentIndex];

  useEffect(() => {
    if (currentQuestion && currentQuestion.subject !== activeSection) {
      setActiveSection(currentQuestion.subject);
    }
  }, [currentQuestion, activeSection]);

  const markVisited = useCallback((qId: string) => {
    setVisitedSet((prev) => {
      if (prev.has(qId)) return prev;
      const next = new Set(prev);
      next.add(qId);
      return next;
    });
  }, []);

  const getQuestionStatus = useCallback(
    (qId: string): QuestionPaletteStatus => {
      const hasAnswer = Boolean(answers[qId]);
      const isMarked = markedSet.has(qId);
      const isVisited = visitedSet.has(qId);

      if (hasAnswer && isMarked) return 'answered_marked';
      if (isMarked) return 'marked';
      if (hasAnswer) return 'answered';
      if (isVisited) return 'not_answered';
      return 'not_visited';
    },
    [answers, markedSet, visitedSet]
  );

  const statusCounts = useMemo(() => {
    const counts = {
      answered: 0,
      not_answered: 0,
      marked: 0,
      answered_marked: 0,
      not_visited: 0,
    };
    questions.forEach((q) => {
      const st = getQuestionStatus(q.id);
      counts[st] += 1;
    });
    return counts;
  }, [questions, getQuestionStatus]);

  const sectionQuestions = useMemo(() => {
    return questions
      .map((q, idx) => ({ q, globalIndex: idx }))
      .filter(({ q }) => q.subject === activeSection);
  }, [questions, activeSection]);

  const submitFinalTest = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setIsSubmitting(true);

    const pos = session.positiveMarks;
    const neg = session.negativeMarks;

    let correctCount = 0;
    let incorrectCount = 0;
    let attemptedCount = 0;

    const sectionMap = new Map<
      string,
      { total: number; attempted: number; correct: number; incorrect: number; score: number; maxScore: number }
    >();

    sections.forEach((sec) => {
      sectionMap.set(sec, {
        total: 0,
        attempted: 0,
        correct: 0,
        incorrect: 0,
        score: 0,
        maxScore: 0,
      });
    });

    questions.forEach((q) => {
      const sec = sectionMap.get(q.subject)!;
      sec.total += 1;
      sec.maxScore += pos;
      const selected = answers[q.id];
      if (selected) {
        attemptedCount += 1;
        sec.attempted += 1;
        if (selected === q.correctOption) {
          correctCount += 1;
          sec.correct += 1;
          sec.score += pos;
        } else {
          incorrectCount += 1;
          sec.incorrect += 1;
          sec.score -= neg;
        }
      }
    });

    const totalScore = Number((correctCount * pos - incorrectCount * neg).toFixed(2));
    const maxScore = Number((questions.length * pos).toFixed(2));
    const accuracy =
      attemptedCount > 0 ? Number(((correctCount / attemptedCount) * 100).toFixed(1)) : 0;
    const timeTakenSeconds = Math.max(0, session.durationSeconds - timeLeft);

    const sectionStats: SectionPerformance[] = Array.from(sectionMap.entries()).map(
      ([subject, s]) => ({
        subject,
        total: s.total,
        attempted: s.attempted,
        correct: s.correct,
        incorrect: s.incorrect,
        score: Number(s.score.toFixed(2)),
        maxScore: Number(s.maxScore.toFixed(2)),
        accuracy: s.attempted > 0 ? Number(((s.correct / s.attempted) * 100).toFixed(1)) : 0,
      })
    );

    const attemptPayload: AttemptRecord = {
      id: makeUniqueId('att'),
      category: session.category,
      examId: session.id,
      examTitle: session.title,
      mode: session.mode,
      filterLabel: session.filterLabel,
      positiveMarks: pos,
      negativeMarks: neg,
      score: totalScore,
      maxScore,
      accuracy,
      totalQuestions: questions.length,
      attemptedCount,
      correctCount,
      incorrectCount,
      timeTakenSeconds,
      answers,
      sectionStats,
      questionIds: questions.map((q) => q.id),
      submittedAt: Date.now(),
    };

    try {
      await examRepository.saveAttempt(attemptPayload);
    } catch {
      // Surface results immediately even if storage fails
    } finally {
      setIsSubmitting(false);
      onComplete(attemptPayload, questions);
    }
  }, [answers, onComplete, questions, sections, session, timeLeft]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void submitFinalTest();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [submitFinalTest]);

  const jumpToQuestion = (globalIdx: number) => {
    if (globalIdx < 0 || globalIdx >= questions.length) return;
    const target = questions[globalIdx];
    markVisited(target.id);
    setCurrentIndex(globalIdx);
    setActiveSection(target.subject);
  };

  const handleSectionSwitch = (sec: string) => {
    setActiveSection(sec);
    const firstInSec = questions.findIndex((q) => q.subject === sec);
    if (firstInSec !== -1) {
      markVisited(questions[firstInSec].id);
      setCurrentIndex(firstInSec);
    }
  };

  const handleSelectOption = (letter: OptionLetter) => {
    if (!currentQuestion) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: letter }));
  };

  const handleClearResponse = () => {
    if (!currentQuestion) return;
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[currentQuestion.id];
      return next;
    });
  };

  const handleSaveAndNext = () => {
    if (!currentQuestion) return;
    setMarkedSet((prev) => {
      if (!prev.has(currentQuestion.id)) return prev;
      const next = new Set(prev);
      next.delete(currentQuestion.id);
      return next;
    });
    const nextIdx = currentIndex + 1 < questions.length ? currentIndex + 1 : 0;
    jumpToQuestion(nextIdx);
  };

  const handleMarkForReviewAndNext = () => {
    if (!currentQuestion) return;
    setMarkedSet((prev) => {
      const next = new Set(prev);
      next.add(currentQuestion.id);
      return next;
    });
    const nextIdx = currentIndex + 1 < questions.length ? currentIndex + 1 : 0;
    jumpToQuestion(nextIdx);
  };

  if (!currentQuestion) return null;

  const hasDistinctHindiQuestion =
    Boolean(currentQuestion.questionTextHi?.trim()) &&
    currentQuestion.questionTextHi.trim() !== currentQuestion.questionTextEn.trim();

  const selectedAnswer = answers[currentQuestion.id];
  const isTimeCritical = timeLeft <= 60;
  const isTimeWarning = timeLeft > 60 && timeLeft <= 300;

  return (
    <div className="min-h-screen flex flex-col bg-[#f1f5f9] text-slate-900 select-none">
      {/* Official SSC / TCS iON Top Header */}
      <header className="bg-[#1e3a8a] text-white px-4 sm:px-6 h-14 flex items-center justify-between gap-4 shrink-0 border-b border-blue-950">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-blue-800 border border-blue-600 shrink-0">
            {session.category}
          </span>
          <span className="font-display font-bold text-sm sm:text-base tracking-tight truncate">
            {session.title}
          </span>
          <span className="hidden md:inline text-xs text-blue-200 whitespace-nowrap">
            · {session.filterLabel}
          </span>
        </div>

        <div className="flex items-center gap-3 sm:gap-5 shrink-0">
          {/* 3-Way Bilingual Switcher */}
          <div className="flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-blue-200 hidden sm:block" />
            <label htmlFor="cbt-lang-select" className="text-xs text-blue-100 hidden sm:inline">
              Language:
            </label>
            <select
              id="cbt-lang-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguageMode)}
              className="bg-blue-900 border border-blue-700 text-white text-xs font-medium rounded px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-white"
            >
              <option value="both">Both (En + हिं)</option>
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>

          {/* Live Countdown Timer */}
          <div
            className={`flex items-center gap-2 px-3 py-1 rounded border font-mono-tabular text-xs sm:text-sm font-bold ${
              isTimeCritical
                ? 'bg-red-600 border-red-400 text-white'
                : isTimeWarning
                ? 'bg-amber-500 border-amber-300 text-slate-950'
                : 'bg-blue-950 border-blue-700 text-white'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            <span>Time Left: {formatTimer(timeLeft)}</span>
          </div>

          <button
            type="button"
            onClick={() => setShowInstructionsModal(true)}
            className="hidden md:inline-flex items-center gap-1 text-xs text-blue-100 hover:text-white whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Instructions
          </button>
          <button
            type="button"
            onClick={() => setShowPaperModal(true)}
            className="hidden lg:inline-flex items-center gap-1 text-xs text-blue-100 hover:text-white whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Question Paper
          </button>
        </div>
      </header>

      {/* Section Tabs Bar */}
      <div className="bg-white border-b border-slate-300 px-3 sm:px-6 flex items-center justify-between gap-4 overflow-x-auto shrink-0">
        <div className="flex items-center gap-1">
          {sections.map((sec) => {
            const secQs = questions.filter((q) => q.subject === sec);
            const answeredInSec = secQs.filter((q) => Boolean(answers[q.id])).length;
            const isActive = activeSection === sec;
            return (
              <button
                key={sec}
                type="button"
                onClick={() => handleSectionSwitch(sec)}
                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-[#1e3a8a] text-[#1e3a8a] bg-blue-50/70'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {sec}{' '}
                <span className="font-mono-tabular text-[11px] opacity-80 ml-1">
                  ({answeredInSec}/{secQs.length})
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onExit}
          className="text-xs font-medium text-slate-500 hover:text-red-700 whitespace-nowrap shrink-0 py-2"
        >
          Exit Test
        </button>
      </div>

      {/* Main Split Body: Left 75% Question Area | Right 25% Question Palette */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left 75%: Main Question Area */}
        <main className="lg:w-3/4 flex flex-col bg-white border-r border-slate-300 min-h-0">
          {/* Question Meta Sub-header */}
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <span className="font-mono-tabular text-sm">
                Question No. {currentIndex + 1} of {questions.length}
              </span>
              <span className="text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="font-normal text-slate-600">
                {currentQuestion.subject} — {currentQuestion.topic}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono-tabular text-xs">
              <span className="text-emerald-700 font-semibold">
                Marks: +{session.positiveMarks}
              </span>
              <span className="text-red-700 font-semibold">
                Negative: -{session.negativeMarks}
              </span>
            </div>
          </div>

          {/* Question Content + Radio Options */}
          <div className="flex-1 overflow-y-auto p-5 sm:p-8 space-y-6 select-text">
            {/* Question Prompt (supports English / Hindi / Both cleanly) */}
            <div className="space-y-3 text-[15px] sm:text-base leading-relaxed text-slate-900 font-medium">
              {language === 'hi' ? (
                <MathText
                  text={currentQuestion.questionTextHi?.trim() || currentQuestion.questionTextEn}
                />
              ) : language === 'both' ? (
                <>
                  {currentQuestion.questionTextEn && (
                    <MathText text={currentQuestion.questionTextEn} />
                  )}
                  {hasDistinctHindiQuestion && (
                    <div className="pt-2 border-t border-slate-200 text-slate-800">
                      <MathText text={currentQuestion.questionTextHi} />
                    </div>
                  )}
                </>
              ) : (
                <MathText
                  text={currentQuestion.questionTextEn || currentQuestion.questionTextHi}
                />
              )}
            </div>

            {(currentQuestion.diagramSvg || currentQuestion.diagramDescription) && (
              <DiagramPreview
                svg={currentQuestion.diagramSvg}
                description={currentQuestion.diagramDescription}
              />
            )}

            <div className="space-y-3 pt-2 max-w-3xl" role="radiogroup" aria-label="Answer Options">
              {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((letter, idx) => {
                const isSelected = selectedAnswer === letter;
                const optEn = (currentQuestion.optionsEn[idx] || '').trim();
                const optHi = (currentQuestion.optionsHi[idx] || '').trim();
                const hasDistinctHiOpt = Boolean(optHi) && optHi !== optEn;

                return (
                  <label
                    key={letter}
                    onClick={() => handleSelectOption(letter)}
                    className={`flex items-start gap-3.5 p-3.5 rounded-lg border cursor-pointer transition-colors min-h-[48px] ${
                      isSelected
                        ? 'border-[#1e3a8a] bg-blue-50/80 ring-1 ring-[#1e3a8a]'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`q_${currentQuestion.id}`}
                      checked={isSelected}
                      onChange={() => handleSelectOption(letter)}
                      className="mt-1 h-4 w-4 text-[#1e3a8a] border-slate-400 focus:ring-[#1e3a8a] shrink-0"
                    />
                    <span className="font-mono-tabular text-sm font-semibold text-slate-700 shrink-0 mt-0.5">
                      {letter}.
                    </span>
                    <div className="text-sm sm:text-[15px] text-slate-900 leading-snug space-y-1">
                      {language === 'hi' ? (
                        <MathText text={optHi || optEn} />
                      ) : language === 'both' ? (
                        <>
                          {optEn && <MathText text={optEn} />}
                          {hasDistinctHiOpt && (
                            <div className="text-slate-600 text-[13px] sm:text-sm">
                              <MathText text={optHi} />
                            </div>
                          )}
                        </>
                      ) : (
                        <MathText text={optEn || optHi} />
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Bottom Action Bar */}
          <div className="px-4 sm:px-6 py-3 bg-slate-100 border-t border-slate-300 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleMarkForReviewAndNext}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Mark for Review &amp; Next
              </button>
              <button
                type="button"
                onClick={handleClearResponse}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Clear Response
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleSaveAndNext}
                className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0284c7] hover:bg-[#0369a1] rounded transition-colors whitespace-nowrap"
              >
                Save &amp; Next
              </button>
              <button
                type="button"
                onClick={() => setShowSubmitModal(true)}
                className="px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors whitespace-nowrap"
              >
                Submit Test
              </button>
            </div>
          </div>
        </main>

        {/* Right 25%: Question Palette Sidebar */}
        <aside className="lg:w-1/4 bg-[#f8fafc] flex flex-col shrink-0">
          {/* Candidate Profile Placeholder */}
          <div className="p-4 bg-white border-b border-slate-300 flex items-center gap-3">
            <img
              src={CANDIDATE_AVATAR}
              alt={studentName}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-md object-cover border border-slate-300 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">{studentName}</p>
              <p className="text-xs text-slate-500 truncate">
                {session.category} · {session.mode.toUpperCase()} MODE
              </p>
            </div>
          </div>

          {/* Official TCS iON Status Legend */}
          <div className="p-4 border-b border-slate-300 bg-white grid grid-cols-2 gap-x-3 gap-y-2.5 text-[11px] font-medium text-slate-700">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 tcs-shape-answered flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                {statusCounts.answered}
              </span>
              <span className="leading-tight">Answered</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 tcs-shape-not-answered flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                {statusCounts.not_answered}
              </span>
              <span className="leading-tight">Not Answered</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 tcs-shape-not-visited flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                {statusCounts.not_visited}
              </span>
              <span className="leading-tight">Not Visited</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 tcs-shape-marked flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                {statusCounts.marked}
              </span>
              <span className="leading-tight">Marked for Review</span>
            </div>
            <div className="col-span-2 flex items-center gap-2">
              <span className="relative w-6 h-6 tcs-shape-marked flex items-center justify-center font-mono-tabular text-[11px] font-bold shrink-0">
                {statusCounts.answered_marked}
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white" />
              </span>
              <span className="leading-tight">
                Answered &amp; Marked for Review (Evaluated)
              </span>
            </div>
          </div>

          {/* Section Palette Grid */}
          <div className="bg-[#1e3a8a] text-white px-4 py-2 text-xs font-semibold truncate">
            {activeSection}
          </div>

          <div className="p-4 flex-1 overflow-y-auto bg-[#e6f0fa]">
            <p className="text-xs font-semibold text-slate-700 mb-3">Choose a Question</p>
            <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-5 gap-2">
              {sectionQuestions.map(({ q, globalIndex }) => {
                const st = getQuestionStatus(q.id);
                const isCurrent = globalIndex === currentIndex;
                let shapeClass = 'tcs-shape-not-visited';
                if (st === 'answered') shapeClass = 'tcs-shape-answered';
                else if (st === 'not_answered') shapeClass = 'tcs-shape-not-answered';
                else if (st === 'marked' || st === 'answered_marked') shapeClass = 'tcs-shape-marked';

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => jumpToQuestion(globalIndex)}
                    className={`relative h-9 w-full flex items-center justify-center font-mono-tabular text-xs font-bold transition-transform ${shapeClass} ${
                      isCurrent ? 'ring-2 ring-offset-1 ring-slate-900 scale-105' : 'hover:opacity-90'
                    }`}
                  >
                    {globalIndex + 1}
                    {st === 'answered_marked' && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-white" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* Submit Confirmation Modal */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-[#1e3a8a] text-white flex items-center justify-between">
              <h3 className="font-display font-bold text-base">Exam Submission Summary</h3>
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="text-blue-100 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-100 text-slate-700 font-semibold">
                    <tr>
                      <th className="px-3 py-2.5">Section</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Answered</th>
                      <th className="px-3 py-2.5 text-right">Not Answered</th>
                      <th className="px-3 py-2.5 text-right">Not Visited</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 tabular-nums">
                    {sections.map((sec) => {
                      const secQs = questions.filter((q) => q.subject === sec);
                      const ans = secQs.filter(
                        (q) =>
                          getQuestionStatus(q.id) === 'answered' ||
                          getQuestionStatus(q.id) === 'answered_marked'
                      ).length;
                      const notAns = secQs.filter(
                        (q) =>
                          getQuestionStatus(q.id) === 'not_answered' ||
                          getQuestionStatus(q.id) === 'marked'
                      ).length;
                      const notVis = secQs.filter(
                        (q) => getQuestionStatus(q.id) === 'not_visited'
                      ).length;
                      return (
                        <tr key={sec}>
                          <td className="px-3 py-2 font-medium text-slate-900">{sec}</td>
                          <td className="px-3 py-2 text-right">{secQs.length}</td>
                          <td className="px-3 py-2 text-right text-emerald-700 font-semibold">{ans}</td>
                          <td className="px-3 py-2 text-right text-red-700">{notAns}</td>
                          <td className="px-3 py-2 text-right text-slate-500">{notVis}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Are you sure you want to submit the test? Negative marking (-{session.negativeMarks} per wrong answer) applies.
                </span>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSubmitModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Resume Test
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void submitFinalTest()}
                  className="px-5 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60"
                >
                  {isSubmitting ? 'Submitting...' : 'Confirm & Submit'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Instructions Modal */}
      {showInstructionsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display font-bold text-base text-slate-900">
                General CBT Instructions
              </h3>
              <button
                type="button"
                onClick={() => setShowInstructionsModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <ul className="text-sm text-slate-700 space-y-2 list-disc pl-5">
              <li>
                Total duration is{' '}
                <span className="font-semibold">{Math.round(session.durationSeconds / 60)} minutes</span>. The test auto-submits when time expires.
              </li>
              <li>
                Marking scheme:{' '}
                <span className="font-semibold text-emerald-700">+{session.positiveMarks}</span> for each correct answer and{' '}
                <span className="font-semibold text-red-700">-{session.negativeMarks}</span> for each wrong answer.
              </li>
              <li>
                Use &ldquo;Save &amp; Next&rdquo; to lock your response, or &ldquo;Mark for Review &amp; Next&rdquo; to revisit later.
              </li>
              <li>
                Switch between English, हिन्दी (Hindi), or Both (En + हिं) at any moment from the top header.
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* Question Paper Overview Modal */}
      {showPaperModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-[#1e3a8a] text-white flex items-center justify-between shrink-0">
              <h3 className="font-display font-bold text-base">Complete Question Paper View</h3>
              <button
                type="button"
                onClick={() => setShowPaperModal(false)}
                className="text-blue-100 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto divide-y divide-slate-200 space-y-4">
              {questions.map((q, idx) => (
                <div key={q.id} className="pt-4 first:pt-0">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span className="font-semibold text-slate-900">
                      Q{idx + 1} · {q.subject}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        jumpToQuestion(idx);
                        setShowPaperModal(false);
                      }}
                      className="text-blue-700 font-semibold hover:underline"
                    >
                      Jump to Question
                    </button>
                  </div>
                  <div className="text-sm text-slate-800 space-y-1">
                    {language === 'hi' ? (
                      <MathText text={q.questionTextHi || q.questionTextEn} />
                    ) : language === 'both' ? (
                      <>
                        <MathText text={q.questionTextEn} />
                        {q.questionTextHi && q.questionTextHi !== q.questionTextEn && (
                          <div className="text-slate-600">
                            <MathText text={q.questionTextHi} />
                          </div>
                        )}
                      </>
                    ) : (
                      <MathText text={q.questionTextEn || q.questionTextHi} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
