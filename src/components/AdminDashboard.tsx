import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  HardDriveDownload,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CATEGORY_PRESETS,
  EXAM_CATEGORIES,
  ExamCategory,
  OptionLetter,
  ParsedDraftQuestion,
  PublishedPaper,
  QuestionItem,
  STRICT_SUBJECTS,
  SUBJECT_BATCH_SIZE,
  StrictSubject,
  TOPIC_BATCH_SIZE,
} from '../types';
import {
  CategoryDashboardData,
  computeCategoryDashboard,
  examRepository,
} from '../lib/examStorage';
import {
  downloadAsCsv,
  downloadAsExcel,
  downloadSampleExcelTemplate,
  formatBilingualCell,
  hasQuestionMissingFields,
  normalizeCategory,
  normalizeCorrectLetter,
  normalizeStrictSubject,
  parseExcelOrCsvFile,
  splitBilingualCell,
} from '../lib/excelUtils';
import { splitPdfIntoChunks, splitTextIntoChunks } from '../lib/pdfChunker';
import { DiagramPreview, MathText } from './MathText';

interface AdminDashboardProps {
  adminToken: string;
  onDataChanged: () => void;
  onExitAdmin: () => void;
}

type AdminTab = 'pdf' | 'excel' | 'bank' | 'backup';

const MAX_PDF_BYTES = 60 * 1024 * 1024;

function postFormDataWithProgress<T>(
  url: string,
  formData: FormData,
  token: string,
  onUploadProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = 180000;

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException('Parsing cancelled by user.', 'AbortError'));
    };

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('Parsing cancelled by user.', 'AbortError'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onUploadProgress) {
        onUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      const raw = xhr.responseText || '';
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        reject(
          new Error(
            xhr.status >= 200 && xhr.status < 300
              ? 'Unexpected non-JSON response from server.'
              : `Server returned HTTP ${xhr.status}.`
          )
        );
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(String(parsed.error || `Request failed (${xhr.status})`)));
        return;
      }
      resolve(parsed as T);
    };

    xhr.onerror = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error('Network connection interrupted while uploading PDF batch.'));
    };

    xhr.ontimeout = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(new Error('Batch request timed out.'));
    };

    xhr.send(formData);
  });
}

function mergeDraftQuestions(
  existing: ParsedDraftQuestion[],
  incoming: ParsedDraftQuestion[],
  fallbackCategory: ExamCategory
): ParsedDraftQuestion[] {
  const byQNum = new Map<number, ParsedDraftQuestion>();
  for (const q of existing) {
    byQNum.set(q.questionNumber, q);
  }
  for (const q of incoming) {
    const normalized: ParsedDraftQuestion = {
      ...q,
      category: normalizeCategory(q.category, fallbackCategory),
      subject: normalizeStrictSubject(q.subject),
      correctOption: normalizeCorrectLetter(q.correctOption),
    };
    const prev = byQNum.get(normalized.questionNumber);
    const incomingLen =
      normalized.questionTextEn.length + normalized.questionTextHi.length;
    const prevLen = prev
      ? prev.questionTextEn.length + prev.questionTextHi.length
      : -1;
    if (!prev || incomingLen > prevLen) {
      byQNum.set(normalized.questionNumber, normalized);
    }
  }
  return Array.from(byQNum.values()).sort((a, b) => a.questionNumber - b.questionNumber);
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  adminToken,
  onDataChanged,
  onExitAdmin,
}) => {
  const [adminTab, setAdminTab] = useState<AdminTab>('pdf');

  // Exam Metadata Config
  const [category, setCategory] = useState<ExamCategory>('RSSB');
  const [examTitle, setExamTitle] = useState('RSSB Official Mock Paper 2026');
  const [shiftDate, setShiftDate] = useState('Shift 1 · Official Paper');
  const [durationMinutes, setDurationMinutes] = useState<number>(
    CATEGORY_PRESETS.RSSB.durationMinutes
  );
  const [positiveMarks, setPositiveMarks] = useState<number>(
    CATEGORY_PRESETS.RSSB.positiveMarks
  );
  const [negativeMarks, setNegativeMarks] = useState<number>(
    CATEGORY_PRESETS.RSSB.negativeMarks
  );

  // 02A Question Paper Upload
  const paperInputRef = useRef<HTMLInputElement | null>(null);
  const [paperMode, setPaperMode] = useState<'pdf' | 'text'>('pdf');
  const [paperFile, setPaperFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');

  // 02B Answer Key Upload
  const answerKeyInputRef = useRef<HTMLInputElement | null>(null);
  const [answerKeyMode, setAnswerKeyMode] = useState<'pdf' | 'text' | 'embedded'>('pdf');
  const [answerKeyFile, setAnswerKeyFile] = useState<File | null>(null);
  const [answerKeyText, setAnswerKeyText] = useState('');

  // Sequential 2-Page Parsing State
  const abortControllerRef = useRef<AbortController | null>(null);
  const [questionRange, setQuestionRange] = useState('');
  const [appendMode, setAppendMode] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseStageLabel, setParseStageLabel] = useState('');
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [completedBatches, setCompletedBatches] = useState<number>(0);
  const [totalBatches, setTotalBatches] = useState<number>(0);
  const [matchedKeysCount, setMatchedKeysCount] = useState<number | null>(null);

  // Feedback Messages
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  // Editable 10-Column Staging Table (shared by PDF Parser & Excel/CSV Import)
  const [draftQuestions, setDraftQuestions] = useState<ParsedDraftQuestion[]>([]);
  const [showIncompleteOnly, setShowIncompleteOnly] = useState(false);
  const [draftSubjectFilter, setDraftSubjectFilter] = useState<string>('ALL');
  const [inspectModalId, setInspectModalId] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);

  // Question Bank & Auto-Batching Manager State
  const [allPapers, setAllPapers] = useState<PublishedPaper[]>([]);
  const [allQuestions, setAllQuestions] = useState<QuestionItem[]>([]);
  const [attemptsCount, setAttemptsCount] = useState<number>(0);
  const [loadingBank, setLoadingBank] = useState(true);
  const [bankCategory, setBankCategory] = useState<ExamCategory>('RSSB');
  const [bankSubjectFilter, setBankSubjectFilter] = useState<string>('ALL');
  const [bankSearch, setBankSearch] = useState('');
  const [editingBankQ, setEditingBankQ] = useState<QuestionItem | null>(null);

  // Backup Restore State
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [isBackingUp, setIsBackingUp] = useState(false);

  const loadDatabaseSnapshot = useCallback(async () => {
    setLoadingBank(true);
    try {
      const [papers, questions, attempts] = await Promise.all([
        examRepository.getAllPapers(),
        examRepository.getAllQuestions(),
        examRepository.getAllAttempts(),
      ]);
      setAllPapers(papers);
      setAllQuestions(questions);
      setAttemptsCount(attempts.length);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed loading IndexedDB database.');
    } finally {
      setLoadingBank(false);
    }
  }, []);

  useEffect(() => {
    void loadDatabaseSnapshot();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [loadDatabaseSnapshot]);

  const handleCategoryChange = (cat: ExamCategory) => {
    setCategory(cat);
    const preset = CATEGORY_PRESETS[cat];
    setExamTitle(`${cat} Official Mock Paper 2026`);
    setShiftDate(preset.subtitle);
    setDurationMinutes(preset.durationMinutes);
    setPositiveMarks(preset.positiveMarks);
    setNegativeMarks(preset.negativeMarks);
    // Sync category on existing unpublished drafts if user switched board
    setDraftQuestions((prev) => prev.map((q) => ({ ...q, category: cat })));
  };

  const validateAndSetPaperFile = (file: File | null) => {
    setActionError('');
    if (!file) {
      setPaperFile(null);
      return;
    }
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setActionError('Question Paper must be a valid .pdf file.');
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setActionError('Question Paper PDF size must be under 60 MB.');
      return;
    }
    setPaperFile(file);
  };

  const validateAndSetAnswerKeyFile = (file: File | null) => {
    setActionError('');
    if (!file) {
      setAnswerKeyFile(null);
      return;
    }
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setActionError('Answer Key must be a valid .pdf file.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setActionError('Answer Key PDF size must be under 30 MB.');
      return;
    }
    setAnswerKeyFile(file);
  };

  const handleStopParsing = () => {
    abortControllerRef.current?.abort();
    setIsParsing(false);
    setParseStageLabel('Parsing stopped. Extracted questions so far remain in the editable table below.');
  };

  // Sequential 2-Page Chunked Extraction
  const handleParseWithAI = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionSuccess('');
    setMatchedKeysCount(null);
    setUploadPercent(0);
    setCompletedBatches(0);
    setTotalBatches(0);

    if (paperMode === 'pdf' && !paperFile) {
      setActionError('Please select a Question Paper PDF in Section 02A first.');
      return;
    }
    if (paperMode === 'text' && !rawText.trim()) {
      setActionError('Please paste Question Paper text in Section 02A first.');
      return;
    }
    if (answerKeyMode === 'text' && !answerKeyText.trim()) {
      setActionError('Please paste Answer Key list in Section 02B, or switch to Key PDF / Inside Paper.');
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsParsing(true);

    if (!appendMode) {
      setDraftQuestions([]);
      setDraftSubjectFilter('ALL');
      setShowIncompleteOnly(false);
    }

    try {
      let answerKeyMap: Record<string, OptionLetter> = {};

      // STEP 1: Official Answer Key extraction
      if (
        (answerKeyMode === 'pdf' && answerKeyFile) ||
        (answerKeyMode === 'text' && answerKeyText.trim())
      ) {
        setParseStageLabel(
          answerKeyMode === 'pdf'
            ? `Step 1/2: Reading Official Answer Key (${answerKeyFile!.name})...`
            : 'Step 1/2: Reading pasted Official Answer Key...'
        );
        const keyForm = new FormData();
        if (answerKeyMode === 'pdf' && answerKeyFile) {
          keyForm.append('answerKeyPdf', answerKeyFile);
        } else {
          keyForm.append('answerKeyText', answerKeyText.trim());
        }
        const keyRes = await postFormDataWithProgress<{
          answerKeyMap?: Record<string, OptionLetter>;
          count?: number;
        }>(
          '/api/admin/parse-answer-key',
          keyForm,
          adminToken,
          (pct) => setUploadPercent(pct),
          controller.signal
        );
        answerKeyMap = keyRes.answerKeyMap || {};
        setMatchedKeysCount(keyRes.count || Object.keys(answerKeyMap).length);
      }

      const answerKeyMapJson =
        Object.keys(answerKeyMap).length > 0 ? JSON.stringify(answerKeyMap) : '';

      // STEP 2: Strict Sequential 2-Page Batches (zero dropped options on 150-200Q papers)
      if (paperMode === 'pdf' && paperFile) {
        setParseStageLabel(`Step 2/2: Splitting "${paperFile.name}" into sequential 2-page batches...`);
        setUploadPercent(0);

        const { totalPages, chunks } = await splitPdfIntoChunks(paperFile, 2);
        setTotalBatches(chunks.length);
        const failedLabels: string[] = [];

        for (let i = 0; i < chunks.length; i += 1) {
          if (controller.signal.aborted) return;
          const chunk = chunks[i];
          setParseStageLabel(
            `Sequential Extraction (${totalPages} pages): Processing ${chunk.label} · Batch ${i + 1}/${chunks.length}...`
          );

          const formData = new FormData();
          formData.append('examName', examTitle);
          formData.append('category', category);
          formData.append('shiftDate', shiftDate);
          formData.append('chunkLabel', chunk.label);
          if (questionRange.trim()) {
            formData.append('questionRange', questionRange.trim());
          }
          if (answerKeyMapJson) {
            formData.append('answerKeyMap', answerKeyMapJson);
          }
          formData.append('pdf', chunk.blob, `batch_${i + 1}.pdf`);

          try {
            const res = await postFormDataWithProgress<{
              questions?: ParsedDraftQuestion[];
            }>(
              '/api/admin/parse-pdf',
              formData,
              adminToken,
              undefined,
              controller.signal
            );
            const batchQs = res.questions || [];
            if (batchQs.length > 0) {
              setDraftQuestions((prev) => mergeDraftQuestions(prev, batchQs, category));
            }
          } catch (batchErr) {
            if (batchErr instanceof DOMException && batchErr.name === 'AbortError') {
              return;
            }
            failedLabels.push(chunk.label);
          }

          setCompletedBatches(i + 1);
          setUploadPercent(Math.round(((i + 1) / chunks.length) * 100));
        }

        if (failedLabels.length > 0) {
          setActionError(
            `Partial skip on batches: ${failedLabels.join(', ')}. Review table below or re-run that Question Range.`
          );
        }
      } else {
        const textChunks = splitTextIntoChunks(rawText, 6000);
        setTotalBatches(textChunks.length);

        for (let i = 0; i < textChunks.length; i += 1) {
          if (controller.signal.aborted) return;
          setParseStageLabel(`Extracting text batch ${i + 1} of ${textChunks.length}...`);

          const formData = new FormData();
          formData.append('examName', examTitle);
          formData.append('category', category);
          formData.append('shiftDate', shiftDate);
          formData.append('chunkLabel', `Text Batch ${i + 1}/${textChunks.length}`);
          formData.append('rawText', textChunks[i]);
          if (questionRange.trim()) {
            formData.append('questionRange', questionRange.trim());
          }
          if (answerKeyMapJson) {
            formData.append('answerKeyMap', answerKeyMapJson);
          }

          const res = await postFormDataWithProgress<{
            questions?: ParsedDraftQuestion[];
          }>('/api/admin/parse-pdf', formData, adminToken, undefined, controller.signal);

          const batchQs = res.questions || [];
          if (batchQs.length > 0) {
            setDraftQuestions((prev) => mergeDraftQuestions(prev, batchQs, category));
          }
          setCompletedBatches(i + 1);
          setUploadPercent(Math.round(((i + 1) / textChunks.length) * 100));
        }
      }

      setParseStageLabel(
        'Sequential extraction complete. Review any RED highlighted rows below, download Excel/CSV, or publish.'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setActionError(err instanceof Error ? err.message : 'PDF parsing failed.');
    } finally {
      setIsParsing(false);
    }
  };

  // Excel / CSV Upload -> Populates Editable Review Table directly
  const handleExcelFileUpload = async (file: File | null) => {
    if (!file) return;
    setActionError('');
    setActionSuccess('');
    try {
      const parsedRows = await parseExcelOrCsvFile(file, category);
      setDraftQuestions(parsedRows);
      if (parsedRows[0]) {
        setCategory(parsedRows[0].category);
      }
      setDraftSubjectFilter('ALL');
      setShowIncompleteOnly(false);
      setActionSuccess(
        `Loaded ${parsedRows.length} questions from "${file.name}". Review the table below and click Publish when ready.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not read Excel/CSV file.');
    }
  };

  const updateDraftField = (
    tempId: string,
    patch: Partial<ParsedDraftQuestion>
  ) => {
    setDraftQuestions((prev) =>
      prev.map((q) => (q.tempId === tempId ? { ...q, ...patch } : q))
    );
  };

  const handleUpdateBilingualCell = (
    tempId: string,
    field: 'question' | 'opt0' | 'opt1' | 'opt2' | 'opt3',
    rawValue: string
  ) => {
    const { en, hi } = splitBilingualCell(rawValue);
    setDraftQuestions((prev) =>
      prev.map((q) => {
        if (q.tempId !== tempId) return q;
        if (field === 'question') {
          return { ...q, questionTextEn: en, questionTextHi: hi };
        }
        const idx = Number(field.replace('opt', '')) as 0 | 1 | 2 | 3;
        const nextEn: [string, string, string, string] = [...q.optionsEn];
        const nextHi: [string, string, string, string] = [...q.optionsHi];
        nextEn[idx] = en;
        nextHi[idx] = hi;
        return { ...q, optionsEn: nextEn, optionsHi: nextHi };
      })
    );
  };

  const addBlankDraftRow = () => {
    const newId = `manual_${Date.now()}`;
    const newRow: ParsedDraftQuestion = {
      tempId: newId,
      category,
      questionNumber: draftQuestions.length + 1,
      questionTextEn: '',
      questionTextHi: '',
      optionsEn: ['', '', '', ''],
      optionsHi: ['', '', '', ''],
      correctOption: 'A',
      subject: 'Rajasthan GK',
      topic: 'General',
      hasDiagram: false,
      diagramDescription: '',
      diagramSvg: '',
      explanationEn: '',
      explanationHi: '',
    };
    setDraftQuestions((prev) => [...prev, newRow]);
    setInspectModalId(newId);
  };

  const removeDraftRow = (tempId: string) => {
    setDraftQuestions((prev) => prev.filter((q) => q.tempId !== tempId));
    if (inspectModalId === tempId) setInspectModalId(null);
  };

  const incompleteCount = useMemo(
    () => draftQuestions.filter((q) => hasQuestionMissingFields(q)).length,
    [draftQuestions]
  );

  const handlePublishDrafts = async () => {
    if (draftQuestions.length === 0) return;
    setActionError('');
    setActionSuccess('');

    if (incompleteCount > 0) {
      setShowIncompleteOnly(true);
      setActionError(
        `${incompleteCount} question(s) highlighted in RED are missing Question Text or one of Options A–D. Fill in the missing cells first so students never see blank options.`
      );
      return;
    }

    setIsPublishing(true);
    try {
      const targetCat = draftQuestions[0]?.category || category;
      const result = await examRepository.publishPaperWithQuestions(
        {
          category: targetCat,
          title: examTitle,
          shiftDate,
          durationMinutes,
          positiveMarks,
          negativeMarks,
        },
        draftQuestions
      );

      setActionSuccess(
        `Published "${result.paper.title}" under ${result.paper.category} (${result.addedCount} questions). Full-Length Mock, 40-Q Subject Pools, and 25-Q Topic Pools updated!`
      );
      setDraftQuestions([]);
      setPaperFile(null);
      setAnswerKeyFile(null);
      setRawText('');
      setAnswerKeyText('');
      setQuestionRange('');
      setAppendMode(false);
      setMatchedKeysCount(null);
      setParseStageLabel('');
      if (paperInputRef.current) paperInputRef.current.value = '';
      if (answerKeyInputRef.current) answerKeyInputRef.current.value = '';

      setBankCategory(result.paper.category);
      await loadDatabaseSnapshot();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to publish exam paper.');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDeletePaper = async (paperId: string) => {
    setActionError('');
    try {
      await examRepository.deletePaper(paperId);
      await loadDatabaseSnapshot();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete paper.');
    }
  };

  const handleDeleteBankQuestion = async (qId: string) => {
    setActionError('');
    try {
      await examRepository.deleteQuestion(qId);
      await loadDatabaseSnapshot();
      onDataChanged();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete question.');
    }
  };

  const handleSaveEditedBankQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBankQ) return;
    try {
      await examRepository.updateQuestion(editingBankQ);
      setEditingBankQ(null);
      await loadDatabaseSnapshot();
      onDataChanged();
      setActionSuccess('Question updated and batch pools recalculated.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed saving question.');
    }
  };

  // Backup Export & Restore
  const handleExportJsonBackup = async () => {
    setIsBackingUp(true);
    setActionError('');
    try {
      const backup = await examRepository.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `exam_cbt_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setActionSuccess(
        `Exported full JSON backup (${backup.papers.length} papers, ${backup.questions.length} questions, ${backup.attempts.length} attempts).`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed generating backup JSON.');
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleRestoreJsonBackup = async (file: File | null) => {
    if (!file) return;
    setActionError('');
    setActionSuccess('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const stats = await examRepository.restoreBackup(parsed, restoreMode);
      await loadDatabaseSnapshot();
      onDataChanged();
      setActionSuccess(
        `Backup restored (${restoreMode}): ${stats.papersCount} papers, ${stats.questionsCount} questions, ${stats.attemptsCount} student attempts.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to restore JSON backup.');
    }
  };

  const filteredDrafts = useMemo(() => {
    return draftQuestions.filter((q) => {
      if (showIncompleteOnly && !hasQuestionMissingFields(q)) return false;
      if (draftSubjectFilter !== 'ALL' && q.subject !== draftSubjectFilter) return false;
      return true;
    });
  }, [draftQuestions, showIncompleteOnly, draftSubjectFilter]);

  const draftSubjectCounts = useMemo(() => {
    const map = new Map<StrictSubject, number>();
    draftQuestions.forEach((q) => {
      map.set(q.subject, (map.get(q.subject) || 0) + 1);
    });
    return Array.from(map.entries());
  }, [draftQuestions]);

  const bankDashboard: CategoryDashboardData = useMemo(
    () => computeCategoryDashboard(bankCategory, allPapers, allQuestions),
    [bankCategory, allPapers, allQuestions]
  );

  const filteredBankQuestions = useMemo(() => {
    const term = bankSearch.trim().toLowerCase();
    return allQuestions.filter((q) => {
      if (q.category !== bankCategory) return false;
      if (bankSubjectFilter !== 'ALL' && q.subject !== bankSubjectFilter) return false;
      if (term) {
        const hay = `${q.questionTextEn} ${q.questionTextHi} ${q.topic} ${q.paperTitle}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [allQuestions, bankCategory, bankSubjectFilter, bankSearch]);

  const inspectedDraft = useMemo(
    () => draftQuestions.find((q) => q.tempId === inspectModalId) || null,
    [draftQuestions, inspectModalId]
  );

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Admin Top Header & 4-Module Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-900 rounded">
              ADMIN MODE UNLOCKED
            </span>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Exam Content &amp; Question Bank Studio
            </h1>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Sequential 2-page PDF extraction, Excel/CSV import-export, strict 13-subject tagging, 40Q/25Q auto-batching, and JSON backup.
          </p>
        </div>

        <button
          type="button"
          onClick={onExitAdmin}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition-colors self-start lg:self-auto shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          Exit Admin Mode (Student View)
        </button>
      </div>

      {/* 4 Admin Navigation Tabs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(
          [
            {
              id: 'pdf',
              label: 'Upload PDF + Answer Key',
              sub: '2-Page Sequential Parser',
              icon: FileText,
            },
            {
              id: 'excel',
              label: 'Excel / CSV Pipeline',
              sub: 'Bulk Upload & Sheet Download',
              icon: FileSpreadsheet,
            },
            {
              id: 'bank',
              label: 'Question Bank Manager',
              sub: `${allQuestions.length} Qs · ${allPapers.length} Papers`,
              icon: Layers,
            },
            {
              id: 'backup',
              label: 'Full Database Backup',
              sub: 'Export / Restore JSON',
              icon: Database,
            },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = adminTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setAdminTab(t.id)}
              className={`p-4 rounded-xl border text-left transition-colors flex items-start gap-3 ${
                active
                  ? 'border-blue-800 bg-blue-50/70 ring-1 ring-blue-800'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Icon
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  active ? 'text-blue-800' : 'text-slate-500'
                }`}
              />
              <div className="min-w-0">
                <p className={`text-sm font-bold truncate ${active ? 'text-blue-950' : 'text-slate-900'}`}>
                  {t.label}
                </p>
                <p className="text-[11px] text-slate-500 truncate">{t.sub}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Feedback Alerts */}
      {actionError && (
        <div className="flex items-start gap-3 p-4 rounded-xl border border-red-200 bg-red-50 text-red-800 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Attention Required</p>
            <p className="mt-0.5 text-red-700">{actionError}</p>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="text-red-500 hover:text-red-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="flex items-start gap-3 p-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
          <div className="flex-1">
            <p className="font-semibold">Success</p>
            <p className="mt-0.5 text-emerald-800">{actionSuccess}</p>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess('')}
            className="text-emerald-600 hover:text-emerald-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB 1: UPLOAD PAPER PDF + ANSWER KEY */}
      {adminTab === 'pdf' && (
        <form onSubmit={handleParseWithAI} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Exam Category & Marking Setup */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                01. Exam Category &amp; Negative Marking
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Questions are isolated strictly inside their chosen Exam Category.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Select Exam Category
              </label>
              <div className="grid grid-cols-4 gap-2">
                {EXAM_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleCategoryChange(cat)}
                    className={`px-2 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      category === cat
                        ? 'border-blue-800 bg-blue-800 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                Preset: {CATEGORY_PRESETS[category].subtitle} · {CATEGORY_PRESETS[category].negativeLabel}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Paper / Mock Test Title
              </label>
              <input
                type="text"
                required
                value={examTitle}
                onChange={(e) => setExamTitle(e.target.value)}
                placeholder="e.g., RSSB Patwar 2025 Shift 1"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Shift / Exam Date
              </label>
              <input
                type="text"
                required
                value={shiftDate}
                onChange={(e) => setShiftDate(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Duration (min)
                </label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  required
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Positive (+)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={10}
                  required
                  value={positiveMarks}
                  onChange={(e) => setPositiveMarks(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Negative (-)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={5}
                  required
                  value={negativeMarks}
                  onChange={(e) => setNegativeMarks(Math.abs(Number(e.target.value)))}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">Strict Subject Separation Active:</p>
              <p>
                AI tags every question strictly into ONE of the 13 subjects (Rajasthan GK, History, Art &amp; Culture, Geography, Polity, Economics, Science, Reasoning, Mathematics, Hindi, English, Current Affairs, Computer).
              </p>
            </div>
          </div>

          {/* Right: Separate Paper PDF + Answer Key PDF */}
          <div className="lg:col-span-7 space-y-5">
            {/* 02A Question Paper */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <FileText className="w-5 h-5 text-blue-800 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      02A. Question Paper PDF
                    </h2>
                    <p className="text-xs text-slate-500">
                      Processed sequentially in 2-page batches for complete bilingual accuracy (150–200 Qs).
                    </p>
                  </div>
                </div>
                <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start">
                  <button
                    type="button"
                    onClick={() => setPaperMode('pdf')}
                    className={`px-3 py-1 text-xs font-medium rounded-md ${
                      paperMode === 'pdf' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Paper PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaperMode('text')}
                    className={`px-3 py-1 text-xs font-medium rounded-md ${
                      paperMode === 'text' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Paste Text
                  </button>
                </div>
              </div>

              {paperMode === 'pdf' ? (
                <div
                  className={`rounded-xl border-2 border-dashed p-5 ${
                    paperFile
                      ? 'border-emerald-400 bg-emerald-50/40'
                      : 'border-slate-300 bg-slate-50/60'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {paperFile ? paperFile.name : 'Select Question Paper PDF'}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {paperFile
                          ? `${(paperFile.size / (1024 * 1024)).toFixed(2)} MB · Ready for 2-page sequential batches`
                          : 'Bilingual Hindi + English PDFs supported (even Kruti Dev fonts)'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={paperInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={isParsing}
                        onChange={(e) => validateAndSetPaperFile(e.target.files?.[0] || null)}
                        className="text-xs text-slate-700 max-w-[230px] file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-800 file:text-white hover:file:bg-blue-900 cursor-pointer"
                      />
                      {paperFile && !isParsing && (
                        <button
                          type="button"
                          onClick={() => {
                            setPaperFile(null);
                            if (paperInputRef.current) paperInputRef.current.value = '';
                          }}
                          className="p-2 text-red-700 hover:bg-red-100 rounded-md"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <textarea
                  rows={4}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Paste question text (English / Hindi)..."
                  className="w-full p-3 text-sm border border-slate-300 rounded-lg"
                />
              )}
            </div>

            {/* 02B Official Answer Key */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <KeyRound className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      02B. Official Answer Key (Separate)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Parsed first &amp; matched deterministically to Q1–Qn.
                    </p>
                  </div>
                </div>
                <div className="inline-flex p-1 bg-slate-100 rounded-lg self-start">
                  {(
                    [
                      { id: 'pdf', label: 'Key PDF' },
                      { id: 'text', label: 'Paste Key' },
                      { id: 'embedded', label: 'Inside Paper' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAnswerKeyMode(m.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                        answerKeyMode === m.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {answerKeyMode === 'pdf' && (
                <div
                  className={`rounded-xl border-2 border-dashed p-5 ${
                    answerKeyFile
                      ? 'border-emerald-400 bg-emerald-50/40'
                      : 'border-slate-300 bg-slate-50/60'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {answerKeyFile ? answerKeyFile.name : 'Select Official Answer Key PDF'}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {answerKeyFile
                          ? `${(answerKeyFile.size / 1024).toFixed(0)} KB · Will match Q1..Qn automatically`
                          : 'Optional if answers are already ticked in the Paper PDF'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={answerKeyInputRef}
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={isParsing}
                        onChange={(e) => validateAndSetAnswerKeyFile(e.target.files?.[0] || null)}
                        className="text-xs text-slate-700 max-w-[230px] file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-700 file:text-white hover:file:bg-emerald-800 cursor-pointer"
                      />
                      {answerKeyFile && !isParsing && (
                        <button
                          type="button"
                          onClick={() => {
                            setAnswerKeyFile(null);
                            if (answerKeyInputRef.current) answerKeyInputRef.current.value = '';
                          }}
                          className="p-2 text-red-700 hover:bg-red-100 rounded-md"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {answerKeyMode === 'text' && (
                <textarea
                  rows={3}
                  value={answerKeyText}
                  onChange={(e) => setAnswerKeyText(e.target.value)}
                  placeholder="1-A, 2-C, 3-B, 4-D..."
                  className="w-full p-3 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                />
              )}

              {answerKeyMode === 'embedded' && (
                <p className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  Answers will be read from green ticks / marked keys inside the uploaded Question Paper PDF.
                </p>
              )}
            </div>

            {/* Extraction Controls + Sequential Progress */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Question Range Filter (Optional)
                  </label>
                  <input
                    type="text"
                    value={questionRange}
                    onChange={(e) => setQuestionRange(e.target.value)}
                    placeholder="Blank for All, or e.g. 1-50"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                {draftQuestions.length > 0 && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 pb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={appendMode}
                      onChange={(e) => setAppendMode(e.target.checked)}
                      className="rounded border-slate-300 text-blue-800"
                    />
                    Append to current table ({draftQuestions.length} Qs)
                  </label>
                )}
              </div>

              {(isParsing || parseStageLabel) && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 truncate">{parseStageLabel}</span>
                    <span className="font-mono-tabular font-semibold text-blue-800 shrink-0">
                      {totalBatches > 0
                        ? `${completedBatches}/${totalBatches} batches · ${uploadPercent}%`
                        : `${uploadPercent}%`}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-800 transition-all duration-300"
                      style={{ width: `${Math.max(3, uploadPercent)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>
                      Extracted live: <strong>{draftQuestions.length}</strong>
                      {matchedKeysCount !== null && (
                        <> · Answer Keys matched: <strong>{matchedKeysCount}</strong></>
                      )}
                    </span>
                    {isParsing && (
                      <button
                        type="button"
                        onClick={handleStopParsing}
                        className="inline-flex items-center gap-1 text-red-700 font-semibold hover:underline"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        Stop Parsing
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <span className="text-xs text-slate-500">
                  Sequential 2 pages/call · Missing options flagged in RED
                </span>
                <button
                  type="submit"
                  disabled={isParsing}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors disabled:opacity-60"
                >
                  {isParsing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Extracting 2-Page Batches...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      Extract &amp; Preview Table
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: EXCEL / CSV UPLOAD & DOWNLOAD PIPELINE */}
      {adminTab === 'excel' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Direct Excel (.xlsx) / CSV Upload
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Generate full mocks, 40-Q Subject Mocks, and 25-Q Topic Mocks directly from a clean spreadsheet without PDF AI extraction.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Default Exam Category &amp; Presets
              </label>
              <div className="grid grid-cols-4 gap-2">
                {EXAM_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleCategoryChange(cat)}
                    className={`px-2 py-1.5 text-xs font-semibold rounded-lg border ${
                      category === cat
                        ? 'border-blue-800 bg-blue-800 text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mock Paper Title
                </label>
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Duration (m)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Positive (+)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={positiveMarks}
                    onChange={(e) => setPositiveMarks(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Negative (-)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={negativeMarks}
                    onChange={(e) => setNegativeMarks(Math.abs(Number(e.target.value)))}
                    className="w-full px-2.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => downloadSampleExcelTemplate(category)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
            >
              <Download className="w-4 h-4" />
              Download Blank Excel Template ({category})
            </button>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Upload Filled .xlsx or .csv Sheet
            </h2>
            <p className="text-xs text-slate-600">
              Required columns: <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono text-[11px]">Exam_Category, Question_No, Question_Text, Option_A, Option_B, Option_C, Option_D, Correct_Answer, Subject, Topic</code>. For bilingual cells, separate English and Hindi using <code className="bg-slate-100 px-1 rounded">---</code> on a new line.
            </p>

            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-3">
              <FileSpreadsheet className="w-10 h-10 text-emerald-700 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                Choose an Excel (.xlsx / .xls) or UTF-8 CSV file
              </p>
              <div className="flex justify-center">
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => void handleExcelFileUpload(e.target.files?.[0] || null)}
                  className="text-xs text-slate-700 max-w-[260px] file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-700 file:text-white hover:file:bg-emerald-800 cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SHARED EDITABLE 10-COLUMN EXCEL PREVIEW & REPAIR TABLE (Visible on PDF & Excel tabs whenever drafts exist) */}
      {(adminTab === 'pdf' || adminTab === 'excel') && draftQuestions.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          {/* Toolbar */}
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Editable Staging Sheet ({draftQuestions.length} Questions)
                </h2>
                {incompleteCount > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-bold bg-red-100 text-red-800 rounded">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {incompleteCount} Missing Option / Text (Red)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-bold bg-emerald-100 text-emerald-800 rounded">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    All Rows Complete
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Exact columns: Exam_Category · Question_No · Question_Text · Option_A–D · Correct_Answer · Subject · Topic
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadAsExcel(draftQuestions, `${category}_${examTitle}`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
              >
                <Download className="w-3.5 h-3.5" />
                Download Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => downloadAsCsv(draftQuestions, `${category}_${examTitle}`)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                <Download className="w-3.5 h-3.5" />
                Download CSV
              </button>
              <button
                type="button"
                onClick={addBlankDraftRow}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Row
              </button>
              <button
                type="button"
                disabled={isPublishing || isParsing}
                onClick={() => void handlePublishDrafts()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60"
              >
                {isPublishing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileCheck2 className="w-4 h-4" />
                )}
                Publish to {category} &amp; Auto-Batch
              </button>
            </div>
          </div>

          {/* Filter Strip */}
          <div className="px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center gap-2 overflow-x-auto">
            {incompleteCount > 0 && (
              <button
                type="button"
                onClick={() => setShowIncompleteOnly((v) => !v)}
                className={`px-3 py-1 text-xs font-semibold rounded border whitespace-nowrap ${
                  showIncompleteOnly
                    ? 'bg-red-700 text-white border-red-700'
                    : 'bg-red-50 text-red-800 border-red-300'
                }`}
              >
                Red Incomplete Only ({incompleteCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setDraftSubjectFilter('ALL')}
              className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                draftSubjectFilter === 'ALL'
                  ? 'bg-blue-800 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              All ({draftQuestions.length})
            </button>
            {draftSubjectCounts.map(([subj, count]) => (
              <button
                key={subj}
                type="button"
                onClick={() => setDraftSubjectFilter(subj)}
                className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap ${
                  draftSubjectFilter === subj
                    ? 'bg-blue-800 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {subj} ({count})
              </button>
            ))}
          </div>

          {/* Exact 10-Column Editable Table */}
          <div className="overflow-x-auto max-h-[680px]">
            <table className="w-full text-xs text-left border-collapse min-w-[1250px]">
              <thead className="bg-slate-100 text-slate-700 font-semibold sticky top-0 z-10 border-b border-slate-300">
                <tr>
                  <th className="px-2.5 py-2.5 w-24">Exam_Category</th>
                  <th className="px-2 py-2.5 w-16">Q_No</th>
                  <th className="px-2.5 py-2.5 min-w-[260px]">Question_Text (En / --- / हिं)</th>
                  <th className="px-2 py-2.5 min-w-[140px]">Option_A</th>
                  <th className="px-2 py-2.5 min-w-[140px]">Option_B</th>
                  <th className="px-2 py-2.5 min-w-[140px]">Option_C</th>
                  <th className="px-2 py-2.5 min-w-[140px]">Option_D</th>
                  <th className="px-2 py-2.5 w-20">Correct_Ans</th>
                  <th className="px-2 py-2.5 w-36">Subject (Strict)</th>
                  <th className="px-2 py-2.5 w-32">Topic</th>
                  <th className="px-2 py-2.5 w-20 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 align-top">
                {filteredDrafts.map((q) => {
                  const isMissingRow = hasQuestionMissingFields(q);
                  const missingQ = !q.questionTextEn.trim() && !q.questionTextHi.trim();
                  const qCombined = formatBilingualCell(q.questionTextEn, q.questionTextHi);
                  const optValues = [0, 1, 2, 3].map((idx) => ({
                    val: formatBilingualCell(q.optionsEn[idx], q.optionsHi[idx]),
                    missing: !q.optionsEn[idx].trim() && !q.optionsHi[idx].trim(),
                  }));

                  return (
                    <tr
                      key={q.tempId}
                      className={isMissingRow ? 'bg-red-50/90' : 'bg-white hover:bg-slate-50/80'}
                    >
                      <td className="p-2">
                        <select
                          value={q.category}
                          onChange={(e) =>
                            updateDraftField(q.tempId, {
                              category: e.target.value as ExamCategory,
                            })
                          }
                          className="w-full px-1.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          {EXAM_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={1}
                          value={q.questionNumber}
                          onChange={(e) =>
                            updateDraftField(q.tempId, {
                              questionNumber: Number(e.target.value) || 1,
                            })
                          }
                          className="w-14 px-1.5 py-1.5 font-mono-tabular border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="p-2">
                        <textarea
                          rows={3}
                          value={qCombined}
                          onChange={(e) =>
                            handleUpdateBilingualCell(q.tempId, 'question', e.target.value)
                          }
                          placeholder="Missing Question Text!"
                          className={`w-full p-1.5 rounded border text-xs leading-snug ${
                            missingQ
                              ? 'border-red-500 bg-red-100/70 placeholder-red-700'
                              : 'border-slate-300 bg-white'
                          }`}
                        />
                      </td>
                      {optValues.map((opt, idx) => (
                        <td key={idx} className="p-2">
                          <textarea
                            rows={2}
                            value={opt.val}
                            onChange={(e) =>
                              handleUpdateBilingualCell(
                                q.tempId,
                                `opt${idx}` as 'opt0' | 'opt1' | 'opt2' | 'opt3',
                                e.target.value
                              )
                            }
                            placeholder={`Missing Opt ${(['A', 'B', 'C', 'D'] as const)[idx]}!`}
                            className={`w-full p-1.5 rounded border text-xs leading-snug ${
                              opt.missing
                                ? 'border-red-500 bg-red-100/80 placeholder-red-700 font-semibold'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </td>
                      ))}
                      <td className="p-2">
                        <select
                          value={q.correctOption}
                          onChange={(e) =>
                            updateDraftField(q.tempId, {
                              correctOption: e.target.value as OptionLetter,
                            })
                          }
                          className="w-full px-1.5 py-1.5 font-mono-tabular font-bold border border-slate-300 rounded bg-white"
                        >
                          {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <select
                          value={q.subject}
                          onChange={(e) =>
                            updateDraftField(q.tempId, {
                              subject: e.target.value as StrictSubject,
                            })
                          }
                          className="w-full px-1.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          {STRICT_SUBJECTS.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={q.topic}
                          onChange={(e) =>
                            updateDraftField(q.tempId, { topic: e.target.value })
                          }
                          className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setInspectModalId(q.tempId)}
                            title="Full Bilingual & Math Preview"
                            className="p-1.5 text-blue-800 hover:bg-blue-100 rounded"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeDraftRow(q.tempId)}
                            title="Delete Row"
                            className="p-1.5 text-red-700 hover:bg-red-100 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: QUESTION BANK MANAGER & 40Q / 25Q AUTO-BATCHING POOLS */}
      {adminTab === 'bank' && (
        <div className="space-y-6">
          {/* Category Filter Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {EXAM_CATEGORIES.map((cat) => {
                const count = allQuestions.filter((q) => q.category === cat).length;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setBankCategory(cat);
                      setBankSubjectFilter('ALL');
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border ${
                      bankCategory === cat
                        ? 'bg-blue-800 text-white border-blue-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {cat} ({count} Qs)
                  </button>
                );
              })}
            </div>
            <span className="text-xs text-slate-500">
              Full Papers: <strong>{bankDashboard.fullMocks.length}</strong> · 40-Q Subject Mocks:{' '}
              <strong>{bankDashboard.subjectMocks.length}</strong> · 25-Q Topic Mocks:{' '}
              <strong>{bankDashboard.topicMocks.length}</strong>
            </span>
          </div>

          {loadingBank ? (
            <div className="p-10 text-center text-sm text-slate-500">Loading Question Bank...</div>
          ) : (
            <>
              {/* Auto-Batching Live Progress Bars: 40Q Subjects & 25Q Topics */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* 40-Question Subject Pools */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Subject-Wise Pool Progress ({SUBJECT_BATCH_SIZE} Qs / Mock)
                      </h3>
                      <p className="text-xs text-slate-500">
                        Auto-locks &amp; publishes a new Subject Mock every {SUBJECT_BATCH_SIZE} unique questions.
                      </p>
                    </div>
                    <span className="text-xs font-bold px-2.5 py-1 rounded bg-blue-50 text-blue-800">
                      {bankDashboard.subjectMocks.length} Locked
                    </span>
                  </div>

                  {bankDashboard.subjectPools.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">
                      No questions in {bankCategory} yet.
                    </p>
                  ) : (
                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {bankDashboard.subjectPools.map((pool) => {
                        const pct = Math.round(
                          (pool.remainderCount / pool.targetBatchSize) * 100
                        );
                        return (
                          <div key={pool.subject} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-800">{pool.subject}</span>
                              <span className="font-mono-tabular text-slate-600">
                                {pool.lockedMocksCount > 0 && (
                                  <strong className="text-emerald-700 mr-2">
                                    {pool.lockedMocksCount} Mock{pool.lockedMocksCount > 1 ? 's' : ''} Live
                                  </strong>
                                )}
                                Next: {pool.remainderCount}/{pool.targetBatchSize} Qs
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pool.lockedMocksCount > 0 ? 'bg-emerald-600' : 'bg-blue-700'
                                }`}
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 25-Question Topic Pools */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Topic-Wise Pool Progress ({TOPIC_BATCH_SIZE} Qs / Mock)
                      </h3>
                      <p className="text-xs text-slate-500">
                        Auto-locks &amp; publishes a Topic Mock every {TOPIC_BATCH_SIZE} unique questions.
                      </p>
                    </div>
                    <span className="text-xs font-bold px-2.5 py-1 rounded bg-blue-50 text-blue-800">
                      {bankDashboard.topicMocks.length} Locked
                    </span>
                  </div>

                  {bankDashboard.topicPools.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4">
                      No topics collected in {bankCategory} yet.
                    </p>
                  ) : (
                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {bankDashboard.topicPools.map((pool) => {
                        const pct = Math.round(
                          (pool.remainderCount / pool.targetBatchSize) * 100
                        );
                        return (
                          <div key={`${pool.subject}_${pool.topic}`} className="space-y-1">
                            <div className="flex items-center justify-between text-xs gap-2">
                              <span className="font-semibold text-slate-800 truncate">
                                {pool.topic}{' '}
                                <span className="font-normal text-slate-500">({pool.subject})</span>
                              </span>
                              <span className="font-mono-tabular text-slate-600 shrink-0">
                                {pool.lockedMocksCount > 0 && (
                                  <strong className="text-emerald-700 mr-2">
                                    {pool.lockedMocksCount} Live
                                  </strong>
                                )}
                                Next: {pool.remainderCount}/{pool.targetBatchSize}
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pool.lockedMocksCount > 0 ? 'bg-emerald-600' : 'bg-indigo-600'
                                }`}
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Published Full-Length Papers Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Published {bankCategory} Full Papers ({bankDashboard.fullMocks.length})
                  </h3>
                </div>
                {bankDashboard.fullMocks.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500">
                    No full-length papers published under {bankCategory} yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {bankDashboard.fullMocks.map((paper) => (
                      <div
                        key={paper.id}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">{paper.title}</p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {paper.shiftDate} · {paper.questionCount} Qs · {paper.durationMinutes} mins · +{paper.positiveMarks} / -{paper.negativeMarks}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeletePaper(paper.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 self-start"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Paper
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Question Bank Search & Inline Edit/Delete */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    All {bankCategory} Questions ({filteredBankQuestions.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={bankSearch}
                        onChange={(e) => setBankSearch(e.target.value)}
                        placeholder="Search text or topic..."
                        className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
                      />
                    </div>
                    <select
                      value={bankSubjectFilter}
                      onChange={(e) => setBankSubjectFilter(e.target.value)}
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="ALL">All 13 Subjects</option>
                      {STRICT_SUBJECTS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredBankQuestions.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500">No matching questions found.</p>
                ) : (
                  <div className="overflow-x-auto max-h-[420px]">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-4 py-2.5">Paper / Q#</th>
                          <th className="px-3 py-2.5">Subject · Topic</th>
                          <th className="px-3 py-2.5">Question Preview</th>
                          <th className="px-3 py-2.5">Key</th>
                          <th className="px-4 py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredBankQuestions.slice(0, 150).map((q) => (
                          <tr key={q.id} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 whitespace-nowrap font-mono-tabular">
                              <span className="font-semibold text-slate-900">Q{q.questionNumber}</span>
                              <p className="text-[11px] text-slate-500 max-w-[140px] truncate">
                                {q.paperTitle}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="font-semibold text-blue-800">{q.subject}</span>
                              <p className="text-[11px] text-slate-500">{q.topic}</p>
                            </td>
                            <td className="px-3 py-2.5 max-w-md">
                              <p className="line-clamp-2 text-slate-800">
                                {q.questionTextEn || q.questionTextHi}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 font-mono-tabular font-bold text-emerald-700">
                              {q.correctOption}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setEditingBankQ({ ...q })}
                                className="p-1.5 text-blue-800 hover:bg-blue-100 rounded mr-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteBankQuestion(q.id)}
                                className="p-1.5 text-red-700 hover:bg-red-100 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: FULL DATABASE BACKUP (JSON) */}
      {adminTab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <HardDriveDownload className="w-6 h-6 text-blue-800 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Export Full Database Backup (.json)
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Download every published exam paper, question bank item, and student scorecard attempt as a portable JSON archive.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 p-4 rounded-lg bg-slate-50 border border-slate-200 text-center tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">Papers</p>
                <p className="text-lg font-bold text-slate-900">{allPapers.length}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Question Bank</p>
                <p className="text-lg font-bold text-blue-800">{allQuestions.length}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Scorecards</p>
                <p className="text-lg font-bold text-emerald-700">{attemptsCount}</p>
              </div>
            </div>

            <button
              type="button"
              disabled={isBackingUp}
              onClick={() => void handleExportJsonBackup()}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              {isBackingUp ? 'Generating JSON...' : 'Download Full Backup (.json)'}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <Upload className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Restore Database from Backup (.json)
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  Import a previously saved JSON backup to restore or migrate your entire question bank on any device.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'merge'}
                  onChange={() => setRestoreMode('merge')}
                />
                Merge with existing data
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-red-700 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                />
                Replace entire database
              </label>
            </div>

            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 text-center">
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleRestoreJsonBackup(e.target.files?.[0] || null)}
                className="text-xs text-slate-700 max-w-[260px] file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-700 file:text-white hover:file:bg-emerald-800 cursor-pointer"
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal: Deep Bilingual & Math Preview Editor for Draft Row */}
      {inspectedDraft && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-display font-bold text-sm sm:text-base">
                Detailed Bilingual Editor · Q{inspectedDraft.questionNumber} ({inspectedDraft.subject})
              </h3>
              <button
                type="button"
                onClick={() => setInspectModalId(null)}
                className="text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Question Text (English / Primary)
                  </label>
                  <textarea
                    rows={4}
                    value={inspectedDraft.questionTextEn}
                    onChange={(e) =>
                      updateDraftField(inspectedDraft.tempId, { questionTextEn: e.target.value })
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Question Text (हिन्दी Unicode)
                  </label>
                  <textarea
                    rows={4}
                    value={inspectedDraft.questionTextHi}
                    onChange={(e) =>
                      updateDraftField(inspectedDraft.tempId, { questionTextHi: e.target.value })
                    }
                    className="w-full p-2.5 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((letter, idx) => (
                  <div key={letter} className="p-3 rounded-lg border border-slate-200 space-y-2 bg-slate-50">
                    <span className="font-bold text-slate-800">Option {letter}</span>
                    <input
                      type="text"
                      placeholder={`English Option ${letter}`}
                      value={inspectedDraft.optionsEn[idx]}
                      onChange={(e) => {
                        const nextEn: [string, string, string, string] = [...inspectedDraft.optionsEn];
                        nextEn[idx] = e.target.value;
                        updateDraftField(inspectedDraft.tempId, { optionsEn: nextEn });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                    <input
                      type="text"
                      placeholder={`हिन्दी विकल्प ${letter}`}
                      value={inspectedDraft.optionsHi[idx]}
                      onChange={(e) => {
                        const nextHi: [string, string, string, string] = [...inspectedDraft.optionsHi];
                        nextHi[idx] = e.target.value;
                        updateDraftField(inspectedDraft.tempId, { optionsHi: nextHi });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    />
                  </div>
                ))}
              </div>

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <p className="font-semibold text-slate-700">Live KaTeX &amp; Bilingual Preview:</p>
                <div className="text-sm text-slate-900">
                  <MathText text={inspectedDraft.questionTextEn || inspectedDraft.questionTextHi} />
                </div>
                {inspectedDraft.questionTextHi &&
                  inspectedDraft.questionTextHi !== inspectedDraft.questionTextEn && (
                    <div className="text-sm text-slate-700">
                      <MathText text={inspectedDraft.questionTextHi} />
                    </div>
                  )}
                {(inspectedDraft.diagramSvg || inspectedDraft.diagramDescription) && (
                  <DiagramPreview
                    svg={inspectedDraft.diagramSvg}
                    description={inspectedDraft.diagramDescription}
                  />
                )}
              </div>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setInspectModalId(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900"
              >
                Done Editing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit Published Question Bank Item */}
      {editingBankQ && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveEditedBankQuestion(e)}
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="font-display font-bold text-sm">
                Edit Question Bank Item · Q{editingBankQ.questionNumber}
              </h3>
              <button
                type="button"
                onClick={() => setEditingBankQ(null)}
                className="text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Subject</label>
                  <select
                    value={editingBankQ.subject}
                    onChange={(e) =>
                      setEditingBankQ({
                        ...editingBankQ,
                        subject: e.target.value as StrictSubject,
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  >
                    {STRICT_SUBJECTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Topic</label>
                  <input
                    type="text"
                    value={editingBankQ.topic}
                    onChange={(e) => setEditingBankQ({ ...editingBankQ, topic: e.target.value })}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Correct Answer</label>
                  <select
                    value={editingBankQ.correctOption}
                    onChange={(e) =>
                      setEditingBankQ({
                        ...editingBankQ,
                        correctOption: e.target.value as OptionLetter,
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-bold"
                  >
                    {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Question (English)</label>
                <textarea
                  rows={3}
                  value={editingBankQ.questionTextEn}
                  onChange={(e) =>
                    setEditingBankQ({ ...editingBankQ, questionTextEn: e.target.value })
                  }
                  className="w-full p-2.5 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Question (हिन्दी)</label>
                <textarea
                  rows={3}
                  value={editingBankQ.questionTextHi}
                  onChange={(e) =>
                    setEditingBankQ({ ...editingBankQ, questionTextHi: e.target.value })
                  }
                  className="w-full p-2.5 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((l, idx) => (
                  <div key={l} className="space-y-1">
                    <label className="block font-semibold">Option {l}</label>
                    <input
                      type="text"
                      value={editingBankQ.optionsEn[idx]}
                      onChange={(e) => {
                        const next: [string, string, string, string] = [...editingBankQ.optionsEn];
                        next[idx] = e.target.value;
                        setEditingBankQ({ ...editingBankQ, optionsEn: next });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingBankQ(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
