/**
 * src/domain/security.test.ts
 * Node unit tests verifying Step 14 security primitives.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeText,
  containsUnsafeMarkup,
  escapeHtml,
  isSafeImageDataUrl,
  isSafeNavigationUrl,
  isSessionExpired,
  sanitizeCsvCell,
  SlidingWindowRateLimiter,
  toSafeArabicErrorMessage,
  validatePasswordPolicy,
} from './security';
import { AppError } from './types';

test('validatePasswordPolicy rejects weak passwords and accepts compliant ones', () => {
  assert.equal(validatePasswordPolicy('123456').valid, false);
  assert.equal(validatePasswordPolicy('abcdefgh').valid, false);
  assert.equal(validatePasswordPolicy('12345678').valid, false);
  assert.equal(validatePasswordPolicy('Baghdad@2026').valid, true);
  assert.equal(validatePasswordPolicy('بغداد2026').valid, true);
});

test('XSS / markup detection and HTML escaping block script injections', () => {
  assert.equal(containsUnsafeMarkup('<script>alert(1)</script>'), true);
  assert.equal(containsUnsafeMarkup('<img src=x onerror=alert(1)>'), true);
  assert.equal(containsUnsafeMarkup('javascript:alert(1)'), true);
  assert.equal(containsUnsafeMarkup('قفازات فحص طبية لاتكس (علبة 100)'), false);

  assert.throws(() => assertSafeText('<script>alert(1)</script>', 'اسم المادة'), {
    name: 'AppError',
  });
  assert.equal(
    escapeHtml('<b onclick="x()">"test"</b>'),
    '&lt;b onclick=&quot;x()&quot;&gt;&quot;test&quot;&lt;/b&gt;'
  );
});

test('image data URL and navigation URL validation enforce strict allowlists', () => {
  assert.equal(isSafeImageDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='), true);
  assert.equal(isSafeImageDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'), false);
  assert.equal(isSafeImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeNavigationUrl('/verify/qr_123'), true);
  assert.equal(isSafeNavigationUrl('https://example.iq/doc'), true);
  assert.equal(isSafeNavigationUrl('javascript:alert(1)'), false);
});

test('sanitizeCsvCell neutralizes CSV spreadsheet formulas', () => {
  assert.equal(sanitizeCsvCell('=CMD("calc")'), "'=CMD(\"calc\")");
  assert.equal(sanitizeCsvCell('+1+2'), "'+1+2");
  assert.equal(sanitizeCsvCell('-100'), "'-100");
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('مستشفى الأمل'), 'مستشفى الأمل');
});

test('SlidingWindowRateLimiter enforces burst window and recovers after window passes', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  const t0 = 1_000_000;
  assert.equal(limiter.check('ip:1', t0).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 100).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 200).allowed, true);
  const blocked = limiter.check('ip:1', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 9);

  // After window expires
  assert.equal(limiter.check('ip:1', t0 + 10_500).allowed, true);
});

test('isSessionExpired enforces both inactivity and absolute timeouts', () => {
  const base = 1_700_000_000_000;
  assert.equal(
    isSessionExpired({ lastActivityAtMs: base, sessionStartedAtMs: base, nowMs: base + 5 * 60_000 }).expired,
    false
  );
  assert.deepEqual(
    isSessionExpired({ lastActivityAtMs: base, sessionStartedAtMs: base, nowMs: base + 31 * 60_000 }),
    { expired: true, reason: 'inactivity' }
  );
  assert.deepEqual(
    isSessionExpired({
      lastActivityAtMs: base + 12 * 60 * 60_000,
      sessionStartedAtMs: base,
      nowMs: base + 12 * 60 * 60_000 + 1000,
    }),
    { expired: true, reason: 'absolute' }
  );
});

test('toSafeArabicErrorMessage strips internal stacks and secrets while preserving AppError', () => {
  const appErr = new AppError('PERMISSION_DENIED', 'غير مصرح بهذا الإجراء');
  assert.equal(toSafeArabicErrorMessage(appErr), 'غير مصرح بهذا الإجراء');

  const crash = new TypeError("Cannot read properties of undefined at /app/src/services/index.ts:123");
  const safe = toSafeArabicErrorMessage(crash);
  assert.ok(!safe.includes('/app/src'));
  assert.ok(!safe.includes('TypeError'));

  const keyLeak = new Error('Request failed with AIzaSyDummySecret1234567890');
  const safeLeak = toSafeArabicErrorMessage(keyLeak);
  assert.ok(!safeLeak.includes('AIzaSyDummySecret'));
});
