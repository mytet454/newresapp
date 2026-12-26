/**
 * src/ui/print/PrintContext.tsx
 * Provides <PrintProvider>, <PrintRoot /> (mounted via portal into #print-root),
 * usePrint() hook, and the sandboxed-iframe fallback dialog.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { executePrintJob } from './printEngine';
import { downloadStandalonePrintHtml } from './standaloneHtml';

export interface PrintOptions {
  title: string;
}

export interface PrintContextValue {
  print: (documentNode: React.ReactElement, options: PrintOptions) => Promise<void>;
  isPrinting: boolean;
}

const PrintContext = createContext<PrintContextValue | null>(null);

interface PrintRootPortalProps {
  node: React.ReactElement | null;
}

/**
 * Renders active printable document into the sibling #print-root container outside #root.
 * Returns null if #print-root is not present in the DOM.
 */
export const PrintRoot: React.FC<PrintRootPortalProps> = ({ node }) => {
  if (typeof document === 'undefined' || !node) return null;
  const target = document.getElementById('print-root');
  if (!target) return null;
  return createPortal(node, target);
};

export const PrintProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeNode, setActiveNode] = useState<React.ReactElement | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [blockedModalOpen, setBlockedModalOpen] = useState(false);
  const lastJobRef = useRef<{ node: React.ReactElement; title: string } | null>(null);

  const print = useCallback(async (documentNode: React.ReactElement, options: PrintOptions) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    lastJobRef.current = { node: documentNode, title: options.title };
    setIsPrinting(true);

    try {
      await executePrintJob({
        title: options.title,
        doc: document,
        win: window,
        raf: (cb) => window.requestAnimationFrame(cb),
        renderNode: () => setActiveNode(documentNode),
        clearNode: () => {
          setActiveNode(null);
          setIsPrinting(false);
        },
        onBlocked: () => {
          setIsPrinting(false);
          setBlockedModalOpen(true);
        },
      });
    } catch {
      setActiveNode(null);
      setIsPrinting(false);
      setBlockedModalOpen(true);
    }
  }, []);

  const handleOpenNewTab = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.open(window.location.href, '_blank', 'noopener');
    }
  }, []);

  const handleDownloadPrintable = useCallback(() => {
    const job = lastJobRef.current;
    if (!job) return;
    downloadStandalonePrintHtml(job.node, job.title);
    setBlockedModalOpen(false);
  }, []);

  return (
    <PrintContext.Provider value={{ print, isPrinting }}>
      {children}
      <PrintRoot node={activeNode} />

      <Modal
        isOpen={blockedModalOpen}
        onClose={() => setBlockedModalOpen(false)}
        title="الطباعة غير متاحة داخل هذه النافذة"
        maxWidth="md"
      >
        <div className="space-y-4 text-[14px] text-[var(--color-ink)]" dir="rtl">
          <div className="flex items-start gap-3 p-3.5 rounded-[var(--radius-control)] bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning-ink)]">
            <Printer className="w-5 h-5 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
            <p className="leading-relaxed">
              تمنع نافذة المعاينة المضمّنة فتح حوار الطباعة مباشرة. يمكنك فتح البرنامج في تبويب جديد أو تنزيل نسخة جاهزة للطباعة بصيغة HTML.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-1">
            <Button
              variant="secondary"
              onClick={handleOpenNewTab}
              leftIcon={<ExternalLink className="w-4 h-4" strokeWidth={1.75} />}
            >
              فتح البرنامج في تبويب جديد
            </Button>
            <Button
              variant="primary"
              onClick={handleDownloadPrintable}
              leftIcon={<Download className="w-4 h-4" strokeWidth={1.75} />}
            >
              تنزيل نسخة للطباعة
            </Button>
          </div>
        </div>
      </Modal>
    </PrintContext.Provider>
  );
};

export function usePrint(): PrintContextValue {
  const ctx = useContext(PrintContext);
  if (!ctx) {
    throw new Error('usePrint must be used inside <PrintProvider>');
  }
  return ctx;
}
