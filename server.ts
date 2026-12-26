import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ASSISTANT_ALLOWED_TOOL_NAME_SET,
  ASSISTANT_MODEL,
  INVENTORY_ANALYSIS_MODELS,
  INVOICE_SCANNER_MODEL,
} from './src/config/geminiModels';
import { sanitizePlainText, SlidingWindowRateLimiter } from './src/domain/security';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
// Trust exactly one reverse-proxy hop (e.g. Cloud Run) so req.ip cannot be spoofed via raw X-Forwarded-For.
app.set('trust proxy', 1);

const CSP_SCRIPT_SRC = isProduction
  ? "script-src 'self'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";

const CSP_POLICY = [
  "default-src 'self'",
  CSP_SCRIPT_SRC,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self' https://*.ai.studio https://aistudio.google.com https://*.google.com https://*.run.app",
].join('; ');

// Security headers (compatible with AI Studio preview iframe)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Content-Security-Policy', CSP_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
  next();
});

// Prevent caching of API responses
app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const apiGeneralLimiter = new SlidingWindowRateLimiter(120, 60_000);
const aiEndpointLimiter = new SlidingWindowRateLimiter(25, 60_000);

function getClientKey(req: Request): string {
  return req.ip || 'unknown_ip';
}

// Daily global cap on Gemini calls (configured via GEMINI_DAILY_LIMIT)
const DAILY_CAP_DEFAULT = 200;
function getGeminiDailyLimit(): number {
  const raw = Number.parseInt(process.env.GEMINI_DAILY_LIMIT || '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DAILY_CAP_DEFAULT;
}

let dailyUsageUtcDay = new Date().toISOString().slice(0, 10);
let dailyUsageCount = 0;

function checkAndIncrementGeminiDailyQuota(): { allowed: boolean; limit: number } {
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (todayUtc !== dailyUsageUtcDay) {
    dailyUsageUtcDay = todayUtc;
    dailyUsageCount = 0;
  }
  const limit = getGeminiDailyLimit();
  if (dailyUsageCount >= limit) {
    return { allowed: false, limit };
  }
  dailyUsageCount += 1;
  return { allowed: true, limit };
}

// Rate limiters run BEFORE any body parsing to reject floods cheaply.
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  const key = `api:${getClientKey(req)}`;
  const check = apiGeneralLimiter.check(key);
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      code: 'RATE_LIMITED',
      error: `تم تجاوز الحد المسموح للطلبات. حاول مجدداً بعد ${check.retryAfterSeconds} ثانية.`,
    });
  }
  next();
});

app.use('/api/gemini', (req: Request, res: Response, next: NextFunction) => {
  const key = `ai:${getClientKey(req)}`;
  const check = aiEndpointLimiter.check(key);
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSeconds));
    return res.status(429).json({
      success: false,
      code: 'AI_RATE_LIMITED',
      error: `تم إرسال طلبات متكررة لخدمة الذكاء الاصطناعي. انتظر ${check.retryAfterSeconds} ثانية ثم أعد المحاولة.`,
    });
  }
  next();
});

// Per-route JSON body parsers
const smallJsonParser = express.json({ limit: '200kb' });
const scanInvoiceJsonParser = express.json({ limit: '15mb' });

// Initialize GoogleGenAI server-side with required headers
let aiClient: GoogleGenAI | null = null;
function getAI(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!aiClient) {
    try {
      aiClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    } catch (err) {
      console.error('Failed to initialize server-side GoogleGenAI:', err);
      return null;
    }
  }
  return aiClient;
}

const MAX_ASSISTANT_CONTENTS = 30;
const MAX_ASSISTANT_TEXT_CHARS = 8000;
const ALLOWED_CONTENT_ROLES = new Set(['user', 'model', 'function', 'tool']);

function validateAssistantContents(contents: unknown): string | null {
  if (!Array.isArray(contents) || contents.length === 0 || contents.length > MAX_ASSISTANT_CONTENTS) {
    return 'يرجى إرسال نص السؤال للمساعد الذكي بصيغة صالحة (بحد أقصى 30 رسالة).';
  }
  for (const item of contents) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return 'أحد عناصر المحادثة غير صالح.';
    }
    const entry = item as Record<string, unknown>;
    if (entry.role !== undefined) {
      if (typeof entry.role !== 'string' || !ALLOWED_CONTENT_ROLES.has(entry.role)) {
        return 'دور الرسالة في المحادثة غير مسموح.';
      }
    }
    if (!Array.isArray(entry.parts) || entry.parts.length === 0 || entry.parts.length > 20) {
      return 'محتوى الرسالة غير صالح.';
    }
    for (const part of entry.parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        return 'أحد أجزاء الرسالة غير صالح.';
      }
      const p = part as Record<string, unknown>;
      if (p.text !== undefined) {
        if (typeof p.text !== 'string' || p.text.length > MAX_ASSISTANT_TEXT_CHARS) {
          return `يتجاوز نص الرسالة الحد الأقصى المسموح به (${MAX_ASSISTANT_TEXT_CHARS} حرف).`;
        }
      }
    }
  }
  return null;
}

function validateAndSanitizeAssistantTools(
  tools: unknown
): { ok: true; sanitizedTools?: Array<{ functionDeclarations: any[] }> } | { ok: false; error: string } {
  if (tools === undefined || tools === null) {
    return { ok: true, sanitizedTools: undefined };
  }
  if (!Array.isArray(tools)) {
    return { ok: false, error: 'تعريف الأدوات المرسل غير صالح.' };
  }
  if (tools.length === 0) {
    return { ok: true, sanitizedTools: undefined };
  }

  const sanitizedDecls: any[] = [];
  for (const toolEntry of tools) {
    if (!toolEntry || typeof toolEntry !== 'object' || Array.isArray(toolEntry)) {
      return { ok: false, error: 'صيغة الأداة غير صالحة.' };
    }
    const keys = Object.keys(toolEntry as Record<string, unknown>);
    if (keys.length !== 1 || keys[0] !== 'functionDeclarations') {
      return { ok: false, error: 'يُسمح فقط بأدوات القراءة المعتمدة للمساعد الذكي.' };
    }
    const decls = (toolEntry as Record<string, unknown>).functionDeclarations;
    if (!Array.isArray(decls)) {
      return { ok: false, error: 'قائمة دوال المساعد غير صالحة.' };
    }
    for (const decl of decls) {
      if (!decl || typeof decl !== 'object' || Array.isArray(decl)) {
        return { ok: false, error: 'تعريف إحدى الدوال غير صالح.' };
      }
      const name = (decl as Record<string, unknown>).name;
      if (typeof name !== 'string' || !ASSISTANT_ALLOWED_TOOL_NAME_SET.has(name)) {
        return {
          ok: false,
          error: `الأداة المطلوبة غير مسموح بها للمساعد الذكي: ${typeof name === 'string' ? name : 'unknown'}.`,
        };
      }
      sanitizedDecls.push(decl);
    }
  }

  if (sanitizedDecls.length === 0) {
    return { ok: true, sanitizedTools: undefined };
  }
  return { ok: true, sanitizedTools: [{ functionDeclarations: sanitizedDecls }] };
}

function enforceGeminiDailyLimit(res: Response): boolean {
  const quota = checkAndIncrementGeminiDailyQuota();
  if (!quota.allowed) {
    res.status(429).json({
      success: false,
      code: 'GEMINI_DAILY_LIMIT_REACHED',
      error: `تم الوصول إلى الحد اليومي لاستخدام خدمات الذكاء الاصطناعي (${quota.limit} طلب/يوم). حاول مجدداً غداً.`,
    });
    return false;
  }
  return true;
}

// Health check route (must not disclose internal configuration details such as geminiConfigured)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Dedicated Inventory Analysis Endpoint
app.post('/api/gemini/inventory-analysis', smallJsonParser, async (req: Request, res: Response) => {
  try {
    const { officeName, contextData } = req.body || {};
    const safeOfficeName = sanitizePlainText(officeName, 120) || 'المكتب الطبي';
    if (!contextData || typeof contextData !== 'object') {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CONTEXT',
        error: 'بيانات المخزون المطلوبة للتحليل غير صالحة.',
      });
    }
    const ai = getAI();

    if (!ai) {
      return res.status(200).json({
        success: false,
        fallback: true,
        message: 'خدمة التحليل الذكي غير مفعلة على الخادم.',
      });
    }

    if (!enforceGeminiDailyLimit(res)) return;

    const prompt = `أنت خبير سلاسل إمداد طبية وإدارة مستودعات للمستشفيات والمكاتب الطبية في العراق.
قم بتحليل بيانات المخزون التالية لمكتب "${safeOfficeName}" وقدم تقريراً استراتيجياً باللغة العربية:
بيانات المخزون:
${JSON.stringify(contextData, null, 2).slice(0, 24000)}

أرجع الناتج بصيغة JSON حصراً بالشكل التالي بدون أي نصوص إضافية:
{
  "summary": "نص موجز عن صحة المستودع وحالته العامة",
  "urgentActions": ["إجراء عاجل 1", "إجراء عاجل 2"],
  "reorderRecommendations": [
    {"productName": "اسم المادة", "recommendedQty": 50, "rationale": "السبب"}
  ],
  "expiryWarnings": [
    {"productName": "اسم المادة", "lotNumber": "LOT...", "daysLeft": 45, "action": "الإجراء المقترح (مثل خصم ترويجي أو تحويل)"}
  ]
}`;

    let responseText = '';
    let lastError: any = null;

    for (const modelName of INVENTORY_ANALYSIS_MODELS) {
      try {
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout contacting Gemini model ${modelName}`)), 10000)
        );
        const generatePromise = ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
          },
        });
        const response: any = await Promise.race([generatePromise, timeoutPromise]);
        if (response?.text) {
          responseText = response.text;
          break;
        }
      } catch (err: any) {
        lastError = err;
        console.warn(`Model ${modelName} failed or timed out:`, err?.message || err);
      }
    }

    if (!responseText) {
      if (lastError) throw lastError;
      return res.status(502).json({
        success: false,
        code: 'EMPTY_GEMINI_RESPONSE',
        error: 'تعذر استلام تحليل المخزون من الخدمة حالياً.',
      });
    }

    const cleanJson = responseText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const parsedData = JSON.parse(cleanJson);

    return res.json({
      success: true,
      data: parsedData,
    });
  } catch (error: any) {
    console.error('Error in /api/gemini/inventory-analysis:', error);
    return res.status(200).json({
      success: false,
      fallback: true,
      error: 'تعذر إتمام التحليل الذكي حالياً؛ يرجى الاعتماد على قوائم النواقص والصلاحية القياسية.',
    });
  }
});

// Supplier Invoice Scanner Endpoint (Gemini Vision -> STRICT JSON)
app.post('/api/gemini/scan-invoice', scanInvoiceJsonParser, async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType, knownProducts } = req.body || {};
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({
        success: false,
        code: 'MISSING_IMAGE',
        error: 'يرجى التقاط صورة أو رفع ملف صورة الفاتورة أولاً.',
      });
    }

    const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
    const safeMimeType =
      typeof mimeType === 'string' && allowedMimes.has(mimeType.toLowerCase())
        ? mimeType.toLowerCase()
        : 'image/jpeg';

    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64) || cleanBase64.length > 14_000_000) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_IMAGE_FORMAT',
        error: 'صيغة الصورة أو حجمها غير مدعوم. استخدم صورة JPG أو PNG أو WebP بحجم مناسب.',
      });
    }

    const ai = getAI();
    if (!ai) {
      return res.status(503).json({
        success: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error:
          'تعذر تحليل الفاتورة تلقائياً لأن مفتاح خدمة Gemini غير مهيأ على الخادم. يمكنك متابعة الإدخال يدوياً.',
      });
    }

    if (!enforceGeminiDailyLimit(res)) return;

    const catalogList = Array.isArray(knownProducts)
      ? knownProducts
          .filter((item): item is string => typeof item === 'string')
          .slice(0, 60)
          .map((item) => sanitizePlainText(item, 80))
          .join(' | ')
      : '';

    const promptText = `أنت نظام قراءة فواتير مستلزمات طبية في العراق بدقة محاسبية عالية.
اقرأ صورة فاتورة المورد واستخرج الحقول المطلوبة بصيغة JSON مطابقة للمخطط المحدد فقط:
- supplierName: اسم المورد أو الشركة المجهزة
- invoiceDate: تاريخ الفاتورة بصيغة YYYY-MM-DD (إن وُجد)
- notes: أي ملاحظة مختصرة مهمة من الفاتورة
- lines: قائمة البنود، لكل بند:
  - productName: اسم المادة الطبية كما يظهر في الفاتورة أو أقرب اسم من القائمة: [${catalogList}]
  - lotNumber: رقم الوجبة/التشغيلة (Lot/Batch) إن وجد
  - expiryDate: تاريخ الانتهاء بصيغة YYYY-MM-DD إن وجد
  - quantity: الكمية عدداً صحيحاً
  - unitPrice: سعر شراء الوحدة بالدينار العراقي عدداً صحيحاً
  - discount: خصم السطر عدداً صحيحاً (0 إن لم يوجد)`;

    const response = await ai.models.generateContent({
      model: INVOICE_SCANNER_MODEL,
      contents: [
        {
          inlineData: {
            mimeType: safeMimeType,
            data: cleanBase64,
          },
        },
        {
          text: promptText,
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplierName: { type: Type.STRING },
            invoiceDate: { type: Type.STRING },
            notes: { type: Type.STRING },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  productName: { type: Type.STRING },
                  lotNumber: { type: Type.STRING },
                  expiryDate: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  unitPrice: { type: Type.NUMBER },
                  discount: { type: Type.NUMBER },
                },
                required: ['productName', 'quantity', 'unitPrice'],
              },
            },
          },
          required: ['lines'],
        },
      },
    });

    const text = response?.text?.trim();
    if (!text) {
      return res.status(502).json({
        success: false,
        code: 'EMPTY_GEMINI_RESPONSE',
        error: 'لم يُرجع نموذج القراءة الضوئية بيانات من هذه الصورة. تأكد من وضوح الصورة أو أدخل البنود يدوياً.',
      });
    }

    const cleanJson = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const parsed = JSON.parse(cleanJson);
    if (!parsed || !Array.isArray(parsed.lines)) {
      return res.status(502).json({
        success: false,
        code: 'INVALID_GEMINI_JSON',
        error: 'تعذر استخراج جدول بنود صالح من الصورة. تأكد من وضوح الفاتورة وحاول مجدداً.',
      });
    }

    return res.json({
      success: true,
      model: INVOICE_SCANNER_MODEL,
      data: parsed,
    });
  } catch (error: any) {
    console.error('Error in /api/gemini/scan-invoice:', error);
    return res.status(500).json({
      success: false,
      code: 'SCAN_FAILED',
      error: 'تعذر إتمام المسح الضوئي للفاتورة حالياً. تحقق من اتصال الإنترنت أو وضوح الصورة.',
    });
  }
});

// Merchant AI Assistant Function Calling Turn Endpoint
app.post('/api/gemini/assistant-turn', smallJsonParser, async (req: Request, res: Response) => {
  try {
    const { contents, tools, systemInstruction } = req.body || {};
    const contentsErr = validateAssistantContents(contents);
    if (contentsErr) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_CONTENTS',
        error: contentsErr,
      });
    }

    const toolsCheck = validateAndSanitizeAssistantTools(tools);
    if (!toolsCheck.ok) {
      return res.status(400).json({
        success: false,
        code: 'DISALLOWED_TOOL',
        error: toolsCheck.error,
      });
    }

    const ai = getAI();
    if (!ai) {
      return res.status(503).json({
        success: false,
        code: 'GEMINI_NOT_CONFIGURED',
        error:
          'تعذر تشغيل المساعد الذكي لأن مفتاح خدمة Gemini غير مهيأ على الخادم (GEMINI_API_KEY).',
      });
    }

    if (!enforceGeminiDailyLimit(res)) return;

    const safeSystem =
      typeof systemInstruction === 'string' ? sanitizePlainText(systemInstruction, 4000) : undefined;

    const response = await ai.models.generateContent({
      model: ASSISTANT_MODEL,
      contents,
      config: {
        ...(safeSystem ? { systemInstruction: safeSystem } : {}),
        ...(toolsCheck.sanitizedTools ? { tools: toolsCheck.sanitizedTools } : {}),
      },
    });

    const candidateContent = response?.candidates?.[0]?.content || null;
    return res.json({
      success: true,
      model: ASSISTANT_MODEL,
      text: response?.text || '',
      functionCalls: response?.functionCalls || [],
      candidateContent,
    });
  } catch (error: any) {
    console.error('Error in /api/gemini/assistant-turn:', error);
    return res.status(500).json({
      success: false,
      code: 'ASSISTANT_FAILED',
      error: 'تعذر الحصول على رد من خدمة المساعد الذكي حالياً. حاول مجدداً بعد قليل.',
    });
  }
});

// Explicit 404 JSON for unknown /api routes (before SPA fallback)
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    error: 'نقطة النهاية المطلوبة غير موجودة.',
  });
});

// Express JSON / payload-too-large error handler
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      error: 'حجم الطلب يتجاوز الحد المسموح به.',
    });
  }
  if (err && (err.type === 'entity.parse.failed' || err.status === 400)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_JSON',
      error: 'صيغة JSON المرسلة غير صالحة.',
    });
  }
  next(err);
});

// Setup Vite middleware in dev or static files in production
async function startServer() {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  if (!isProduction) {
    const viteReady = import('vite').then(({ createServer }) =>
      createServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR !== 'true',
        },
        appType: 'spa',
      })
    );

    viteReady.catch((err) => {
      console.error('Failed to initialize Vite dev middleware:', err);
    });

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      try {
        const vite = await viteReady;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    // Works whether running from dist/server.mjs or repo root server.ts
    const distDir = path.basename(__dirname) === 'dist' ? __dirname : path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `Server listening on http://0.0.0.0:${port} (mode: ${isProduction ? 'production' : 'development'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
