import express from 'express';
import dotenv from 'dotenv';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

// Easily changeable default Admin PIN ("1234" by default, overridable via ADMIN_PIN env var)
const DEFAULT_ADMIN_PIN = '1234';
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SIGNING_KEY =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const STRICT_SUBJECTS = [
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

type StrictSubject = (typeof STRICT_SUBJECTS)[number];

const EXAM_CATEGORIES = [
  'SSC',
  'RSSB',
  'VDO',
  'Patwar',
  'RPSC',
  'SI',
  'CET',
  'Others',
] as const;

type ExamCategory = (typeof EXAM_CATEGORIES)[number];

let firebaseApiKey = '';
try {
  const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(firebaseConfigPath)) {
    const cfg = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { apiKey?: string };
    firebaseApiKey = cfg.apiKey || '';
  }
} catch {
  firebaseApiKey = '';
}
const ADMIN_EMAIL = 'rajdlewiix03@gmail.com';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 45 * 1024 * 1024 },
});

const parsePdfUpload = upload.fields([
  { name: 'pdf', maxCount: 1 },
  { name: 'answerKeyPdf', maxCount: 1 },
]);

const answerKeyUpload = upload.single('answerKeyPdf');

function getConfiguredAdminPin(): string {
  const envPin = (process.env.ADMIN_PIN || '').trim();
  return envPin || DEFAULT_ADMIN_PIN;
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const aHash = crypto.createHash('sha256').update(a).digest();
  const bHash = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

function signAdminSessionToken(): string {
  const exp = Date.now() + 12 * 60 * 60 * 1000; // 12 hours
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp, nonce })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `adm_${payload}.${sig}`;
}

function verifyAdminSessionToken(token: string): boolean {
  if (!token.startsWith('adm_')) return false;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return false;
  const payload = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

async function verifyAdminRequest(req: express.Request): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    return false;
  }

  // 1. Signed Admin PIN session token
  if (token.startsWith('adm_')) {
    return verifyAdminSessionToken(token);
  }

  // 2. Fallback: verified Firebase Admin ID token
  if (!firebaseApiKey) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!resp.ok) return false;
    const payload = (await resp.json()) as {
      users?: Array<{ email?: string; emailVerified?: boolean }>;
    };
    const user = payload.users?.[0];
    return Boolean(
      user?.emailVerified &&
        user.email &&
        user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    );
  } catch {
    return false;
  }
}

function sanitizeSvg(rawSvg: string): string {
  if (!rawSvg || typeof rawSvg !== 'string') return '';
  const trimmed = rawSvg.trim();
  if (!trimmed.toLowerCase().startsWith('<svg')) return '';
  return trimmed
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, '');
}

function normalizeCategory(raw: string): ExamCategory {
  const clean = (raw || '').trim().toLowerCase();
  const exact = EXAM_CATEGORIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes('ssc')) return 'SSC';
  if (clean.includes('vdo')) return 'VDO';
  if (clean.includes('patwar')) return 'Patwar';
  if (clean.includes('rpsc') || clean.includes('ras')) return 'RPSC';
  if (clean === 'si' || clean.includes('sub inspector')) return 'SI';
  if (clean.includes('cet')) return 'CET';
  if (clean.includes('rssb') || clean.includes('rsmssb')) return 'RSSB';
  return 'Others';
}

function normalizeStrictSubject(raw: string): StrictSubject {
  const clean = (raw || '').trim().toLowerCase();
  const exact = STRICT_SUBJECTS.find((s) => s.toLowerCase() === clean);
  if (exact) return exact;

  if (
    clean.includes('art') ||
    clean.includes('culture') ||
    clean.includes('कला') ||
    clean.includes('संस्कृति') ||
    clean.includes('dance') ||
    clean.includes('festival') ||
    clean.includes('fort')
  ) {
    return 'Art & Culture';
  }
  if (clean.includes('rajasthan') || clean.includes('राजस्थान')) {
    return 'Rajasthan GK';
  }
  if (
    clean.includes('history') ||
    clean.includes('इतिहास') ||
    clean.includes('ancient') ||
    clean.includes('medieval') ||
    clean.includes('modern') ||
    clean.includes('dynasty')
  ) {
    return 'History';
  }
  if (
    clean.includes('geo') ||
    clean.includes('भूगोल') ||
    clean.includes('river') ||
    clean.includes('climate') ||
    clean.includes('soil')
  ) {
    return 'Geography';
  }
  if (
    clean.includes('polity') ||
    clean.includes('constit') ||
    clean.includes('राजव्यवस्था') ||
    clean.includes('panchayat') ||
    clean.includes('parliament')
  ) {
    return 'Polity';
  }
  if (
    clean.includes('econ') ||
    clean.includes('अर्थ') ||
    clean.includes('budget') ||
    clean.includes('gdp') ||
    clean.includes('bank')
  ) {
    return 'Economics';
  }
  if (
    clean.includes('computer') ||
    clean.includes('कंप्यूटर') ||
    clean.includes('dbms') ||
    clean.includes('network')
  ) {
    return 'Computer';
  }
  if (
    clean.includes('current') ||
    clean.includes('करेंट') ||
    clean.includes('समसामयिक') ||
    clean.includes('award')
  ) {
    return 'Current Affairs';
  }
  if (
    clean.includes('hindi') ||
    clean.includes('हिन्दी') ||
    clean.includes('हिंदी') ||
    clean.includes('सन्धि') ||
    clean.includes('समास')
  ) {
    return 'Hindi';
  }
  if (
    clean.includes('english') ||
    clean.includes('comprehension') ||
    clean.includes('synonym') ||
    clean.includes('antonym')
  ) {
    return 'English';
  }
  if (
    clean.includes('reason') ||
    clean.includes('mental') ||
    clean.includes('intelligence') ||
    clean.includes('तर्क') ||
    clean.includes('syllogism')
  ) {
    return 'Reasoning';
  }
  if (
    clean.includes('math') ||
    clean.includes('quant') ||
    clean.includes('गणित') ||
    clean.includes('arithmetic') ||
    clean.includes('trigon') ||
    clean.includes('algebra')
  ) {
    return 'Mathematics';
  }
  if (
    clean.includes('science') ||
    clean.includes('physics') ||
    clean.includes('chem') ||
    clean.includes('bio') ||
    clean.includes('विज्ञान') ||
    clean.includes('agri') ||
    clean.includes('horti') ||
    clean.includes('animal')
  ) {
    return 'Science';
  }

  return 'Rajasthan GK';
}

function normalizeCorrectOption(opt: string): 'A' | 'B' | 'C' | 'D' {
  const clean = (opt || '').trim().toUpperCase();
  if (clean === '1' || clean.startsWith('A') || clean.startsWith('(A)') || clean === 'अ') return 'A';
  if (clean === '2' || clean.startsWith('B') || clean.startsWith('(B)') || clean === 'ब') return 'B';
  if (clean === '3' || clean.startsWith('C') || clean.startsWith('(C)') || clean === 'स') return 'C';
  if (clean === '4' || clean.startsWith('D') || clean.startsWith('(D)') || clean === 'द') return 'D';
  return 'A';
}

function parseSimpleAnswerKeyText(text: string): Record<string, 'A' | 'B' | 'C' | 'D'> {
  const map: Record<string, 'A' | 'B' | 'C' | 'D'> = {};
  const regex = /(?:^|[\s,;|])(?:Q\.?\s*)?(\d{1,3})\s*[-:.)\]]\s*\(?([A-Da-d1-4अ-द])\)?(?=$|[\s,;|])/gm;
  let match: RegExpExecArray | null = regex.exec(text);
  while (match) {
    const qNum = Number(match[1]);
    if (qNum >= 1 && qNum <= 400) {
      map[String(qNum)] = normalizeCorrectOption(match[2]);
    }
    match = regex.exec(text);
  }
  return map;
}

// Simple per-IP throttle for student AI walkthrough endpoint
const explainRateMap = new Map<string, { count: number; resetAt: number }>();
function checkExplainRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = explainRateMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    explainRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('timeout');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Admin PIN Authentication (default PIN "1234", server-verified with HMAC bearer token)
  app.post('/api/admin/login-pin', (req: express.Request, res: express.Response) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (!pin || pin.length > 64) {
      res.status(400).json({ error: 'Please enter the Admin PIN.' });
      return;
    }

    const expectedPin = getConfiguredAdminPin();
    if (!timingSafeStringMatch(pin, expectedPin)) {
      res.status(401).json({ error: 'Incorrect Admin PIN. Access denied.' });
      return;
    }

    const token = signAdminSessionToken();
    res.json({ token, expiresInHours: 12 });
  });

  // Verify active Admin session token
  app.get('/api/admin/verify', async (req: express.Request, res: express.Response) => {
    const isValid = await verifyAdminRequest(req);
    if (!isValid) {
      res.status(401).json({ valid: false });
      return;
    }
    res.json({ valid: true });
  });

  // Fast Step 1: Extract Official Answer Key PDF / Text into a compact { qNumber: 'A'|'B'|'C'|'D' } map
  app.post('/api/admin/parse-answer-key', async (req: express.Request, res: express.Response) => {
    res.setTimeout(180000);

    const isAdmin = await verifyAdminRequest(req);
    if (!isAdmin) {
      res.status(403).json({ error: 'Admin PIN verification required.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    answerKeyUpload(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg = uploadErr instanceof Error ? uploadErr.message : 'Answer Key upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      try {
        const answerKeyFile = req.file;
        const answerKeyText =
          typeof req.body?.answerKeyText === 'string' ? req.body.answerKeyText.trim() : '';

        if (!answerKeyFile && !answerKeyText) {
          res.json({ answerKeyMap: {}, count: 0 });
          return;
        }

        // Instant regex fast-path for clean pasted key lists like "1-A, 2-C, 3-B..."
        if (!answerKeyFile && answerKeyText) {
          const quickMap = parseSimpleAnswerKeyText(answerKeyText);
          if (Object.keys(quickMap).length >= 5) {
            res.json({ answerKeyMap: quickMap, count: Object.keys(quickMap).length });
            return;
          }
        }

        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        if (answerKeyFile) {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: answerKeyFile.buffer.toString('base64'),
            },
          });
          parts.push({
            text: 'Extract every question number and its official answer key option from this answer key PDF. Normalize options to A, B, C, or D (1/अ->A, 2/ब->B, 3/स->C, 4/द->D). If a paper has multiple series/sets (e.g. A, B, C, D or Master), use the first/primary Master series column.',
          });
        } else {
          parts.push({
            text: `Extract every question number and its official answer key option (A, B, C, or D) from this text:\n\n${answerKeyText.slice(0, 30000)}`,
          });
        }

        const response = await withGeminiRetry(async () => {
          try {
            return await ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: { parts },
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    answers: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          q: { type: Type.INTEGER },
                          a: { type: Type.STRING },
                        },
                        required: ['q', 'a'],
                      },
                    },
                  },
                  required: ['answers'],
                },
              },
            });
          } catch (liteErr) {
            const msg = liteErr instanceof Error ? liteErr.message : String(liteErr);
            if (msg.includes('404') || msg.includes('NOT_FOUND')) {
              return await ai.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: { parts },
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      answers: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            q: { type: Type.INTEGER },
                            a: { type: Type.STRING },
                          },
                          required: ['q', 'a'],
                        },
                      },
                    },
                    required: ['answers'],
                  },
                },
              });
            }
            throw liteErr;
          }
        });

        let rawJson = (response.text || '{"answers":[]}').trim();
        rawJson = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(rawJson) as { answers?: Array<{ q?: number; a?: string }> };

        const answerKeyMap: Record<string, 'A' | 'B' | 'C' | 'D'> = {};
        if (Array.isArray(parsed.answers)) {
          for (const entry of parsed.answers) {
            const qNum = Number(entry.q);
            if (qNum >= 1 && qNum <= 400 && entry.a) {
              answerKeyMap[String(qNum)] = normalizeCorrectOption(String(entry.a));
            }
          }
        }

        res.json({
          answerKeyMap,
          count: Object.keys(answerKeyMap).length,
        });
      } catch (err) {
        console.error('Answer Key Parse Error:', err);
        const message = err instanceof Error ? err.message : 'Failed to parse Answer Key.';
        res.status(500).json({ error: message });
      }
    });
  });

  // Step 2: Sequential 2-page PDF chunk parser with Strict Single-Subject Tagging & Bilingual Devanagari Preservation
  app.post('/api/admin/parse-pdf', async (req: express.Request, res: express.Response) => {
    res.setTimeout(300000);

    const isAdmin = await verifyAdminRequest(req);
    if (!isAdmin) {
      res.status(403).json({ error: 'Admin PIN verification required.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
      return;
    }

    parsePdfUpload(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg = uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      try {
        const files = (req.files || {}) as {
          pdf?: Express.Multer.File[];
          answerKeyPdf?: Express.Multer.File[];
        };
        const questionPaperFile = files.pdf?.[0];
        const answerKeyFile = files.answerKeyPdf?.[0];

        const examName = String(req.body?.examName || 'Competitive Examination').slice(0, 180);
        const category = normalizeCategory(String(req.body?.category || req.body?.examBoard || 'RSSB'));
        const shiftDate = String(req.body?.shiftDate || '').slice(0, 100);
        const questionRange = String(req.body?.questionRange || '').trim().slice(0, 40);
        const chunkLabel = String(req.body?.chunkLabel || '').trim().slice(0, 60);
        const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
        const answerKeyText =
          typeof req.body?.answerKeyText === 'string' ? req.body.answerKeyText.trim() : '';

        let answerKeyMap: Record<string, 'A' | 'B' | 'C' | 'D'> = {};
        if (typeof req.body?.answerKeyMap === 'string' && req.body.answerKeyMap.trim()) {
          try {
            const parsedMap = JSON.parse(req.body.answerKeyMap) as Record<string, string>;
            for (const [k, v] of Object.entries(parsedMap)) {
              answerKeyMap[String(k)] = normalizeCorrectOption(String(v));
            }
          } catch {
            // Ignore malformed optional map
          }
        }

        if (!questionPaperFile && !rawText) {
          res.status(400).json({ error: 'Please select and upload a Question Paper PDF (or paste question text).' });
          return;
        }

        const rangeInstruction = questionRange
          ? `\nRANGE FILTER: Only extract questions numbered ${questionRange}.`
          : '';

        const hasPreParsedKey = Object.keys(answerKeyMap).length > 0;
        const answerKeySourceNote = hasPreParsedKey
          ? 'An official Answer Key map is already verified and will be applied by Q#. Still extract any marked option if visible, otherwise put "A".'
          : answerKeyFile
          ? 'A separate Official Answer Key PDF is attached as Document 2. Match every question number to its exact correct option in Document 2.'
          : answerKeyText
          ? 'An Official Answer Key list is provided in prompt text. Match every question number to its exact option.'
          : 'Extract the marked correct option from the Question Paper (ticks/green highlights/key table), or put "A" if unmarked.';

        const systemInstruction = `You are a precision Indian competitive exam parser for ${category} (${examName}).
Extract EVERY complete MCQ visible in this small 2-page PDF batch${chunkLabel ? ` (${chunkLabel})` : ''}. Skip cover/instruction/rough-work pages.${rangeInstruction}

CRITICAL RULES:
1. STRICT SINGLE-SUBJECT TAGGING (NO MERGED SUBJECTS):
   You MUST classify each question's "subject" into EXACTLY ONE of these 13 exact strings:
   ${STRICT_SUBJECTS.map((s) => `"${s}"`).join(', ')}
   NEVER invent or combine subjects like "Science & Tech", "History & Culture", "Rajasthan GK & History", or "Hindi & English". Pick the single best matching subject from the 13 names above.
   - Note: Rajasthan-specific history/festivals/forts -> "History" or "Art & Culture" or "Rajasthan GK". Agriculture/biology/physics/chemistry -> "Science".
2. SPECIFIC TOPIC:
   Tag a concise, specific 1-3 word "topic" (e.g., "Trigonometry", "Syllogism", "Mewar History", "Polity", "Synonyms", "Sandhi", "Rivers of Rajasthan", "MS Excel").
3. BILINGUAL HINDI + ENGLISH (UNICODE DEVANAGARI):
   - Always extract BOTH English and Hindi if both columns/languages are printed in the PDF!
   - Put clean English in "questionTextEn" & "optionsEn" (4 items), and clean Unicode Devanagari Hindi in "questionTextHi" & "optionsHi" (4 items).
   - IMPORTANT: Even if the PDF text layer uses legacy Kruti Dev / Chanakya encoding, READ THE PAGE VISUALLY and output accurate Unicode Devanagari Hindi! Never output garbled Latin characters in "questionTextHi" or "optionsHi".
   - If a question is printed ONLY in Hindi (e.g., General Hindi section), put the clean Unicode Hindi in "questionTextHi"/"optionsHi" AND in "questionTextEn"/"optionsEn".
   - If printed ONLY in English (e.g., English section), put English in "questionTextEn"/"optionsEn" and leave "questionTextHi": "" and "optionsHi": ["","","",""].
4. NO FABRICATED OPTIONS (STRICT INTEGRITY):
   - Output ONLY the 4 real options (A), (B), (C), (D). Strip "(A) " / "(B) " prefixes cleanly.
   - IGNORE option "(E) Question not attempted / अनुत्तरित प्रश्न".
   - If an option is genuinely missing/illegible/cut-off in the PDF, output "" (empty string) at that index so the Admin editor highlights it in RED. NEVER invent fake filler text like "Option B".
5. FORMATTING:
   - Preserve Match List-I / List-II tables, Assertion/Reason statements, and sub-statements (a)-(e) neatly using newlines. Format math equations with inline KaTeX $...$.
6. ANSWER KEY:
   - ${answerKeySourceNote} Normalize "correctOption" to "A", "B", "C", or "D".
7. DIAGRAM:
   - Only include a compact inline "<svg viewBox=\\"0 0 280 160\\" ...>" in "diagramSvg" if the question actually contains a visual figure/chart; otherwise omit "diagramSvg".`;

        const compactKeyPreview = hasPreParsedKey
          ? Object.entries(answerKeyMap)
              .slice(0, 400)
              .map(([q, a]) => `${q}:${a}`)
              .join(', ')
          : '';

        const userPrompt = `Exam Category: ${category} | Exam: ${examName}${shiftDate ? ` (${shiftDate})` : ''}${chunkLabel ? ` | Batch: ${chunkLabel}` : ''}${questionRange ? ` | Range: ${questionRange}` : ''}.
${compactKeyPreview ? `Official Answer Key: ${compactKeyPreview}\n` : ''}${answerKeyText ? `Answer Key Text:\n${answerKeyText.slice(0, 12000)}\n` : ''}
Extract all questions in this batch cleanly in JSON.`;

        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

        if (questionPaperFile) {
          if (
            questionPaperFile.mimetype !== 'application/pdf' &&
            !questionPaperFile.originalname.toLowerCase().endsWith('.pdf')
          ) {
            res.status(400).json({ error: 'Question Paper must be a PDF file.' });
            return;
          }
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: questionPaperFile.buffer.toString('base64'),
            },
          });
        } else {
          parts.push({ text: `QUESTION PAPER TEXT:\n${rawText.slice(0, 30000)}` });
        }

        if (answerKeyFile) {
          parts.push({ text: 'DOCUMENT 2: OFFICIAL ANSWER KEY PDF' });
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: answerKeyFile.buffer.toString('base64'),
            },
          });
        }

        parts.push({ text: userPrompt });

        const chunkConfig = {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    questionNumber: { type: Type.INTEGER },
                    subject: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    questionTextEn: { type: Type.STRING },
                    questionTextHi: { type: Type.STRING },
                    optionsEn: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    optionsHi: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    correctOption: { type: Type.STRING },
                    hasDiagram: { type: Type.BOOLEAN },
                    diagramDescription: { type: Type.STRING },
                    diagramSvg: { type: Type.STRING },
                  },
                  required: [
                    'questionNumber',
                    'subject',
                    'topic',
                    'questionTextEn',
                    'optionsEn',
                    'correctOption',
                  ],
                },
              },
            },
            required: ['questions'],
          },
        };

        const response = await withGeminiRetry(async () => {
          try {
            return await ai.models.generateContent({
              model: 'gemini-3.1-flash-lite',
              contents: { parts },
              config: {
                ...chunkConfig,
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              },
            });
          } catch (liteErr) {
            const msg = liteErr instanceof Error ? liteErr.message : String(liteErr);
            if (msg.includes('404') || msg.includes('NOT_FOUND')) {
              return await ai.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: { parts },
                config: {
                  ...chunkConfig,
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              });
            }
            throw liteErr;
          }
        });

        let parsedText = (response.text || '{"questions":[]}').trim();
        parsedText = parsedText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();

        let parsedJson: { questions?: Array<Record<string, unknown>> };
        try {
          parsedJson = JSON.parse(parsedText) as { questions?: Array<Record<string, unknown>> };
        } catch {
          res.status(502).json({
            error:
              'Batch output exceeded JSON limit. Try splitting with a smaller Question Range (e.g. 1-40).',
          });
          return;
        }

        const rawQuestions = Array.isArray(parsedJson.questions) ? parsedJson.questions : [];

        const normalized = rawQuestions.map((q, idx) => {
          const optEnRaw = Array.isArray(q.optionsEn) ? q.optionsEn.map((x) => String(x || '').trim()) : [];
          const optHiRaw = Array.isArray(q.optionsHi) ? q.optionsHi.map((x) => String(x || '').trim()) : [];

          // Preserve empty strings ("") if an option is missing so Admin UI highlights missing options in RED
          const optionsEn: [string, string, string, string] = [
            optEnRaw[0] || optHiRaw[0] || '',
            optEnRaw[1] || optHiRaw[1] || '',
            optEnRaw[2] || optHiRaw[2] || '',
            optEnRaw[3] || optHiRaw[3] || '',
          ];
          const optionsHi: [string, string, string, string] = [
            optHiRaw[0] || '',
            optHiRaw[1] || '',
            optHiRaw[2] || '',
            optHiRaw[3] || '',
          ];

          const qNum = Math.min(400, Math.max(1, Number(q.questionNumber) || idx + 1));
          const mappedKey = answerKeyMap[String(qNum)];
          const cleanSvg = sanitizeSvg(String(q.diagramSvg || ''));
          const textEn = String(q.questionTextEn || q.questionTextHi || '').trim().slice(0, 4000);
          const textHi = String(q.questionTextHi || '').trim().slice(0, 4000);

          return {
            tempId: `draft_${Date.now()}_${qNum}_${idx}`,
            category,
            questionNumber: qNum,
            subject: normalizeStrictSubject(String(q.subject || '')),
            topic: String(q.topic || 'General').slice(0, 100).trim() || 'General',
            questionTextEn: textEn,
            questionTextHi: textHi,
            optionsEn,
            optionsHi,
            correctOption: mappedKey || normalizeCorrectOption(String(q.correctOption || 'A')),
            hasDiagram: Boolean(q.hasDiagram || cleanSvg),
            diagramDescription: String(q.diagramDescription || '').slice(0, 1000),
            diagramSvg: cleanSvg.slice(0, 16000),
            explanationEn: '',
            explanationHi: '',
          };
        });

        res.json({ questions: normalized });
      } catch (err) {
        console.error('PDF Parse Error:', err);
        const message = err instanceof Error ? err.message : 'Failed to parse PDF with Gemini AI.';
        res.status(500).json({ error: message });
      }
    });
  });

  // Student-Accessible AI Explanation Endpoint (Server holds GEMINI_API_KEY securely)
  app.post('/api/ai/explain', async (req: express.Request, res: express.Response) => {
    try {
      const clientIp = req.ip || 'unknown';
      if (!checkExplainRateLimit(clientIp)) {
        res.status(429).json({ error: 'Too many explanation requests. Please wait a minute.' });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({ error: 'Gemini API key is not configured on the server.' });
        return;
      }

      const {
        questionTextEn,
        optionsEn,
        correctOption,
        userOption,
        subject,
        topic,
      } = req.body as {
        questionTextEn?: unknown;
        optionsEn?: unknown;
        correctOption?: unknown;
        userOption?: unknown;
        subject?: unknown;
        topic?: unknown;
      };

      if (
        typeof questionTextEn !== 'string' ||
        !questionTextEn.trim() ||
        !Array.isArray(optionsEn) ||
        optionsEn.length !== 4 ||
        typeof correctOption !== 'string'
      ) {
        res.status(400).json({ error: 'Invalid question payload.' });
        return;
      }

      const safeOptions = optionsEn.map((o) => String(o || '').slice(0, 500));
      const safeCorrect = normalizeCorrectOption(correctOption);

      const prompt = `You are an expert Indian competitive exam mentor (SSC, RSSB, RPSC, VDO, Patwar). Provide a clear, concise step-by-step explanation for this question.
Subject: ${String(subject || 'General').slice(0, 80)}
Topic: ${String(topic || 'General').slice(0, 80)}
Question: ${questionTextEn.slice(0, 3000)}
Options:
A) ${safeOptions[0]}
B) ${safeOptions[1]}
C) ${safeOptions[2]}
D) ${safeOptions[3]}
Correct Option: ${safeCorrect}
Candidate Selected: ${typeof userOption === 'string' && userOption ? userOption.slice(0, 10) : 'Unattempted'}

Include:
1. Core concept / fact or shortcut trick.
2. Step-by-step derivation using inline KaTeX $...$ math delimiters where helpful.
3. Why option ${safeCorrect} is correct.
Provide both English ("explanationEn") and clean Unicode Hindi ("explanationHi") explanations.`;

      const response = await withGeminiRetry(async () => {
        try {
          return await ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  explanationEn: { type: Type.STRING },
                  explanationHi: { type: Type.STRING },
                },
                required: ['explanationEn', 'explanationHi'],
              },
            },
          });
        } catch (liteErr) {
          const msg = liteErr instanceof Error ? liteErr.message : String(liteErr);
          if (msg.includes('404') || msg.includes('NOT_FOUND')) {
            return await ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: prompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    explanationEn: { type: Type.STRING },
                    explanationHi: { type: Type.STRING },
                  },
                  required: ['explanationEn', 'explanationHi'],
                },
              },
            });
          }
          throw liteErr;
        }
      });

      let raw = (response.text || '{}').trim();
      raw = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const json = JSON.parse(raw) as {
        explanationEn?: string;
        explanationHi?: string;
      };

      res.json({
        explanationEn: String(json.explanationEn || 'Solution generated.').slice(0, 4000),
        explanationHi: String(json.explanationHi || json.explanationEn || '').slice(0, 4000),
      });
    } catch (err) {
      console.error('AI Explain Error:', err);
      const message = err instanceof Error ? err.message : 'Failed to generate AI explanation.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Exam CBT server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
