import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {
  buildSafeHtmlFilename,
  executePrintJob,
  PrintDocumentLike,
  PrintWindowLike,
} from './printEngine';
import { buildStandalonePrintHtml } from './standaloneHtml';
import { InvoicePrint } from './documents/InvoicePrint';

function createMockEnv(options?: {
  fireBeforePrint?: boolean;
  fireAfterPrint?: boolean;
  imageDecode?: () => Promise<void>;
}) {
  const listeners: Record<'beforeprint' | 'afterprint', Array<() => void>> = {
    beforeprint: [],
    afterprint: [],
  };
  const timers: Array<{ id: number; cb: () => void; ms: number; cleared: boolean }> = [];
  let nextTimerId = 1;
  let printCallCount = 0;
  let rendered = false;
  let clearedCount = 0;
  let blockedCount = 0;
  let decodeCount = 0;
  let rafCount = 0;
  let fontsResolved = false;

  const doc: PrintDocumentLike = {
    title: 'سوق المستلزمات الطبية - العراق',
    fonts: {
      ready: Promise.resolve().then(() => {
        fontsResolved = true;
      }),
    },
    getElementById: (id) => {
      if (id !== 'print-root') return null;
      return {
        querySelectorAll: (sel) => {
          if (sel !== 'img' || !options?.imageDecode) return [];
          return [
            {
              complete: true,
              decode: async () => {
                decodeCount++;
                await options.imageDecode!();
              },
            },
          ];
        },
      };
    },
  };

  const win: PrintWindowLike = {
    print: () => {
      printCallCount++;
      if (options?.fireBeforePrint) {
        listeners.beforeprint.forEach((fn) => fn());
      }
      if (options?.fireAfterPrint) {
        listeners.afterprint.forEach((fn) => fn());
      }
    },
    addEventListener: (type, listener) => {
      listeners[type].push(listener);
    },
    removeEventListener: (type, listener) => {
      listeners[type] = listeners[type].filter((fn) => fn !== listener);
    },
    setTimeout: (cb, ms) => {
      const id = nextTimerId++;
      timers.push({ id, cb, ms, cleared: false });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      const entry = timers.find((t) => t.id === (id as unknown as number));
      if (entry) entry.cleared = true;
    },
  };

  const raf = (cb: () => void) => {
    rafCount++;
    cb();
    return rafCount;
  };

  const runTimersByMs = (targetMs: number) => {
    timers
      .filter((t) => !t.cleared && t.ms === targetMs)
      .forEach((t) => t.cb());
  };

  return {
    doc,
    win,
    raf,
    runTimersByMs,
    get state() {
      return {
        printCallCount,
        rendered,
        clearedCount,
        blockedCount,
        decodeCount,
        rafCount,
        fontsResolved,
        listenersLeft: listeners.beforeprint.length + listeners.afterprint.length,
      };
    },
    callbacks: {
      renderNode: () => {
        rendered = true;
      },
      clearNode: () => {
        clearedCount++;
      },
      onBlocked: () => {
        blockedCount++;
      },
    },
  };
}

test('executePrintJob renders, waits RAF/fonts/images, swaps title, prints once, clears on afterprint, restores title', async () => {
  const env = createMockEnv({
    fireBeforePrint: true,
    fireAfterPrint: true,
    imageDecode: async () => {},
  });

  const result = await executePrintJob({
    title: 'فاتورة بيع - INV-SAL-2026-00001',
    doc: env.doc,
    win: env.win,
    raf: env.raf,
    ...env.callbacks,
  });

  assert.equal(env.state.rendered, true);
  assert.equal(env.state.rafCount, 2);
  assert.equal(env.state.fontsResolved, true);
  assert.equal(env.state.decodeCount, 1);
  assert.equal(env.state.printCallCount, 1);
  assert.equal(result.appliedTitle, 'فاتورة بيع - INV-SAL-2026-00001');
  assert.equal(env.state.clearedCount, 1);
  assert.equal(env.state.blockedCount, 0);
  assert.equal(env.state.listenersLeft, 0);
  assert.equal(env.doc.title, 'سوق المستلزمات الطبية - العراق');
});

test('executePrintJob triggers onBlocked fallback when neither beforeprint nor afterprint fires within 800ms', async () => {
  const env = createMockEnv({
    fireBeforePrint: false,
    fireAfterPrint: false,
  });

  await executePrintJob({
    title: 'عرض سعر - QT-001',
    doc: env.doc,
    win: env.win,
    raf: env.raf,
    ...env.callbacks,
  });

  assert.equal(env.state.printCallCount, 1);
  assert.equal(env.doc.title, 'عرض سعر - QT-001');
  assert.equal(env.state.blockedCount, 0);

  env.runTimersByMs(800);

  assert.equal(env.state.blockedCount, 1);
  assert.equal(env.state.clearedCount, 1);
  assert.equal(env.state.listenersLeft, 0);
  assert.equal(env.doc.title, 'سوق المستلزمات الطبية - العراق');
});

test('executePrintJob clears #print-root and restores title after 1s fallback when afterprint does not fire', async () => {
  const env = createMockEnv({
    fireBeforePrint: true,
    fireAfterPrint: false,
  });

  await executePrintJob({
    title: 'كشف حساب - مستشفى بغداد',
    doc: env.doc,
    win: env.win,
    raf: env.raf,
    ...env.callbacks,
  });

  assert.equal(env.state.clearedCount, 0);
  env.runTimersByMs(1000);
  assert.equal(env.state.clearedCount, 1);
  assert.equal(env.state.blockedCount, 0);
  assert.equal(env.doc.title, 'سوق المستلزمات الطبية - العراق');
});

test('buildStandalonePrintHtml renders RTL static HTML with InvoicePrint, QR SVG, and IBM Plex/Tajawal (no Cairo)', () => {
  const node = React.createElement(InvoicePrint, {
    office: { name: 'مكتب الرافدين الطبي', city: 'بغداد', phone: '07701234567' },
    kind: 'sale',
    number: 'INV-SAL-2026-00060',
    date: '2026-12-26',
    status: 'approved',
    partyName: 'مستشفى الكرخ التعليمي',
    paymentMethod: 'credit',
    lines: Array.from({ length: 60 }, (_, idx) => ({
      productName: `مادة طبية رقم ${idx + 1}`,
      quantity: 2,
      unitPrice: 5000,
      total: 10000,
    })),
    discount: 0,
    total: 600000,
    createdByName: 'د. علي الجبوري',
    qrToken: 'qr_test_token_60',
    qrOrigin: 'https://example.test',
  });

  const html = buildStandalonePrintHtml(node, 'فاتورة بيع - INV-SAL-2026-00060');
  assert.match(html, /dir="rtl"/);
  assert.match(html, /IBM Plex Sans Arabic/);
  assert.match(html, /Tajawal/);
  assert.doesNotMatch(html, /Cairo/i);
  assert.match(html, /INV-SAL-2026-00060/);
  assert.match(html, /مادة طبية رقم 60/);
  assert.match(html, /<svg/);
  assert.match(html, /window\.print\(\)/);
  assert.match(html, /print-keep-with-totals/);
  assert.equal(buildSafeHtmlFilename('فاتورة بيع: 1/2'), 'فاتورة_بيع-_1-2.html');
});
