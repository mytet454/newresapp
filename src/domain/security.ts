/**
 * src/domain/security.ts
 * Pure security primitives for Step 14 Hardening:
 * - Password policy validation & strength scoring
 * - Web Crypto PBKDF2 password hashing (>= 100,000 iterations) with legacy fallback verify
 * - XSS / markup / unsafe URL / magic-bytes file validation (PNG, JPG, PDF <= 5MB)
 * - Strict integer quantity, money IQD, date range & Iraqi phone normalization
 * - CSV formula injection neutralization
 * - Sliding-window rate limiter
 * - Safe Arabic error sanitization
 * - Dual session expiry check (idle + absolute)
 */
import { AppError, hashPassword as legacyHashPassword } from './types';

export const SESSION_INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes default
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000; // 12 hours
export const PBKDF2_ITERATIONS = 100_000;
export const MAX_QUANTITY = 1_000_000;
export const MAX_MONEY_IQD = 10_000_000_000;
export const MAX_LICENSE_BYTES = 5 * 1024 * 1024;
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

const UNSAFE_MARKUP_REGEX =
  /<\s*script\b|<\s*iframe\b|<\s*object\b|<\s*embed\b|<\s*svg\b|on[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|data\s*:\s*image\/svg\+xml/i;

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Strip control characters and clamp length safely.
 */
export function sanitizePlainText(input: unknown, maxLength = 2000): string {
  if (typeof input !== 'string') return '';
  return input.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, maxLength);
}

/**
 * Detect script tags, inline event handlers, or dangerous URI schemes.
 */
export function containsUnsafeMarkup(input: string): boolean {
  if (!input) return false;
  return UNSAFE_MARKUP_REGEX.test(input);
}

/**
 * Validate plain-text user input: rejects unsafe HTML/script payloads and clamps length.
 */
export function assertSafeText(
  input: unknown,
  fieldLabelArabic: string,
  options: { required?: boolean; maxLength?: number } = {}
): string {
  const maxLength = options.maxLength ?? 1000;
  const cleaned = sanitizePlainText(input, maxLength);
  if (options.required && !cleaned) {
    throw new AppError('VALIDATION_ERROR', `${fieldLabelArabic} مطلوب ولا يمكن تركه فارغاً.`);
  }
  if (containsUnsafeMarkup(cleaned)) {
    throw new AppError(
      'UNSAFE_INPUT',
      `تم رفض محتوى "${fieldLabelArabic}" لاحتوائه على وسوم برمجية أو أوامر غير مسموحة.`
    );
  }
  return cleaned;
}

/**
 * Validate positive/bounded integer quantity. Rejects NaN, Infinity, floats, negative, zero, overflow.
 */
export function assertValidIntQuantity(
  val: unknown,
  labelArabic: string,
  options: { min?: number; max?: number } = {}
): number {
  const min = options.min ?? 1;
  const max = options.max ?? MAX_QUANTITY;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new AppError('VALIDATION_ERROR', `قيمة "${labelArabic}" غير صالحة. أدخل رقماً صحيحاً.`);
  }
  if (!Number.isInteger(val)) {
    throw new AppError('VALIDATION_ERROR', `قيمة "${labelArabic}" يجب أن تكون عدداً صحيحاً بدون كسور عشريّة.`);
  }
  if (val < min) {
    throw new AppError(
      'VALIDATION_ERROR',
      min === 1 ? `قيمة "${labelArabic}" يجب أن تكون 1 أو أكثر.` : `قيمة "${labelArabic}" أقل من الحد المسموح (${min}).`
    );
  }
  if (val > max) {
    throw new AppError(
      'VALIDATION_ERROR',
      `قيمة "${labelArabic}" تتجاوز الحد الأقصى المسموح (${max.toLocaleString('en-US')}).`
    );
  }
  return val;
}

/**
 * Validate integer IQD money amount. Rejects NaN, Infinity, floats, negative (and optionally zero), and overflow.
 */
export function assertValidMoneyInt(
  val: unknown,
  labelArabic: string,
  options: { allowZero?: boolean; max?: number } = {}
): number {
  const allowZero = options.allowZero ?? false;
  const max = options.max ?? MAX_MONEY_IQD;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new AppError('VALIDATION_ERROR', `قيمة "${labelArabic}" غير صالحة. أدخل مبلغاً صحيحاً بالدينار العراقي.`);
  }
  if (!Number.isInteger(val)) {
    throw new AppError('VALIDATION_ERROR', `مبلغ "${labelArabic}" بالدينار العراقي يجب أن يكون عدداً صحيحاً دون كسور.`);
  }
  if (val < 0 || (!allowZero && val === 0)) {
    throw new AppError(
      'VALIDATION_ERROR',
      allowZero
        ? `مبلغ "${labelArabic}" لا يمكن أن يكون سالباً.`
        : `مبلغ "${labelArabic}" يجب أن يكون أكبر من صفر.`
    );
  }
  if (val > max) {
    throw new AppError(
      'VALIDATION_ERROR',
      `مبلغ "${labelArabic}" يتجاوز الحد الأقصى المسموح (${max.toLocaleString('en-US')} د.ع).`
    );
  }
  return val;
}

/**
 * Normalize Arabic-Indic/Persian digits to ASCII and normalize Iraqi mobile format (07XXXXXXXXX).
 */
export function normalizeIraqiPhone(
  input: unknown,
  options: { required?: boolean } = {}
): string {
  const required = options.required ?? true;
  if (typeof input !== 'string') {
    if (required) {
      throw new AppError('VALIDATION_ERROR', 'رقم الهاتف العراقي مطلوب (مثال: 07701234567).');
    }
    return '';
  }

  // Convert Arabic-Indic (٠-٩) and Persian (۰-۹) digits to Latin ASCII digits
  let ascii = input
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06F0))
    .replace(/[\s\-().+]/g, '');

  if (!ascii) {
    if (required) {
      throw new AppError('VALIDATION_ERROR', 'رقم الهاتف العراقي مطلوب (مثال: 07701234567).');
    }
    return '';
  }

  if (ascii.startsWith('00964')) {
    ascii = '0' + ascii.slice(5);
  } else if (ascii.startsWith('964')) {
    ascii = '0' + ascii.slice(3);
  } else if (ascii.length === 10 && ascii.startsWith('7')) {
    ascii = '0' + ascii;
  }

  if (!/^07[3-9]\d{8}$/.test(ascii)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'صيغة رقم الهاتف العراقي غير صحيحة. يجب أن يبدأ بـ 077 أو 078 أو 079 (أو 073-076) ويتكون من 11 رقماً.'
    );
  }
  return ascii;
}

/**
 * Escape HTML special characters when rendering dynamic strings into non-React templates.
 */
export function escapeHtml(input: unknown): string {
  const s = String(input ?? '');
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitize uploaded filenames against traversal, control chars, and double dangerous extensions.
 */
export function sanitizeFileName(rawName: unknown): string {
  if (typeof rawName !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'اسم الملف غير صالح.');
  }
  const base = rawName
    .replace(CONTROL_CHARS_REGEX, '')
    .split(/[/\\]/)
    .pop()
    ?.trim() || '';

  if (!base || base.length > 180 || containsUnsafeMarkup(base)) {
    throw new AppError('UNSAFE_INPUT', 'اسم الملف غير صالح أو يحتوي على رموز خطيرة.');
  }
  // Block executable or script double extensions e.g. doc.html.png or shell.exe
  if (/\.(html?|xhtml|svg|js|mjs|cjs|ts|php|asp|aspx|jsp|exe|bat|cmd|sh|ps1|vbs)(\.|$)/i.test(base)) {
    throw new AppError('INVALID_FILE_TYPE', 'امتداد الملف مرفوض لأسباب أمنية. مسموح فقط بـ PDF أو JPG أو PNG.');
  }
  return base.replace(/[^\w.\-\u0600-\u06FF ]+/g, '_');
}

function decodeBase64PrefixBytes(b64Clean: string, maxBytesToDecode = 32): Uint8Array {
  // Base64 aligns every 4 chars to 3 bytes
  const charsNeeded = Math.min(b64Clean.length, Math.ceil(maxBytesToDecode / 3) * 4);
  const slice = b64Clean.slice(0, charsNeeded);
  if (typeof Buffer !== 'undefined') {
    return Uint8Array.from(Buffer.from(slice, 'base64'));
  }
  const binary = atob(slice);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export type AllowedLicenseMime = 'application/pdf' | 'image/png' | 'image/jpeg';

/**
 * Inspect actual decoded binary magic bytes of a data URL (PNG, JPEG, or PDF).
 * Rejects spoofed MIME headers such as HTML/SVG renamed to .png or .pdf.
 */
export function inspectDataUrlMagicBytes(
  dataUrl: unknown,
  maxBytes = MAX_LICENSE_BYTES
): { valid: boolean; mime?: AllowedLicenseMime; byteLength?: number; reason?: string } {
  if (typeof dataUrl !== 'string') {
    return { valid: false, reason: 'تنسيق الملف غير نصي.' };
  }
  const trimmed = dataUrl.trim();
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg)|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return {
      valid: false,
      reason: 'يُسمح فقط بملفات PDF أو صور PNG / JPG بترميز Base64 سليم.',
    };
  }

  const rawMime = match[1].toLowerCase();
  const normalizedMime: AllowedLicenseMime =
    rawMime === 'image/jpg' ? 'image/jpeg' : (rawMime as AllowedLicenseMime);
  const b64Clean = match[2].replace(/\s+/g, '');
  if (!b64Clean || b64Clean.length % 4 !== 0 && !b64Clean.endsWith('=')) {
    // Allow unpadded or standard base64 if decodable, just estimate length safely
  }
  const padding = b64Clean.endsWith('==') ? 2 : b64Clean.endsWith('=') ? 1 : 0;
  const approxBytes = Math.floor((b64Clean.length * 3) / 4) - padding;
  if (approxBytes <= 0 || approxBytes > maxBytes) {
    return {
      valid: false,
      reason: `حجم الملف يجب ألا يتجاوز ${Math.round(maxBytes / (1024 * 1024))} ميغابايت.`,
    };
  }

  let header: Uint8Array;
  try {
    header = decodeBase64PrefixBytes(b64Clean, 16);
  } catch {
    return { valid: false, reason: 'تعذر قراءة محتوى الملف المشفر (Base64 تالف).' };
  }

  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a;

  // JPEG magic bytes: FF D8 FF
  const isJpeg = header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;

  // PDF magic bytes: 25 50 44 46 2D ("%PDF-")
  const isPdf =
    header.length >= 5 &&
    header[0] === 0x25 &&
    header[1] === 0x50 &&
    header[2] === 0x44 &&
    header[3] === 0x46 &&
    header[4] === 0x2d;

  if (normalizedMime === 'image/png' && !isPng) {
    return { valid: false, reason: 'المحتوى الفعلي للملف لا يطابق صيغة PNG الحقيقية (فحص البصمة الثنائية).' };
  }
  if (normalizedMime === 'image/jpeg' && !isJpeg) {
    return { valid: false, reason: 'المحتوى الفعلي للملف لا يطابق صيغة JPG/JPEG الحقيقية (فحص البصمة الثنائية).' };
  }
  if (normalizedMime === 'application/pdf' && !isPdf) {
    return { valid: false, reason: 'المحتوى الفعلي للملف لا يطابق مستند PDF حقيقياً (%PDF-).' };
  }

  return { valid: true, mime: normalizedMime, byteLength: approxBytes };
}

/**
 * Validate uploaded merchant license filename + optional data URL against strict magic-byte rules.
 */
export function validateLicenseFilePayload(
  fileName: unknown,
  fileDataUrl?: unknown
): { sanitizedFileName: string; mime?: AllowedLicenseMime } {
  const sanitizedFileName = sanitizeFileName(fileName);
  const extMatch = sanitizedFileName.toLowerCase().match(/\.(pdf|png|jpe?g)$/);
  if (!extMatch) {
    throw new AppError(
      'INVALID_FILE_TYPE',
      'صيغة ملف الترخيص غير مدعومة. مسموح فقط بملفات PDF أو PNG أو JPG.'
    );
  }

  if (fileDataUrl !== undefined && fileDataUrl !== null && String(fileDataUrl).trim() !== '') {
    const inspected = inspectDataUrlMagicBytes(fileDataUrl, MAX_LICENSE_BYTES);
    if (!inspected.valid) {
      throw new AppError(
        'INVALID_FILE_TYPE',
        inspected.reason || 'ملف الترخيص غير صالح أو يتجاوز 5 ميغابايت.'
      );
    }
    const ext = extMatch[1];
    if (
      (inspected.mime === 'application/pdf' && ext !== 'pdf') ||
      (inspected.mime === 'image/png' && ext !== 'png') ||
      (inspected.mime === 'image/jpeg' && ext !== 'jpg' && ext !== 'jpeg')
    ) {
      throw new AppError(
        'INVALID_FILE_TYPE',
        'امتداد ملف الترخيص لا يطابق محتوى الملف الفعلي.'
      );
    }
    return { sanitizedFileName, mime: inspected.mime };
  }

  return { sanitizedFileName };
}

/**
 * Allow ONLY safe raster image Data URLs (png, jpeg, jpg) with genuine magic bytes within size bounds.
 * Explicitly blocks SVG, HTML, spoofed bytes, and PDFs (for <img> rendering).
 */
export function isSafeImageDataUrl(url: unknown, maxBytes = MAX_LICENSE_BYTES): boolean {
  const res = inspectDataUrlMagicBytes(url, maxBytes);
  return res.valid && (res.mime === 'image/png' || res.mime === 'image/jpeg');
}

/**
 * Check if a license Data URL is a genuine PDF document (for safe download/open badge).
 */
export function isSafePdfDataUrl(url: unknown, maxBytes = MAX_LICENSE_BYTES): boolean {
  const res = inspectDataUrlMagicBytes(url, maxBytes);
  return res.valid && res.mime === 'application/pdf';
}

/**
 * Allow ONLY safe HTTP(S) or root-relative URLs. Blocks javascript:, data:, vbscript:.
 */
export function isSafeNavigationUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Neutralize spreadsheet CSV formula injection (cells starting with =, +, -, @, \t, \r).
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).replace(CONTROL_CHARS_REGEX, '');
  if (!str) return '';
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return Uint8Array.from(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function isPbkdf2Hash(storedHash: string): boolean {
  return typeof storedHash === 'string' && storedHash.startsWith('pbkdf2$');
}

/**
 * Derive PBKDF2-HMAC-SHA256 salted password hash via Web Crypto API (>= 100,000 iterations).
 */
export async function hashPasswordPbkdf2(
  passwordPlain: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new AppError('CRYPTO_UNAVAILABLE', 'واجهة التشفير غير متوفرة في هذه البيئة.');
  }
  const salt = new Uint8Array(16);
  cryptoObj.getRandomValues(salt);

  const enc = new TextEncoder();
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    enc.encode(passwordPlain),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await cryptoObj.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: Math.max(PBKDF2_ITERATIONS, iterations),
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  const hashBytes = new Uint8Array(derivedBits);
  return `pbkdf2$${Math.max(PBKDF2_ITERATIONS, iterations)}$${bytesToBase64(salt)}$${bytesToBase64(hashBytes)}`;
}

/**
 * Verify plaintext password against stored PBKDF2 hash.
 * Legacy 32-bit h_ hashes are rejected unless allowLegacyHash is explicitly enabled (demoMode only).
 */
export async function verifyPasswordHashAsync(
  passwordPlain: string,
  storedHash: string,
  options?: { allowLegacyHash?: boolean }
): Promise<boolean> {
  if (!passwordPlain || !storedHash) return false;
  if (isPbkdf2Hash(storedHash)) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = parseInt(parts[1], 10);
    if (!Number.isFinite(iterations) || iterations < PBKDF2_ITERATIONS) return false;
    const salt = base64ToBytes(parts[2]);
    const expected = base64ToBytes(parts[3]);
    const cryptoObj = globalThis.crypto;
    if (!cryptoObj?.subtle) return false;

    const enc = new TextEncoder();
    const keyMaterial = await cryptoObj.subtle.importKey(
      'raw',
      enc.encode(passwordPlain),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await cryptoObj.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt as BufferSource,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expected.length * 8
    );
    return constantTimeEqualBytes(new Uint8Array(derivedBits), expected);
  }

  // Legacy 32-bit h_ hashes are accepted ONLY in demoMode
  if (!options?.allowLegacyHash) {
    return false;
  }
  return legacyHashPassword(passwordPlain) === storedHash;
}

/**
 * Password policy for newly created/updated staff passwords:
 * - Minimum 8 characters, maximum 128
 * - Must include at least one letter (Arabic or Latin) and one digit
 * - Blocks trivial sequences and similarity to user phone/email/name
 */
export function validatePasswordPolicy(
  password: string,
  context?: { phone?: string; email?: string; name?: string }
): { valid: boolean; message?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return {
      valid: false,
      message:
        'كلمة المرور ضعيفة: يجب أن تتكون من 8 خانات على الأقل وتحتوي على حروف وأرقام (مثال: Baghdad@2026).',
    };
  }
  if (password.length > 128) {
    return {
      valid: false,
      message: 'كلمة المرور طويلة جداً: الحد الأقصى المسموح به هو 128 حرفاً.',
    };
  }
  const hasLetter = /[A-Za-z\u0600-\u06FF]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  if (!hasLetter || !hasDigit) {
    return {
      valid: false,
      message:
        'كلمة المرور يجب أن تجمع بين الحروف والأرقام معاً لرفع مستوى الأمان وحماية بيانات المكتب.',
    };
  }
  const lower = password.toLowerCase().trim();
  const commonWeak = new Set([
    '12345678',
    'password1',
    'password123',
    'qwerty123',
    'admin123',
    'abcd1234',
    '123456789',
  ]);
  if (commonWeak.has(lower)) {
    return {
      valid: false,
      message: 'كلمة المرور المختارة شائعة ويسهل تخمينها. اختر كلمة مرور أقوى.',
    };
  }
  if (context?.phone) {
    const digitsOnly = context.phone.replace(/\D/g, '');
    if (digitsOnly.length >= 6 && lower.includes(digitsOnly.slice(-8))) {
      return {
        valid: false,
        message: 'لا يُسمح أن تتضمن كلمة المرور رقم هاتفك.',
      };
    }
  }
  if (context?.email) {
    const emailClean = context.email.trim().toLowerCase();
    const localPart = emailClean.split('@')[0] || '';
    if (localPart.length >= 3 && lower.includes(localPart)) {
      return {
        valid: false,
        message: 'لا يُسمح أن تتضمن كلمة المرور بريدك الإلكتروني.',
      };
    }
  }
  if (context?.name) {
    const nameTokens = context.name
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (nameTokens.some((tok) => lower.includes(tok))) {
      return {
        valid: false,
        message: 'لا يُسمح أن تحتوي كلمة المرور على اسم المستخدم.',
      };
    }
  }
  return { valid: true };
}

/**
 * Arabic UI helper for real-time password strength indicator.
 */
export function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  variant: 'danger' | 'warning' | 'success' | 'teal';
} {
  if (!password) {
    return { score: 0, label: 'أدخل كلمة المرور', variant: 'danger' };
  }
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[A-Za-z\u0600-\u06FF]/.test(password) && /[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9\u0600-\u06FF]/.test(password)) score++;

  if (score <= 1) return { score: 1, label: 'ضعيفة', variant: 'danger' };
  if (score === 2) return { score: 2, label: 'متوسطة', variant: 'warning' };
  if (score === 3) return { score: 3, label: 'جيدة', variant: 'success' };
  return { score: 4, label: 'قوية جداً', variant: 'teal' };
}

/**
 * Validate YYYY-MM-DD date string.
 */
export function isValidDateYmd(dateStr: unknown): boolean {
  if (typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const dt = new Date(`${trimmed}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === trimmed;
}

/**
 * Validate YYYY-MM-DD (or ISO timestamp prefix) within [minYear, maxYear] (default 2020..2100).
 */
export function assertValidDateYmdInRange(
  input: unknown,
  labelArabic: string,
  options: { required?: boolean; minYear?: number; maxYear?: number } = {}
): string {
  const required = options.required ?? true;
  const minYear = options.minYear ?? 2020;
  const maxYear = options.maxYear ?? 2100;

  if (typeof input !== 'string' || !input.trim()) {
    if (required) {
      throw new AppError('VALIDATION_ERROR', `حقل "${labelArabic}" مطلوب.`);
    }
    return '';
  }

  const trimmed = input.trim();
  const ymd = trimmed.slice(0, 10);
  if (!isValidDateYmd(ymd)) {
    throw new AppError('VALIDATION_ERROR', `تاريخ "${labelArabic}" غير صالح. استخدم صيغة YYYY-MM-DD صحيحة.`);
  }
  const year = parseInt(ymd.slice(0, 4), 10);
  if (year < minYear || year > maxYear) {
    throw new AppError(
      'VALIDATION_ERROR',
      `سنة "${labelArabic}" يجب أن تكون بين ${minYear} و ${maxYear}.`
    );
  }
  return trimmed;
}

/**
 * Check dual session timeout: inactivity OR absolute session age.
 */
export function isSessionExpired(
  params: {
    lastActivityAtMs: number;
    sessionStartedAtMs: number;
    nowMs?: number;
    inactivityTimeoutMs?: number;
    absoluteTimeoutMs?: number;
  }
): { expired: boolean; reason?: 'inactivity' | 'absolute' } {
  const now = params.nowMs ?? Date.now();
  const idleLimit = params.inactivityTimeoutMs ?? SESSION_INACTIVITY_MS;
  const absLimit = params.absoluteTimeoutMs ?? SESSION_ABSOLUTE_MS;

  if (now - params.lastActivityAtMs > idleLimit) {
    return { expired: true, reason: 'inactivity' };
  }
  if (now - params.sessionStartedAtMs > absLimit) {
    return { expired: true, reason: 'absolute' };
  }
  return { expired: false };
}

/**
 * In-memory sliding-window rate limiter.
 */
export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(
    key: string,
    nowMs = Date.now()
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = this.buckets.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    active.push(nowMs);
    this.buckets.set(key, active);

    if (this.buckets.size > 5000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterSeconds: 0,
    };
  }

  reset(key?: string): void {
    if (key) {
      this.buckets.delete(key);
    } else {
      this.buckets.clear();
    }
  }

  capture(): Array<[string, number[]]> {
    return Array.from(this.buckets.entries()).map(([k, list]) => [k, [...list]]);
  }

  restore(snapshot: Array<[string, number[]]>): void {
    this.buckets = new Map(snapshot.map(([k, list]) => [k, [...list]]));
  }
}

/**
 * Convert any thrown error into a safe Arabic message without leaking stack traces,
 * file paths, SQL syntax, environment variable names, or API secrets.
 */
export function toSafeArabicErrorMessage(
  err: unknown,
  fallback = 'حدث خطأ غير متوقع أثناء تنفيذ العملية. يرجى المحاولة مرة أخرى.'
): string {
  if (err instanceof AppError) {
    return err.message;
  }
  if (err && typeof err === 'object' && (err as any).name === 'AppError' && typeof (err as any).message === 'string') {
    return (err as any).message;
  }

  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const looksInternal =
    !raw ||
    /TypeError|ReferenceError|SyntaxError|RangeError|SQLITE|POSTGRES|ECONNREFUSED|ENOENT|at\s+\S+\s*\(|\/src\/|\/app\/|node_modules|GEMINI_API_KEY|Bearer\s+[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]{10,}/i.test(
      raw
    );

  if (looksInternal) {
    return fallback;
  }

  return raw.replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED]').slice(0, 300);
}

