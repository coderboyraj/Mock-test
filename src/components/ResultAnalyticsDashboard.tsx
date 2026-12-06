import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  MinusCircle,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  AttemptRecord,
  LanguageMode,
  OptionLetter,
  QuestionItem,
} from '../types';
import { DiagramPreview, MathText } from './MathText';

interface ResultAnalyticsDashboardProps {
  attempt: AttemptRecord;
  questions: QuestionItem[];
  onBackToPortal: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export const ResultAnalyticsDashboard: React.FC<ResultAnalyticsDashboardProps> = ({
  attempt,
  questions,
  onBackToPortal,
}) => {
  const [filterStatus, setFilterStatus] = useState<'all' | 'correct' | 'incorrect' | 'unattempted'>('all');
  const [filterSubject, setFilterSubject] = useState<string>('ALL');
  const [language, setLanguage] = useState<LanguageMode>('both');
  const [aiExplanations, setAiExplanations] = useState<
    Record<string, { en: string; hi: string }>
  >({});
  const [loadingExplainId, setLoadingExplainId] = useState<string | null>(null);
  const [explainError, setExplainError] = useState('');

  const unattemptedCount = Math.max(0, attempt.totalQuestions - attempt.attemptedCount);

  const subjects = useMemo(() => {
    return Array.from(new Set(questions.map((q) => q.subject)));
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (filterSubject !== 'ALL' && q.subject !== filterSubject) return false;
      const userOpt = attempt.answers[q.id];
      if (filterStatus === 'correct') return userOpt === q.correctOption;
      if (filterStatus === 'incorrect') return Boolean(userOpt) && userOpt !== q.correctOption;
      if (filterStatus === 'unattempted') return !userOpt;
      return true;
    });
  }, [questions, filterSubject, filterStatus, attempt.answers]);

  const handleGenerateAiExplanation = async (q: QuestionItem) => {
    setLoadingExplainId(q.id);
    setExplainError('');
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          questionTextEn: q.questionTextEn || q.questionTextHi,
          optionsEn: q.optionsEn,
          correctOption: q.correctOption,
          userOption: attempt.answers[q.id] || '',
          subject: q.subject,
          topic: q.topic,
        }),
      });
      const data = (await res.json()) as {
        explanationEn?: string;
        explanationHi?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate AI explanation.');
      }
      setAiExplanations((prev) => ({
        ...prev,
        [q.id]: {
          en: data.explanationEn || '',
          hi: data.explanationHi || data.explanationEn || '',
        },
      }));
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Failed to fetch AI solution.');
    } finally {
      setLoadingExplainId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <button
            type="button"
            onClick={onBackToPortal}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-800 hover:underline mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Exam Portal
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Result &amp; Performance Scorecard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            <span className="font-semibold text-blue-800">{attempt.category}</span> ·{' '}
            {attempt.examTitle} · {attempt.filterLabel} · Completed in{' '}
            <span className="font-mono-tabular font-semibold text-slate-800">
              {formatDuration(attempt.timeTakenSeconds)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Solutions Language:</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as LanguageMode)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
          >
            <option value="both">Both (En + हिं)</option>
            <option value="en">English</option>
            <option value="hi">हिन्दी (Hindi)</option>
          </select>
        </div>
      </div>

      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Score</p>
          <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-blue-900">
            {attempt.score}{' '}
            <span className="text-sm font-normal text-slate-500">/ {attempt.maxScore}</span>
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Accuracy</p>
          <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-slate-900">
            {attempt.accuracy}%
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Attempted / Unattempted</p>
          <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-slate-900">
            {attempt.attemptedCount}{' '}
            <span className="text-sm font-normal text-slate-500">/ {unattemptedCount}</span>
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-emerald-700">Correct (+{attempt.positiveMarks})</p>
          <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-emerald-700">
            {attempt.correctCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-red-700">Incorrect (-{attempt.negativeMarks})</p>
          <p className="mt-1.5 font-mono-tabular text-2xl font-bold text-red-700">
            {attempt.incorrectCount}
          </p>
        </div>
      </div>

      {/* Section-Wise Breakdown Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Subject-Wise Performance Breakdown
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3">Subject</th>
                <th className="px-4 py-3 text-right">Questions</th>
                <th className="px-4 py-3 text-right">Attempted</th>
                <th className="px-4 py-3 text-right">Correct</th>
                <th className="px-4 py-3 text-right">Incorrect</th>
                <th className="px-4 py-3 text-right">Score</th>
                <th className="px-6 py-3 text-right">Accuracy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 tabular-nums">
              {attempt.sectionStats.map((sec) => (
                <tr key={sec.subject} className="hover:bg-slate-50">
                  <td className="px-6 py-3.5 font-medium text-slate-900">{sec.subject}</td>
                  <td className="px-4 py-3.5 text-right text-slate-600">{sec.total}</td>
                  <td className="px-4 py-3.5 text-right text-slate-600">{sec.attempted}</td>
                  <td className="px-4 py-3.5 text-right font-semibold text-emerald-700">
                    {sec.correct}
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold text-red-700">
                    {sec.incorrect}
                  </td>
                  <td className="px-4 py-3.5 text-right font-semibold text-slate-900">
                    {sec.score} / {sec.maxScore}
                  </td>
                  <td className="px-6 py-3.5 text-right font-semibold text-blue-800">
                    {sec.accuracy}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Detailed Solutions View */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Detailed Solutions &amp; AI Explanations ({filteredQuestions.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'correct', label: 'Correct' },
                  { id: 'incorrect', label: 'Incorrect' },
                  { id: 'unattempted', label: 'Unattempted' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterStatus(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    filterStatus === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {subjects.length > 1 && (
              <select
                value={filterSubject}
                onChange={(e) => setFilterSubject(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Subjects</option>
                {subjects.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {explainError && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {explainError}
          </div>
        )}

        <div className="divide-y divide-slate-200">
          {filteredQuestions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No questions match this filter.
            </div>
          ) : (
            filteredQuestions.map((q, idx) => {
              const userOpt = attempt.answers[q.id];
              const isCorrect = userOpt === q.correctOption;
              const isIncorrect = Boolean(userOpt) && userOpt !== q.correctOption;
              const hasDistinctHiQ =
                Boolean(q.questionTextHi?.trim()) &&
                q.questionTextHi.trim() !== q.questionTextEn.trim();

              const generatedExp = aiExplanations[q.id];
              const expEn = generatedExp ? generatedExp.en : q.explanationEn;
              const expHi = generatedExp ? generatedExp.hi : q.explanationHi;

              return (
                <div key={q.id} className="p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular font-bold text-sm text-slate-900">
                        Q{idx + 1}.
                      </span>
                      <span className="font-medium text-blue-800">{q.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span>{q.topic}</span>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      {isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" />
                          Correct (+{attempt.positiveMarks})
                        </span>
                      ) : isIncorrect ? (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <XCircle className="w-4 h-4" />
                          Incorrect (Marked {userOpt}, -{attempt.negativeMarks})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <MinusCircle className="w-4 h-4" />
                          Unattempted
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-sm sm:text-[15px] text-slate-900 leading-relaxed space-y-1.5">
                    {language === 'hi' ? (
                      <MathText text={q.questionTextHi || q.questionTextEn} />
                    ) : language === 'both' ? (
                      <>
                        <MathText text={q.questionTextEn} />
                        {hasDistinctHiQ && (
                          <div className="text-slate-700 pt-1 border-t border-slate-100">
                            <MathText text={q.questionTextHi} />
                          </div>
                        )}
                      </>
                    ) : (
                      <MathText text={q.questionTextEn || q.questionTextHi} />
                    )}
                  </div>

                  {(q.diagramSvg || q.diagramDescription) && (
                    <DiagramPreview svg={q.diagramSvg} description={q.diagramDescription} />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((letter, optIdx) => {
                      const isRightOpt = q.correctOption === letter;
                      const isUserWrong = userOpt === letter && !isRightOpt;
                      const optEn = (q.optionsEn[optIdx] || '').trim();
                      const optHi = (q.optionsHi[optIdx] || '').trim();
                      const hasDistinctHiOpt = Boolean(optHi) && optHi !== optEn;

                      return (
                        <div
                          key={letter}
                          className={`px-3.5 py-2.5 rounded-lg border text-sm flex items-start justify-between gap-2 ${
                            isRightOpt
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-950 font-medium'
                              : isUserWrong
                              ? 'border-red-300 bg-red-50 text-red-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div>
                              <span className="font-mono-tabular font-semibold mr-2">
                                ({letter})
                              </span>
                              {language === 'hi' ? (
                                <MathText text={optHi || optEn} />
                              ) : (
                                <MathText text={optEn || optHi} />
                              )}
                            </div>
                            {language === 'both' && hasDistinctHiOpt && (
                              <div className="text-xs opacity-80 pl-6">
                                <MathText text={optHi} />
                              </div>
                            )}
                          </div>
                          {isRightOpt && (
                            <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                              Correct Key
                            </span>
                          )}
                          {isUserWrong && (
                            <span className="text-[11px] font-semibold text-red-700 shrink-0">
                              Your Pick
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Step-by-Step Explanation Box */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Step-by-Step Solution
                      </span>
                      <button
                        type="button"
                        disabled={loadingExplainId === q.id}
                        onClick={() => void handleGenerateAiExplanation(q)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-white border border-blue-200 rounded-md hover:bg-blue-50 transition-colors disabled:opacity-60"
                      >
                        {loadingExplainId === q.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Generating AI Walkthrough...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            {expEn || expHi ? 'Regenerate AI Walkthrough' : 'Generate AI Walkthrough'}
                          </>
                        )}
                      </button>
                    </div>
                    {expEn || expHi ? (
                      <div className="text-sm text-slate-700 leading-relaxed space-y-2">
                        {language === 'hi' ? (
                          <MathText text={expHi || expEn} />
                        ) : language === 'both' ? (
                          <>
                            {expEn && <MathText text={expEn} />}
                            {expHi && expHi !== expEn && (
                              <div className="pt-2 border-t border-slate-200 text-slate-600">
                                <MathText text={expHi} />
                              </div>
                            )}
                          </>
                        ) : (
                          <MathText text={expEn || expHi} />
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Click &ldquo;Generate AI Walkthrough&rdquo; for a step-by-step concept &amp; shortcut explanation.
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
