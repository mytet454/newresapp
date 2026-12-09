import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  sanitizePlainText,
  SlidingWindowRateLimiter,
} from './src/domain/security';

dotenv.config();

const INVOICE_SCANNER_MODEL = 'gemini-4-hydrogen';
const ASSISTANT_MODEL = 'gemini-4-hydrogen';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Baseline security headers (compatible with AI Studio preview iframe)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
  next();
});

const apiGeneralLimiter = new SlidingWindowRateLimiter(120, 60_000);
const aiEndpointLimiter = new SlidingWindowRateLimiter(25, 60_000);

function getClientKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const firstFwd = typeof fwd === 'string' ? fwd.split(',')[0].trim() : '';
  return firstFwd || req.ip || 'unknown_ip';
}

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

// Health check route
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  });
});

// Dedicated Inventory Analysis Endpoint
app.post('/api/gemini/inventory-analysis', async (req: Request, res: Response) => {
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

    // Prefer gemini-3.8-flash, fallback to gemini-3.1-flash-lite with fast timeout handling
    let responseText = '';
    const candidateModels = ['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-flash-latest'];
    let lastError: any = null;

    for (const modelName of candidateModels) {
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

    // Clean potential markdown fencing if present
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

// General server-side prompt endpoint
app.post('/api/gemini/generate', async (req: Request, res: Response) => {
  try {
    const { prompt, model = 'gemini-3.8-flash', systemInstruction } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 16000) {
      return res.status(400).json({ error: 'نص الطلب غير صالح أو يتجاوز الحد المسموح.' });
    }
    const ai = getAI();

    if (!ai) {
      return res.status(503).json({ error: 'خدمة Gemini غير مهيأة على الخادم.' });
    }

    const allowedModels = new Set(['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
    const safeModel = typeof model === 'string' && allowedModels.has(model) ? model : 'gemini-3.8-flash';
    const safeSystem =
      typeof systemInstruction === 'string' ? sanitizePlainText(systemInstruction, 4000) : undefined;

    const response = await ai.models.generateContent({
      model: safeModel,
      contents: sanitizePlainText(prompt, 16000),
      config: safeSystem ? { systemInstruction: safeSystem } : undefined,
    });

    return res.json({ text: response.text });
  } catch (error: any) {
    console.error('Error in /api/gemini/generate:', error);
    return res.status(500).json({ error: 'تعذر إتمام الطلب الذكي حالياً. حاول مجدداً بعد قليل.' });
  }
});

// Streaming generation endpoint (SSE)
app.post('/api/gemini/stream', async (req: Request, res: Response) => {
  try {
    const { prompt, model = 'gemini-3.8-flash', systemInstruction } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 16000) {
      return res.status(400).json({ error: 'نص الطلب غير صالح أو يتجاوز الحد المسموح.' });
    }
    const ai = getAI();

    if (!ai) {
      res.status(503).json({ error: 'خدمة Gemini غير مهيأة على الخادم.' });
      return;
    }

    const allowedModels = new Set(['gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
    const safeModel = typeof model === 'string' && allowedModels.has(model) ? model : 'gemini-3.8-flash';
    const safeSystem =
      typeof systemInstruction === 'string' ? sanitizePlainText(systemInstruction, 4000) : undefined;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const stream = await ai.models.generateContentStream({
      model: safeModel,
      contents: sanitizePlainText(prompt, 16000),
      config: safeSystem ? { systemInstruction: safeSystem } : undefined,
    });

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) {
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error: any) {
    console.error('Error in /api/gemini/stream:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'تعذر بث الرد الذكي حالياً. حاول مجدداً بعد قليل.' });
    } else {
      res.write(`data: ${JSON.stringify({ error: 'تعذر إكمال البث المباشر.' })}\n\n`);
      res.end();
    }
  }
});

// Step 12: Supplier Invoice Scanner Endpoint (Gemini Vision -> STRICT JSON)
app.post('/api/gemini/scan-invoice', async (req: Request, res: Response) => {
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

// Step 13: Merchant AI Assistant Function Calling Turn Endpoint
app.post('/api/gemini/assistant-turn', async (req: Request, res: Response) => {
  try {
    const { contents, tools, systemInstruction } = req.body || {};
    if (!Array.isArray(contents) || contents.length === 0 || contents.length > 30) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_CONTENTS',
        error: 'يرجى إرسال نص السؤال للمساعد الذكي بصيغة صالحة.',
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

    const safeSystem =
      typeof systemInstruction === 'string' ? sanitizePlainText(systemInstruction, 4000) : undefined;

    const response = await ai.models.generateContent({
      model: ASSISTANT_MODEL,
      contents,
      config: {
        ...(safeSystem ? { systemInstruction: safeSystem } : {}),
        ...(Array.isArray(tools) && tools.length > 0 ? { tools } : {}),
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

// Setup Vite middleware in dev or static files in production
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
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
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port} (mode: ${isProduction ? 'production' : 'development'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
