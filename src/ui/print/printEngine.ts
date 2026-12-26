/**
 * src/ui/print/printEngine.ts
 * Decoupled, unit-testable print orchestrator:
 * 1. Renders document node into #print-root (via renderNode callback)
 * 2. Waits 2 requestAnimationFrame ticks, document.fonts.ready, and all <img> decoded
 * 3. Temporarily sets document.title for meaningful PDF filename
 * 4. Calls window.print()
 * 5. Clears #print-root and restores document.title on afterprint (with 1s fallback)
 * 6. Calls onBlocked() if neither beforeprint nor afterprint fires within 800ms
 */

export interface PrintImageLike {
  complete: boolean;
  decode?: () => Promise<void>;
}

export interface PrintDocumentLike {
  title: string;
  fonts?: {
    ready?: Promise<unknown>;
  };
  getElementById?: (id: string) => {
    querySelectorAll?: (selector: string) => ArrayLike<PrintImageLike>;
  } | null;
}

export interface PrintWindowLike {
  print: () => void;
  addEventListener: (type: 'beforeprint' | 'afterprint', listener: () => void) => void;
  removeEventListener: (type: 'beforeprint' | 'afterprint', listener: () => void) => void;
  setTimeout: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

export interface ExecutePrintJobOptions {
  title: string;
  doc: PrintDocumentLike;
  win: PrintWindowLike;
  raf: (cb: () => void) => unknown;
  renderNode: () => void;
  clearNode: () => void;
  onBlocked?: () => void;
  blockedTimeoutMs?: number;
  afterPrintFallbackMs?: number;
  imageDecodeTimeoutMs?: number;
}

export interface PrintJobResult {
  originalTitle: string;
  appliedTitle: string;
  printCalled: boolean;
  blocked: boolean;
  cleared: boolean;
}

/**
 * Sanitizes a document title so it produces a clean PDF/HTML filename and readable header.
 */
export function sanitizePrintTitle(rawTitle: string): string {
  const trimmed = (rawTitle || '').replace(/\s+/g, ' ').trim();
  return trimmed || 'مستند-للطباعة';
}

/**
 * Builds a safe download filename for standalone HTML print fallback.
 */
export function buildSafeHtmlFilename(rawTitle: string): string {
  const base = sanitizePrintTitle(rawTitle)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return `${base || 'document'}.html`;
}

async function waitTwoAnimationFrames(raf: (cb: () => void) => unknown): Promise<void> {
  await new Promise<void>((resolve) => {
    raf(() => {
      raf(() => {
        resolve();
      });
    });
  });
}

async function waitForImagesInPrintRoot(
  doc: PrintDocumentLike,
  win: PrintWindowLike,
  timeoutMs: number
): Promise<void> {
  const rootEl = doc.getElementById?.('print-root');
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;
  const imgs = Array.from(rootEl.querySelectorAll('img'));
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map((img) => {
      if (typeof img.decode === 'function') {
        return new Promise<void>((resolve) => {
          const timer = win.setTimeout(resolve, timeoutMs);
          img
            .decode!()
            .then(() => {
              win.clearTimeout(timer);
              resolve();
            })
            .catch(() => {
              win.clearTimeout(timer);
              resolve();
            });
        });
      }
      return Promise.resolve();
    })
  );
}

export async function executePrintJob(options: ExecutePrintJobOptions): Promise<PrintJobResult> {
  const {
    title,
    doc,
    win,
    raf,
    renderNode,
    clearNode,
    onBlocked,
    blockedTimeoutMs = 800,
    afterPrintFallbackMs = 1000,
    imageDecodeTimeoutMs = 1500,
  } = options;

  const originalTitle = doc.title;
  const appliedTitle = sanitizePrintTitle(title);

  // 1. Mount printable document inside #print-root
  renderNode();

  // 2. Wait until layout, fonts, and images are ready
  await waitTwoAnimationFrames(raf);
  if (doc.fonts?.ready) {
    try {
      await doc.fonts.ready;
    } catch {
      // Proceed even if font readiness rejects
    }
  }
  await waitForImagesInPrintRoot(doc, win, imageDecodeTimeoutMs);

  // 3. Temporarily set document.title so saved PDF uses the document title/number
  doc.title = appliedTitle;

  let printEventSeen = false;
  let cleanedUp = false;
  let blocked = false;
  let blockedTimer: ReturnType<typeof setTimeout> | null = null;
  let fallbackClearTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (blockedTimer !== null) {
      win.clearTimeout(blockedTimer);
      blockedTimer = null;
    }
    if (fallbackClearTimer !== null) {
      win.clearTimeout(fallbackClearTimer);
      fallbackClearTimer = null;
    }
    win.removeEventListener('beforeprint', onBeforePrint);
    win.removeEventListener('afterprint', onAfterPrint);
    clearNode();
    doc.title = originalTitle;
  };

  const onBeforePrint = () => {
    printEventSeen = true;
    if (blockedTimer !== null) {
      win.clearTimeout(blockedTimer);
      blockedTimer = null;
    }
    // Safety net: clear #print-root 1s after beforeprint if afterprint never fires
    if (fallbackClearTimer === null) {
      fallbackClearTimer = win.setTimeout(cleanup, afterPrintFallbackMs);
    }
  };

  const onAfterPrint = () => {
    printEventSeen = true;
    cleanup();
  };

  win.addEventListener('beforeprint', onBeforePrint);
  win.addEventListener('afterprint', onAfterPrint);

  // Start iframe-block detector (800ms)
  blockedTimer = win.setTimeout(() => {
    if (!printEventSeen) {
      blocked = true;
      cleanup();
      onBlocked?.();
    }
  }, blockedTimeoutMs);

  // 4. Trigger browser print dialog
  let printCalled = false;
  try {
    win.print();
    printCalled = true;
  } catch {
    if (!printEventSeen) {
      blocked = true;
      cleanup();
      onBlocked?.();
    }
  }

  // Some browsers execute window.print() synchronously and return after dialog closes
  // without always emitting afterprint — schedule the 1s fallback clear only if beforeprint fired.
  if (printCalled && printEventSeen && !cleanedUp && fallbackClearTimer === null) {
    fallbackClearTimer = win.setTimeout(cleanup, afterPrintFallbackMs);
  }

  return {
    originalTitle,
    appliedTitle,
    printCalled,
    blocked,
    cleared: cleanedUp,
  };
}
