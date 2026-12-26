/**
 * src/ui/components/CommandPalette.tsx
 * Lazy-loaded Spotlight-style Command Palette (Ctrl/Cmd + K or header search click).
 * Uses `motion` inside this lazy chunk so the initial app bundle stays slim.
 * Groups: عناصر أخيرة · إجراءات سريعة · الصفحات · العملاء · الموردون · المواد الطبية · الفواتير.
 * Strictly role-filtered and backed exclusively by existing services.globalSearch().
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Clock,
  FileText,
  Package,
  Plus,
  Search,
  ShoppingBag,
  Users,
  X,
} from 'lucide-react';
import { getAllowedNavItems, NavItemKey, User } from '../../domain/types';
import { services } from '../../services';
import { AR_STRINGS } from '../strings/ar';
import { useMotionPrefs } from '../context/MotionContext';
import { MOTION_SPRINGS } from '../utils/motionConfig';
import { MoneyText } from '../utils/formatMoney';
import { useFocusTrap } from '../hooks/useFocusTrap';

export interface PaletteAction {
  key: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  quickActions: PaletteAction[];
  onNavigate: (tab: NavItemKey) => void;
  onNavigateWithIntent: (
    tab: NavItemKey,
    intent: { subTab?: string; filter?: string; action?: string }
  ) => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  amount?: number;
  icon: React.ReactNode;
  targetTab: NavItemKey;
  subTab?: string;
  onRun: () => void;
}

interface StoredRecent {
  id: string;
  label: string;
  meta?: string;
  targetTab: NavItemKey;
  subTab?: string;
}

function getRecentStorageKey(userId: string): string {
  return `iraq_med_cmd_recents_${userId}`;
}

function loadRecents(userId: string): StoredRecent[] {
  try {
    const raw = window.localStorage.getItem(getRecentStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecent(userId: string, entry: StoredRecent): void {
  try {
    const prev = loadRecents(userId).filter((r) => r.id !== entry.id);
    const next = [entry, ...prev].slice(0, 5);
    window.localStorage.setItem(getRecentStorageKey(userId), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  user,
  quickActions,
  onNavigate,
  onNavigateWithIntent,
}) => {
  const { reducedMotion } = useMotionPrefs();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{
    products: any[];
    parties: any[];
    invoices: any[];
  } | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [recents, setRecents] = useState<StoredRecent[]>(() => loadRecents(user.id));

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useFocusTrap(isOpen, containerRef, onClose);

  useEffect(() => {
    if (isOpen) {
      setRecents(loadRecents(user.id));
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setQuery('');
      setResults(null);
    }
  }, [isOpen, user.id]);

  // Debounced search using existing globalSearch service
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults(null);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await services.globalSearch(user, trimmed);
        setResults(res);
      } catch {
        setResults(null);
      } finally {
        setIsSearching(false);
      }
    }, 160);

    return () => clearTimeout(timer);
  }, [isOpen, query, user]);

  const allowedNav = useMemo(() => getAllowedNavItems(user.role), [user.role]);
  const allowedKeySet = useMemo(() => new Set(allowedNav.map((n) => n.key)), [allowedNav]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    const openWithRecent = (
      id: string,
      label: string,
      targetTab: NavItemKey,
      subTab?: string,
      meta?: string
    ) => {
      saveRecent(user.id, { id, label, targetTab, subTab, meta });
      onClose();
      if (subTab) onNavigateWithIntent(targetTab, { subTab });
      else onNavigate(targetTab);
    };

    // 1. Recent items (when query is empty)
    if (!q && recents.length > 0) {
      for (const r of recents) {
        if (!allowedKeySet.has(r.targetTab)) continue;
        list.push({
          id: `recent_${r.id}`,
          group: 'عناصر أخيرة',
          label: r.label,
          meta: r.meta || 'زيارة سابقة',
          icon: <Clock className="w-4 h-4 text-muted" strokeWidth={1.75} />,
          targetTab: r.targetTab,
          subTab: r.subTab,
          onRun: () => openWithRecent(r.id, r.label, r.targetTab, r.subTab, r.meta),
        });
      }
    }

    // 2. Quick Actions (role-filtered already by AppShell)
    const matchedActions = quickActions.filter(
      (a) =>
        !q ||
        a.label.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q)
    );
    for (const act of matchedActions.slice(0, q ? 5 : 4)) {
      list.push({
        id: `act_${act.key}`,
        group: 'إجراءات سريعة',
        label: act.label,
        meta: act.description,
        icon: <Plus className="w-4 h-4 text-primary-strong" strokeWidth={2} />,
        targetTab: 'dashboard',
        onRun: () => {
          onClose();
          act.onSelect();
        },
      });
    }

    // 3. Pages (role-filtered)
    const matchedPages = allowedNav.filter((nav) => {
      const label = (AR_STRINGS.nav[nav.key] || nav.label).toLowerCase();
      return !q || label.includes(q) || nav.key.toLowerCase().includes(q);
    });
    for (const nav of matchedPages.slice(0, q ? 6 : 6)) {
      const pageLabel = AR_STRINGS.nav[nav.key] || nav.label;
      list.push({
        id: `page_${nav.key}`,
        group: 'الصفحات',
        label: pageLabel,
        meta: 'انتقال مباشر',
        icon: <ArrowLeft className="w-4 h-4 text-muted" strokeWidth={1.75} />,
        targetTab: nav.key,
        onRun: () => openWithRecent(`page_${nav.key}`, pageLabel, nav.key, undefined, 'صفحة'),
      });
    }

    // 4. Live Search Results (Customers / Suppliers / Products / Invoices)
    if (results) {
      const customers = (results.parties || []).filter(
        (p: any) => p.type === 'customer' || p.type === 'both' || !p.type
      );
      const suppliers = (results.parties || []).filter((p: any) => p.type === 'supplier');

      if (allowedKeySet.has('parties')) {
        for (const pt of customers.slice(0, 4)) {
          list.push({
            id: `cust_${pt.id}`,
            group: 'العملاء',
            label: pt.name,
            meta: pt.phone || pt.city || 'عميل',
            amount: pt.balance,
            icon: <Users className="w-4 h-4 text-primary-strong" strokeWidth={1.75} />,
            targetTab: 'parties',
            subTab: 'customers',
            onRun: () => openWithRecent(`cust_${pt.id}`, pt.name, 'parties', 'customers', 'عميل'),
          });
        }
        for (const pt of suppliers.slice(0, 4)) {
          list.push({
            id: `sup_${pt.id}`,
            group: 'الموردون',
            label: pt.name,
            meta: pt.phone || pt.city || 'مورد',
            amount: pt.balance,
            icon: <ShoppingBag className="w-4 h-4 text-warning-ink" strokeWidth={1.75} />,
            targetTab: 'parties',
            subTab: 'suppliers',
            onRun: () => openWithRecent(`sup_${pt.id}`, pt.name, 'parties', 'suppliers', 'مورد'),
          });
        }
      }

      if (allowedKeySet.has('inventory')) {
        for (const p of (results.products || []).slice(0, 5)) {
          list.push({
            id: `prod_${p.id}`,
            group: 'المواد الطبية',
            label: p.name,
            meta: `الرصيد: ${p.stock ?? 0} وحدة`,
            icon: <Package className="w-4 h-4 text-primary-strong" strokeWidth={1.75} />,
            targetTab: 'inventory',
            onRun: () =>
              openWithRecent(`prod_${p.id}`, p.name, 'inventory', undefined, `الرصيد: ${p.stock ?? 0}`),
          });
        }
      }

      if (allowedKeySet.has('invoices')) {
        for (const inv of (results.invoices || []).slice(0, 5)) {
          list.push({
            id: `inv_${inv.id}`,
            group: 'الفواتير',
            label: `${inv.invoiceNumber} — ${inv.partyName}`,
            meta: inv.kind === 'purchase' ? 'فاتورة شراء' : 'فاتورة بيع',
            amount: inv.total,
            icon: <FileText className="w-4 h-4 text-muted" strokeWidth={1.75} />,
            targetTab: 'invoices',
            subTab: inv.kind === 'purchase' ? 'purchases' : 'sales',
            onRun: () =>
              openWithRecent(
                `inv_${inv.id}`,
                `${inv.invoiceNumber} — ${inv.partyName}`,
                'invoices',
                inv.kind === 'purchase' ? 'purchases' : 'sales',
                inv.kind === 'purchase' ? 'فاتورة شراء' : 'فاتورة بيع'
              ),
          });
        }
      }
    }

    return list;
  }, [
    query,
    recents,
    quickActions,
    allowedNav,
    allowedKeySet,
    results,
    user.id,
    onClose,
    onNavigate,
    onNavigateWithIntent,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: PaletteItem; flatIndex: number }>>();
    items.forEach((item, flatIndex) => {
      const bucket = map.get(item.group) || [];
      bucket.push({ item, flatIndex });
      map.set(item.group, bucket);
    });
    return Array.from(map.entries());
  }, [items]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].onRun();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    },
    [items, activeIndex, onClose]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-sheet)] flex items-start justify-center pt-[8vh] sm:pt-[12vh] px-3 sm:px-4 bg-overlay w1-backdrop-in"
      dir="rtl"
      lang="ar"
      onKeyDown={handleKeyDown}
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <motion.div
        ref={containerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="لوحة البحث والأوامر السريعة"
        data-testid="command-palette-dialog"
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -10 }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
        transition={reducedMotion ? { duration: 0.12 } : MOTION_SPRINGS.snappy}
        className="relative z-10 w-full max-w-2xl clinical-popover overflow-hidden outline-none shadow-[var(--shadow-level-4)]"
      >
        {/* Spotlight Search Input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-line/80">
          <Search className="w-5 h-5 text-primary-strong shrink-0" strokeWidth={1.75} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن صفحة، عميل، مورد، مادة، فاتورة، أو إجراء..."
            aria-label="البحث السريع في الأوامر والبيانات"
            data-testid="command-palette-input"
            className="flex-1 bg-transparent text-[16px] font-medium text-ink placeholder:text-placeholder outline-none min-h-[40px]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="مسح النص"
              className="min-w-[36px] min-h-[36px] rounded-[var(--radius-control)] text-muted hover:text-ink hover:bg-surface-subtle flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق لوحة الأوامر"
            className="px-2 py-1 text-[12px] font-semibold text-muted bg-surface-subtle border border-line rounded-[8px] cursor-pointer hover:text-ink shrink-0"
          >
            Esc
          </button>
        </div>

        {/* Grouped Results */}
        <div className="max-h-[60vh] overflow-y-auto py-2 px-2 space-y-3" role="listbox">
          {isSearching && (
            <div className="px-3 py-4 text-[14px] text-muted text-center">
              جاري البحث في السجلات...
            </div>
          )}

          {!isSearching && grouped.length === 0 && (
            <div className="px-4 py-8 text-center space-y-1">
              <p className="text-[15px] font-semibold text-ink">لا توجد نتائج مطابقة</p>
              <p className="text-[13px] text-muted">
                جرّب البحث باسم مادة طبية أو رقم فاتورة أو اسم عميل.
              </p>
            </div>
          )}

          {grouped.map(([groupName, groupItems]) => (
            <div key={groupName} className="space-y-1">
              <div className="px-3 py-1 text-[12.5px] font-semibold text-muted">
                {groupName}
              </div>
              {groupItems.map(({ item, flatIndex }) => {
                const isSelected = flatIndex === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    onClick={item.onRun}
                    className={`w-full flex items-center justify-between gap-3 px-3 min-h-[46px] rounded-[var(--radius-control)] text-right cursor-pointer transition-colors duration-100 ${
                      isSelected
                        ? 'bg-primary-soft text-primary-strong'
                        : 'text-ink hover:bg-surface-subtle/80'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-surface' : 'bg-surface-subtle'
                        }`}
                      >
                        {item.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14.5px] font-semibold truncate">
                          {item.label}
                        </span>
                        {item.meta && (
                          <span className="block text-[12.5px] text-muted truncate">
                            {item.meta}
                          </span>
                        )}
                      </span>
                    </span>

                    {item.amount !== undefined && (
                      <span className="shrink-0">
                        <MoneyText amount={item.amount} size="sm" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Footer Keyboard Hints */}
        <div className="hidden sm:flex items-center justify-between gap-4 px-4 py-2.5 border-t border-line/80 bg-surface-subtle/60 text-[12px] text-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-surface border border-line rounded-[5px]">↑</kbd>
              <kbd className="px-1.5 py-0.5 bg-surface border border-line rounded-[5px]">↓</kbd>
              للتنقل
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-surface border border-line rounded-[5px]">Enter</kbd>
              للفتح
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-surface border border-line rounded-[5px]">Esc</kbd>
              للإغلاق
            </span>
          </div>
          <span>مصفى حسب صلاحيات دورك</span>
        </div>
      </motion.div>
    </div>
  );
};

export default CommandPalette;
