/**
 * src/ui/layouts/AppShell.tsx
 * Clinical Ledger V1 RTL AppShell:
 * - Desktop: collapsible dark brand sidebar (bg-sidebar #0F2A33) with Logo + office name,
 *   grouped by job (اليوم · المبيعات · المشتريات · المخزون · الحسابات · السوق · الإدارة),
 *   role-filtered, active item highlighted with amber (--color-accent) edge bar.
 * - Desktop top bar: Global Search (Ctrl/Cmd + K), "+ جديد" quick-create menu, AI Assistant,
 *   Notification Bell, inline "بسيط / محاسب" toggle, and User Menu with Light/Dark/System theme switcher.
 * - Mobile (< md): compact top header + fixed bottom nav (4 items + centered "+") with safe-area padding
 *   and zero horizontal overflow at 390px.
 */
import '../styles/tokens.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Bot,
  Bug,
  Building2,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  CloudUpload,
  CreditCard,
  Database,
  DollarSign,
  FileCheck2,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  MoreHorizontal,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  Sun,
  UserCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { isMerchantSideUser } from '../../ai/assistant';
import { APP_CONFIG } from '../../config/appConfig';
import { getAllowedNavItems, NavItemKey, Notification } from '../../domain/types';
import { useAuth } from '../context/AuthContext';
import { useMotionPrefs } from '../context/MotionContext';
import { useNavigationIntent } from '../context/NavigationIntentContext';
import { useOffline } from '../context/OfflineContext';
import { ThemePreference, useTheme } from '../context/ThemeContext';
import { useUiMode } from '../context/UiModeContext';
import { AR_STRINGS } from '../strings/ar';
import { services } from '../../services';
import { MoneyText } from '../utils/formatMoney';
import { AssistantPanel } from '../components/AssistantPanel';
import { Button } from '../components/Button';
import { Logo } from '../components/Logo';
import { OfflineConflictsModal } from '../components/OfflineConflictsModal';
import { OfflineScreen } from '../components/OfflineScreen';
import { StatusBadge } from '../components/StatusBadge';
import { Switch } from '../components/Switch';
import { useFocusTrap } from '../hooks/useFocusTrap';

const CommandPalette = React.lazy(() => import('../components/CommandPalette'));

export interface AppShellProps {
  currentTab: NavItemKey;
  onNavigate: (tab: NavItemKey) => void;
  children: React.ReactNode;
}

interface SidebarEntry {
  id: string;
  navKey: NavItemKey;
  label: string;
  icon: React.ReactNode;
  intentOptions?: { subTab?: string; filter?: string; action?: any };
  badgeCount?: number;
}

interface SidebarGroup {
  id: string;
  label: string;
  entries: SidebarEntry[];
}

const MOBILE_SHORT_LABELS: Partial<Record<NavItemKey, string>> = {
  dashboard: 'الرئيسية',
  market: 'السوق',
  pos: 'الكاشير',
  invoices: 'الفواتير',
  quotations: 'العروض',
  returns: 'المرتجعات',
  inventory: 'المخزون',
  parties: 'العملاء',
  accounting: 'الحسابات',
  reports: 'التقارير',
  expenses: 'المصاريف',
  payroll: 'الرواتب',
  employees: 'الموظفون',
  settings: 'الإعدادات',
  alerts: 'التنبيهات',
  audit_log: 'التدقيق',
  merchants_admin: 'المكاتب',
  self_test: 'الفحص',
  customer_portal: 'حسابي',
};

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: React.ReactNode }> = [
  { value: 'light', label: 'فاتح', icon: <Sun className="w-4 h-4" strokeWidth={1.75} /> },
  { value: 'dark', label: 'داكن', icon: <Moon className="w-4 h-4" strokeWidth={1.75} /> },
  { value: 'system', label: 'تلقائي', icon: <Monitor className="w-4 h-4" strokeWidth={1.75} /> },
];

export const AppShell: React.FC<AppShellProps> = ({ currentTab, onNavigate, children }) => {
  const { user, office, logout } = useAuth();
  const { userReducedMotion, setUserReducedMotion, reducedMotion } = useMotionPrefs();
  const { mode: uiMode, setMode: setUiMode } = useUiMode();
  const { preference: themePreference, setPreference: setThemePreference } = useTheme();
  const { navigateWithIntent, registerNavigator } = useNavigationIntent();
  const { isOnline, isSyncing, pendingCount, conflictCount, syncNow } = useOffline();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [activeEntryId, setActiveEntryId] = useState<string>('dashboard');
  const [navStats, setNavStats] = useState<{ counts: Record<string, number>; recent: string[] }>({
    counts: {},
    recent: [],
  });
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreviewedSuspiciousCount, setUnreviewedSuspiciousCount] = useState(0);
  const [showNotifPopover, setShowNotifPopover] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showQuickSheet, setShowQuickSheet] = useState(false);
  const [quickSheetDragY, setQuickSheetDragY] = useState(0);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);
  const [showMobileSearch, setShowMobileSearch] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showConflictsModal, setShowConflictsModal] = useState(false);
  const [showAssistantPanel, setShowAssistantPanel] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{
    products: any[];
    parties: any[];
    invoices: any[];
  } | null>(null);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const mobileNotifRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const quickSheetRef = useRef<HTMLDivElement>(null);
  const quickSheetDragStartRef = useRef<number | null>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const sidebarNavRef = useRef<HTMLElement>(null);
  const sidebarItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [sidebarPill, setSidebarPill] = useState<{ y: number; h: number; ready: boolean }>({
    y: 0,
    h: 44,
    ready: false,
  });

  // Per-user Favorites & Recent pages persisted in localStorage
  useEffect(() => {
    if (!user?.id) return;
    try {
      const raw = localStorage.getItem(`med_nav_stats_${user.id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setNavStats({
            counts: parsed.counts && typeof parsed.counts === 'object' ? parsed.counts : {},
            recent: Array.isArray(parsed.recent) ? parsed.recent : [],
          });
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setNavStats({ counts: {}, recent: [] });
  }, [user?.id]);

  const recordEntryVisit = useCallback(
    (entryId: string) => {
      if (!user?.id) return;
      setNavStats((prev) => {
        const nextCounts = { ...prev.counts, [entryId]: (prev.counts[entryId] || 0) + 1 };
        const nextRecent = [entryId, ...prev.recent.filter((id) => id !== entryId)].slice(0, 6);
        const next = { counts: nextCounts, recent: nextRecent };
        try {
          localStorage.setItem(`med_nav_stats_${user.id}`, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [user?.id]
  );

  useFocusTrap(showQuickSheet, quickSheetRef, () => setShowQuickSheet(false));
  useFocusTrap(showMobileDrawer, mobileDrawerRef, () => setShowMobileDrawer(false));

  useEffect(() => {
    registerNavigator(onNavigate);
  }, [onNavigate, registerNavigator]);

  // Ctrl/Cmd + K Spotlight command palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearchDropdown(false);
        setShowCommandPalette((v) => !v);
      } else if (e.key === 'Escape') {
        setShowCommandPalette(false);
        setShowSearchDropdown(false);
        setShowNotifPopover(false);
        setShowUserMenu(false);
        setShowNewMenu(false);
        setShowQuickSheet(false);
        setShowMobileDrawer(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Measure active desktop sidebar button for sliding amber/surface indicator
  useEffect(() => {
    const navEl = sidebarNavRef.current;
    if (!navEl) return;
    const activeBtn = navEl.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    if (!activeBtn) {
      setSidebarPill((p) => ({ ...p, ready: false }));
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    setSidebarPill({
      y: btnRect.top - navRect.top + navEl.scrollTop,
      h: btnRect.height,
      ready: btnRect.height > 0,
    });
  }, [currentTab, activeEntryId, expandedGroups, sidebarCollapsed, user?.role, uiMode]);

  // Close popovers on outside click
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchBoxRef.current && !searchBoxRef.current.contains(target)) {
        setShowSearchDropdown(false);
      }
      const clickedInsideDesktopNotif = notifRef.current?.contains(target);
      const clickedInsideMobileNotif = mobileNotifRef.current?.contains(target);
      if (!clickedInsideDesktopNotif && !clickedInsideMobileNotif) {
        setShowNotifPopover(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setShowUserMenu(false);
      }
      if (newMenuRef.current && !newMenuRef.current.contains(target)) {
        setShowNewMenu(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Load alerts/notifications
  const refreshNotifications = useCallback(() => {
    if (!user) return;
    services
      .getNotifications(user)
      .then((notifs) => setNotifications(notifs))
      .catch(() => setNotifications([]));
    if (user.role === 'owner' && user.officeId) {
      services
        .getSuspiciousAlerts(user, { status: 'unreviewed' })
        .then((list) => setUnreviewedSuspiciousCount(list.length))
        .catch(() => setUnreviewedSuspiciousCount(0));
    } else {
      setUnreviewedSuspiciousCount(0);
    }
  }, [user]);

  useEffect(() => {
    refreshNotifications();
    const onAlertsUpdated = () => refreshNotifications();
    window.addEventListener('app:alerts-updated', onAlertsUpdated);
    return () => window.removeEventListener('app:alerts-updated', onAlertsUpdated);
  }, [refreshNotifications, currentTab]);

  // Global search debounce
  useEffect(() => {
    if (!user || searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const results = await services.globalSearch(user, searchQuery);
        setSearchResults(results);
        setShowSearchDropdown(true);
      } catch {
        setSearchResults(null);
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [searchQuery, user]);

  const unreadAlertsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  if (!user) return null;

  const allowedNavItems = getAllowedNavItems(user.role);
  const allowedKeys = new Set(allowedNavItems.map((i) => i.key));
  const isReadOnly = user.role === 'external_accountant';
  const canCreateSale = allowedKeys.has('invoices') && !isReadOnly;
  const canCreatePurchase = allowedKeys.has('invoices') && user.role !== 'cashier' && !isReadOnly;
  const canRecordMoney = allowedKeys.has('expenses') && !isReadOnly;

  const canUseHomeDashboard =
    allowedKeys.has('dashboard') ||
    user.role === 'cashier' ||
    user.role === 'warehouse_keeper';

  // X1 Role-filtered grouped navigation (8 groups, <= 5 items each, collapsed except active)
  const sidebarGroups: SidebarGroup[] = useMemo(() => {
    const groups: SidebarGroup[] = [];

    // 1. الرئيسية
    const homeEntries: SidebarEntry[] = [];
    if (canUseHomeDashboard) {
      homeEntries.push({
        id: 'dashboard',
        navKey: 'dashboard',
        label: 'لوحة اليوم',
        icon: <LayoutDashboard className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('alerts')) {
      homeEntries.push({
        id: 'alerts',
        navKey: 'alerts',
        label: 'الإشعارات',
        icon: <Bell className="w-5 h-5" strokeWidth={1.75} />,
        badgeCount: unreviewedSuspiciousCount,
      });
    }
    if (allowedKeys.has('customer_portal')) {
      homeEntries.push({
        id: 'customer_portal',
        navKey: 'customer_portal',
        label: 'بوابة المشتري',
        icon: <Store className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (homeEntries.length > 0) {
      groups.push({ id: 'home', label: 'الرئيسية', entries: homeEntries });
    }

    // 2. المبيعات (<= 5 items: فواتير البيع · الزبائن · عروض الأسعار · الكاشير · المرتجعات)
    const salesEntries: SidebarEntry[] = [];
    if (allowedKeys.has('invoices')) {
      salesEntries.push({
        id: 'sales_invoices',
        navKey: 'invoices',
        label: 'فواتير البيع',
        icon: <FileText className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'sales' },
      });
    }
    if (allowedKeys.has('parties')) {
      salesEntries.push({
        id: 'customers',
        navKey: 'parties',
        label: 'الزبائن',
        icon: <Users className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'customers' },
      });
    }
    if (allowedKeys.has('quotations')) {
      salesEntries.push({
        id: 'quotations',
        navKey: 'quotations',
        label: 'عروض الأسعار',
        icon: <FileCheck2 className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('pos')) {
      salesEntries.push({
        id: 'pos',
        navKey: 'pos',
        label: 'الكاشير',
        icon: <Calculator className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('returns')) {
      salesEntries.push({
        id: 'returns',
        navKey: 'returns',
        label: 'المرتجعات',
        icon: <RotateCcw className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (salesEntries.length > 0) {
      groups.push({ id: 'sales', label: 'المبيعات', entries: salesEntries });
    }

    // 3. المشتريات (<= 2 items: فواتير الشراء · الموردون)
    const purchaseEntries: SidebarEntry[] = [];
    if (allowedKeys.has('invoices') && user.role !== 'cashier') {
      purchaseEntries.push({
        id: 'purchase_invoices',
        navKey: 'invoices',
        label: 'فواتير الشراء',
        icon: <ShoppingCart className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'purchases' },
      });
    }
    if (allowedKeys.has('parties') && user.role !== 'cashier') {
      purchaseEntries.push({
        id: 'suppliers',
        navKey: 'parties',
        label: 'الموردون',
        icon: <Building2 className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'suppliers' },
      });
    }
    if (purchaseEntries.length > 0) {
      groups.push({ id: 'purchases', label: 'المشتريات', entries: purchaseEntries });
    }

    // 4. المخزون (<= 4 items: المنتجات والدفعات · الحركات · الجرد والتحويل · التنبيهات)
    if (allowedKeys.has('inventory')) {
      groups.push({
        id: 'inventory',
        label: 'المخزون',
        entries: [
          {
            id: 'inventory_products',
            navKey: 'inventory',
            label: 'المنتجات والدفعات',
            icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'products' },
          },
          {
            id: 'inventory_movements',
            navKey: 'inventory',
            label: 'الحركات',
            icon: <ArrowLeftRight className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'movements' },
          },
          {
            id: 'inventory_counts',
            navKey: 'inventory',
            label: 'الجرد والتحويل',
            icon: <ClipboardCheck className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'stock_counts' },
          },
          {
            id: 'inventory_alerts',
            navKey: 'inventory',
            label: 'التنبيهات',
            icon: <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'alerts' },
            badgeCount: unreadAlertsCount,
          },
        ],
      });
    }

    // 5. المال (<= 4 items: السندات · المصاريف · الأقساط · الرواتب)
    const moneyEntries: SidebarEntry[] = [];
    if (allowedKeys.has('expenses')) {
      moneyEntries.push({
        id: 'vouchers',
        navKey: 'expenses',
        label: 'السندات',
        icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'payments' },
      });
      moneyEntries.push({
        id: 'expenses_main',
        navKey: 'expenses',
        label: 'المصاريف',
        icon: <Receipt className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'expenses' },
      });
    }
    if (allowedKeys.has('invoices') && (user.role === 'owner' || user.role === 'accountant' || user.role === 'external_accountant')) {
      moneyEntries.push({
        id: 'installments',
        navKey: 'invoices',
        label: 'الأقساط',
        icon: <CreditCard className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'installments' },
      });
    }
    if (allowedKeys.has('payroll')) {
      moneyEntries.push({
        id: 'payroll',
        navKey: 'payroll',
        label: 'الرواتب',
        icon: <DollarSign className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (moneyEntries.length > 0) {
      groups.push({ id: 'money', label: 'المال', entries: moneyEntries });
    }

    // 6. الحسابات (accountant mode only: القيود · ميزان المراجعة · التقارير · الإقفال)
    if (uiMode === 'accountant') {
      const accountingEntries: SidebarEntry[] = [];
      if (allowedKeys.has('accounting')) {
        accountingEntries.push({
          id: 'journal',
          navKey: 'accounting',
          label: 'القيود',
          icon: <History className="w-5 h-5" strokeWidth={1.75} />,
          intentOptions: { subTab: 'journal' },
        });
        accountingEntries.push({
          id: 'trial_balance',
          navKey: 'accounting',
          label: 'ميزان المراجعة',
          icon: <Scale className="w-5 h-5" strokeWidth={1.75} />,
          intentOptions: { subTab: 'trial_balance' },
        });
      }
      if (allowedKeys.has('reports')) {
        accountingEntries.push({
          id: 'reports',
          navKey: 'reports',
          label: 'التقارير',
          icon: <BarChart3 className="w-5 h-5" strokeWidth={1.75} />,
        });
      }
      if (allowedKeys.has('accounting')) {
        accountingEntries.push({
          id: 'closing',
          navKey: 'accounting',
          label: 'الإقفال',
          icon: <ShieldCheck className="w-5 h-5" strokeWidth={1.75} />,
          intentOptions: { subTab: 'closing' },
        });
      }
      if (accountingEntries.length > 0) {
        groups.push({ id: 'accounting_group', label: 'الحسابات', entries: accountingEntries });
      }
    }

    // 7. السوق (<= 3 items: الطلبات والعروض · الطلبيات · الشكاوى)
    if (allowedKeys.has('market')) {
      groups.push({
        id: 'market_group',
        label: 'السوق',
        entries: [
          {
            id: 'market_requests',
            navKey: 'market',
            label: 'الطلبات والعروض',
            icon: <ShoppingBag className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: user.role === 'customer' ? { subTab: 'my_requests' } : undefined,
          },
          {
            id: 'market_orders',
            navKey: 'market',
            label: 'الطلبيات',
            icon: <ClipboardCheck className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'orders' },
          },
          {
            id: 'market_complaints',
            navKey: 'market',
            label: 'الشكاوى',
            icon: <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />,
            intentOptions: { subTab: 'complaints' },
          },
        ],
      });
    }

    // 8. الإدارة (<= 5 items: الموظفون · الإعدادات · سجل التدقيق · النسخ الاحتياطي · سجل الأخطاء)
    const adminEntries: SidebarEntry[] = [];
    if (allowedKeys.has('employees')) {
      adminEntries.push({
        id: 'employees',
        navKey: 'employees',
        label: 'الموظفون',
        icon: <UserCheck className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('settings')) {
      adminEntries.push({
        id: 'settings',
        navKey: 'settings',
        label: 'الإعدادات',
        icon: <Settings className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('audit_log')) {
      adminEntries.push({
        id: 'audit_log',
        navKey: 'audit_log',
        label: 'سجل التدقيق',
        icon: <ShieldAlert className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (allowedKeys.has('settings')) {
      adminEntries.push({
        id: 'backup',
        navKey: 'settings',
        label: 'النسخ الاحتياطي',
        icon: <Database className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'backup' },
      });
      adminEntries.push({
        id: 'error_log',
        navKey: 'settings',
        label: 'سجل الأخطاء',
        icon: <Bug className="w-5 h-5" strokeWidth={1.75} />,
        intentOptions: { subTab: 'errors' },
      });
    }
    if (allowedKeys.has('merchants_admin')) {
      adminEntries.push({
        id: 'merchants_admin',
        navKey: 'merchants_admin',
        label: 'تراخيص المكاتب',
        icon: <Building2 className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (APP_CONFIG.demoMode && allowedKeys.has('self_test') && user.role === 'platform_admin') {
      adminEntries.push({
        id: 'self_test',
        navKey: 'self_test',
        label: 'فحص النظام',
        icon: <ShieldCheck className="w-5 h-5" strokeWidth={1.75} />,
      });
    }
    if (adminEntries.length > 0) {
      groups.push({ id: 'admin', label: 'الإدارة', entries: adminEntries });
    }

    return groups;
  }, [
    allowedKeys,
    canUseHomeDashboard,
    uiMode,
    user.role,
    unreadAlertsCount,
    unreviewedSuspiciousCount,
  ]);

  const entryById = useMemo(() => {
    const map = new Map<string, SidebarEntry>();
    for (const g of sidebarGroups) {
      for (const e of g.entries) {
        map.set(e.id, e);
      }
    }
    return map;
  }, [sidebarGroups]);

  const activeGroupId = useMemo(() => {
    for (const g of sidebarGroups) {
      if (g.entries.some((e) => e.id === activeEntryId && e.navKey === currentTab)) {
        return g.id;
      }
    }
    for (const g of sidebarGroups) {
      if (g.entries.some((e) => e.navKey === currentTab)) {
        return g.id;
      }
    }
    return sidebarGroups[0]?.id || '';
  }, [sidebarGroups, activeEntryId, currentTab]);

  // Favorites (top 3 most visited) and Recent (last 3 visited)
  const favoriteEntries = useMemo(() => {
    return Object.entries(navStats.counts)
      .filter(([id, count]) => count > 0 && entryById.has(id))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id]) => entryById.get(id)!);
  }, [navStats.counts, entryById]);

  const recentEntries = useMemo(() => {
    const favSet = new Set(favoriteEntries.map((e) => e.id));
    return navStats.recent
      .filter((id) => entryById.has(id) && !favSet.has(id))
      .slice(0, 3)
      .map((id) => entryById.get(id)!);
  }, [navStats.recent, entryById, favoriteEntries]);

  const isGroupExpanded = (groupId: string) => {
    if (groupId in expandedGroups) return expandedGroups[groupId];
    return groupId === activeGroupId;
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const current = groupId in prev ? prev[groupId] : groupId === activeGroupId;
      return { ...prev, [groupId]: !current };
    });
  };

  // Phone Bottom Navigation (<= 4 role-specific items, last item is "المزيد" opening full sheet)
  const mobileBarItems = useMemo(() => {
    type MobileItem = {
      key: string;
      label: string;
      icon: React.ReactNode;
      isMore?: boolean;
      active?: boolean;
      onClick: () => void;
    };
    const moreItem: MobileItem = {
      key: 'more',
      label: 'المزيد',
      icon: <MoreHorizontal className="w-5 h-5" strokeWidth={1.75} />,
      isMore: true,
      active: showMobileDrawer,
      onClick: () => setShowMobileDrawer(true),
    };

    const pick = (entryId: string, label: string, fallbackKey: NavItemKey): MobileItem => {
      const entry = entryById.get(entryId);
      const isAct = entry
        ? currentTab === entry.navKey && (activeEntryId === entry.id || !entry.intentOptions)
        : currentTab === fallbackKey;
      return {
        key: entryId,
        label,
        icon: entry ? entry.icon : <LayoutDashboard className="w-5 h-5" strokeWidth={1.75} />,
        active: isAct,
        onClick: () => {
          if (entry) {
            handleEntryClick(entry);
          } else {
            onNavigate(fallbackKey);
          }
        },
      };
    };

    if (user.role === 'cashier') {
      return [
        pick('pos', 'الكاشير', 'pos'),
        pick('sales_invoices', 'الفواتير', 'invoices'),
        pick('customers', 'الزبائن', 'parties'),
        moreItem,
      ];
    }
    if (user.role === 'warehouse_keeper') {
      return [
        pick('inventory_products', 'المخزون', 'inventory'),
        pick('inventory_alerts', 'التنبيهات', 'inventory'),
        pick('inventory_counts', 'الجرد', 'inventory'),
        moreItem,
      ];
    }
    if (user.role === 'external_accountant') {
      return [
        pick('dashboard', 'الرئيسية', 'dashboard'),
        pick('sales_invoices', 'الفواتير', 'invoices'),
        pick('reports', 'التقارير', 'reports'),
        moreItem,
      ];
    }
    if (user.role === 'customer') {
      return [
        pick('customer_portal', 'حسابي', 'customer_portal'),
        pick('market_requests', 'السوق', 'market'),
        pick('market_orders', 'الطلبيات', 'market'),
        moreItem,
      ];
    }
    if (user.role === 'platform_admin') {
      return [
        pick('merchants_admin', 'التراخيص', 'merchants_admin'),
        ...(APP_CONFIG.demoMode ? [pick('self_test', 'الفحص', 'self_test')] : []),
        moreItem,
      ];
    }
    // owner & accountant
    return [
      pick('dashboard', 'الرئيسية', 'dashboard'),
      pick('sales_invoices', 'المبيعات', 'invoices'),
      pick('inventory_products', 'المخزون', 'inventory'),
      moreItem,
    ];
  }, [user.role, entryById, currentTab, activeEntryId, showMobileDrawer, onNavigate]);

  const quickActions = useMemo(() => {
    const items: Array<{
      key: string;
      label: string;
      description: string;
      icon: React.ReactNode;
      onSelect: () => void;
    }> = [];

    if (canCreateSale) {
      items.push({
        key: 'sale',
        label: 'فاتورة بيع',
        description: 'بيع بضاعة لعميل أو مستشفى',
        icon: <ShoppingBag className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () =>
          navigateWithIntent('invoices', { subTab: 'sales', action: 'new_sale' }),
      });
    }
    if (canCreatePurchase) {
      items.push({
        key: 'purchase',
        label: 'فاتورة شراء',
        description: 'إدخال وجبة شراء جديدة من مورد',
        icon: <ShoppingCart className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () =>
          navigateWithIntent('invoices', { subTab: 'purchases', action: 'new_purchase' }),
      });
    }
    if (canRecordMoney) {
      items.push(
        {
          key: 'receipt',
          label: 'سند قبض',
          description: 'استلام دفعة مالية من عميل',
          icon: <Wallet className="w-5 h-5" strokeWidth={1.75} />,
          onSelect: () =>
            navigateWithIntent('expenses', { subTab: 'payments', action: 'new_receipt' }),
        },
        {
          key: 'payout',
          label: 'سند دفع',
          description: 'سداد دفعة مستحقة لمورد',
          icon: <DollarSign className="w-5 h-5" strokeWidth={1.75} />,
          onSelect: () =>
            navigateWithIntent('expenses', { subTab: 'payments', action: 'new_payout' }),
        },
        {
          key: 'expense',
          label: 'مصروف',
          description: 'تسجيل مصروف تشغيلي للصندوق',
          icon: <Receipt className="w-5 h-5" strokeWidth={1.75} />,
          onSelect: () =>
            navigateWithIntent('expenses', { subTab: 'expenses', action: 'new_expense' }),
        }
      );
    }

    if (!isReadOnly && allowedKeys.has('pos')) {
      items.push({
        key: 'pos',
        label: 'نقطة البيع (الكاشير)',
        description: 'بيع مباشر سريع بلوحة أرقام كبيرة وإيصال فوري',
        icon: <Calculator className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => onNavigate('pos'),
      });
    }
    if (!isReadOnly && allowedKeys.has('quotations')) {
      items.push({
        key: 'quotations',
        label: 'عرض سعر جديد',
        description: 'إعداد عرض سعر بصلاحية محددة وتحويله لفاتورة',
        icon: <FileCheck2 className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => onNavigate('quotations'),
      });
    }
    if (!isReadOnly && allowedKeys.has('returns')) {
      items.push({
        key: 'returns',
        label: 'إشعار مرتجع',
        description: 'مرتجع مبيعات أو مشتريات مرتبط بفاتورة معتمدة',
        icon: <RotateCcw className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => onNavigate('returns'),
      });
    }

    if (user.role === 'customer' && allowedKeys.has('market')) {
      items.push({
        key: 'new_request',
        label: 'طلب شراء جديد',
        description: 'إرسال طلب شراء للمكاتب المعتمدة ومقارنة العروض',
        icon: <ShoppingBag className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => navigateWithIntent('market', { subTab: 'my_requests', action: 'new_request' }),
      });
    }

    if (isReadOnly && allowedKeys.has('reports')) {
      items.push({
        key: 'reports_ro',
        label: AR_STRINGS.nav.reports,
        description: 'عرض وطباعة التقارير المالية وتصدير CSV (للقراءة فقط)',
        icon: <BarChart3 className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => onNavigate('reports'),
      });
    }

    if (items.length === 0 && allowedKeys.has('inventory')) {
      items.push({
        key: 'alerts',
        label: 'تنبيهات المخزون',
        description: 'مراجعة النواقص والوجبات قريبة الانتهاء',
        icon: <Package className="w-5 h-5" strokeWidth={1.75} />,
        onSelect: () => navigateWithIntent('inventory', { subTab: 'alerts' }),
      });
    }

    return items;
  }, [canCreateSale, canCreatePurchase, canRecordMoney, isReadOnly, allowedKeys, navigateWithIntent, onNavigate, user.role]);

  const handleEntryClick = (entry: SidebarEntry) => {
    setActiveEntryId(entry.id);
    recordEntryVisit(entry.id);
    const parentGroup = sidebarGroups.find((g) => g.entries.some((e) => e.id === entry.id));
    if (parentGroup) {
      setExpandedGroups((prev) => ({ ...prev, [parentGroup.id]: true }));
    }
    if (entry.intentOptions) {
      navigateWithIntent(entry.navKey, entry.intentOptions);
    } else {
      onNavigate(entry.navKey);
    }
  };

  const handleGlobalSearchOpen = (target: NavItemKey, subTab?: string) => {
    setShowSearchDropdown(false);
    if (subTab) {
      navigateWithIntent(target, { subTab });
    } else {
      onNavigate(target);
    }
  };

  const handleNotificationClick = async (n: Notification) => {
    setShowNotifPopover(false);
    if (!isReadOnly) {
      await services.markNotificationRead(user, n.id).catch(() => {});
      refreshNotifications();
    }
    if (n.text.includes('تنبيه رقابي') || n.text.includes('مشبوه')) {
      if (allowedKeys.has('alerts')) onNavigate('alerts');
    } else if (n.text.includes('الترخيص') || n.text.includes('ترخيص')) {
      if (allowedKeys.has('merchants_admin')) onNavigate('merchants_admin');
      else if (allowedKeys.has('settings')) onNavigate('settings');
    } else if (n.text.includes('استحقاق مورد')) {
      if (allowedKeys.has('parties')) navigateWithIntent('parties', { subTab: 'suppliers' });
    } else if (n.text.includes('استحقاق قسط')) {
      if (allowedKeys.has('invoices')) navigateWithIntent('invoices', { subTab: 'installments' });
    } else if (n.text.includes('الشكوى') || n.text.includes('شكوى')) {
      if (allowedKeys.has('market')) navigateWithIntent('market', { subTab: 'complaints' });
    } else if (n.text.includes('تحديث الطلب') || n.text.includes('تأكيد الطلب')) {
      if (allowedKeys.has('market')) navigateWithIntent('market', { subTab: 'orders' });
    } else if (
      n.text.includes('طلب شراء') ||
      n.text.includes('عرض سعر') ||
      n.text.includes('تم قبول') ||
      n.text.includes('محادثة') ||
      n.text.includes('رسالة جديدة')
    ) {
      if (allowedKeys.has('market')) onNavigate('market');
    } else if (allowedKeys.has('inventory')) {
      navigateWithIntent('inventory', { subTab: 'alerts' });
    }
  };

  const renderMobileNavIcon = (iconName: string) => {
    switch (iconName) {
      case 'LayoutDashboard':
        return <LayoutDashboard className="w-5 h-5" strokeWidth={1.75} />;
      case 'Calculator':
        return <Calculator className="w-5 h-5" strokeWidth={1.75} />;
      case 'FileCheck2':
        return <FileCheck2 className="w-5 h-5" strokeWidth={1.75} />;
      case 'RotateCcw':
        return <RotateCcw className="w-5 h-5" strokeWidth={1.75} />;
      case 'FileText':
        return <FileText className="w-5 h-5" strokeWidth={1.75} />;
      case 'Package':
        return <Package className="w-5 h-5" strokeWidth={1.75} />;
      case 'Users':
        return <Users className="w-5 h-5" strokeWidth={1.75} />;
      case 'Scale':
        return <Scale className="w-5 h-5" strokeWidth={1.75} />;
      case 'BarChart3':
        return <BarChart3 className="w-5 h-5" strokeWidth={1.75} />;
      case 'Receipt':
        return <Receipt className="w-5 h-5" strokeWidth={1.75} />;
      case 'UserCheck':
        return <UserCheck className="w-5 h-5" strokeWidth={1.75} />;
      case 'Settings':
        return <Settings className="w-5 h-5" strokeWidth={1.75} />;
      case 'ShieldAlert':
        return <ShieldAlert className="w-5 h-5" strokeWidth={1.75} />;
      case 'Building2':
        return <Building2 className="w-5 h-5" strokeWidth={1.75} />;
      case 'Store':
        return <Store className="w-5 h-5" strokeWidth={1.75} />;
      case 'ShoppingBag':
        return <ShoppingBag className="w-5 h-5" strokeWidth={1.75} />;
      default:
        return <ShieldCheck className="w-5 h-5" strokeWidth={1.75} />;
    }
  };

  return (
    <div
      className="min-h-screen bg-canvas text-ink flex flex-col md:flex-row text-right"
      dir="rtl"
      lang="ar"
    >
      {/* Desktop Right Brand Sidebar (bg-sidebar #0F2A33, collapsible to icon rail) */}
      <aside
        className={`hidden md:flex flex-col bg-sidebar text-sidebar-ink border-l border-sidebar-line shrink-0 z-30 transition-[width] duration-150 sticky top-0 h-screen ${
          sidebarCollapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {/* Brand & Collapse Button */}
        <div className="h-16 px-3 border-b border-sidebar-line flex items-center justify-between gap-1.5 shrink-0">
          {!sidebarCollapsed && (
            <Logo
              size="sm"
              tone="inverted"
              subtitle={office ? office.city : AR_STRINGS.app.country}
              className="flex-1 min-w-0"
            />
          )}

          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            title={sidebarCollapsed ? 'توسيع القائمة' : 'طي القائمة'}
            className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface flex items-center justify-center clinical-press clinical-focus cursor-pointer mx-auto shrink-0"
          >
            {sidebarCollapsed ? (
              <ChevronLeft className="w-5 h-5" strokeWidth={1.75} />
            ) : (
              <ChevronRight className="w-5 h-5" strokeWidth={1.75} />
            )}
          </button>
        </div>

        {/* Grouped Accordion Navigation Menu (collapsed by default except active group) */}
        <nav
          ref={sidebarNavRef}
          className="relative flex-1 overflow-y-auto px-3 py-3 space-y-3"
          aria-label="التنقل الرئيسي"
        >
          {/* Compositor-only sliding active indicator */}
          {sidebarPill.ready && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-3 left-3 top-0 rounded-[var(--radius-control)] bg-sidebar-surface"
              style={{
                height: `${sidebarPill.h}px`,
                transform: `translate3d(0, ${sidebarPill.y}px, 0)`,
                transition: reducedMotion
                  ? 'none'
                  : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}
            >
              <span className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-accent" />
            </div>
          )}

          {/* Favorites (top 3 most-used pages per user) */}
          {!sidebarCollapsed && favoriteEntries.length > 0 && (
            <div className="relative z-10 space-y-0.5 pb-2 border-b border-sidebar-line/70">
              <div className="px-3 pb-1 flex items-center gap-1.5 text-[12px] font-semibold text-sidebar-muted">
                <Star className="w-3.5 h-3.5 text-accent" strokeWidth={1.75} />
                <span>المفضلة</span>
              </div>
              {favoriteEntries.map((entry) => {
                const isActive = currentTab === entry.navKey && activeEntryId === entry.id;
                return (
                  <button
                    key={`fav-${entry.id}`}
                    type="button"
                    onClick={() => handleEntryClick(entry)}
                    className={`relative w-full flex items-center justify-between px-3 min-h-[38px] rounded-[var(--radius-control)] text-[13.5px] font-semibold transition-colors duration-150 cursor-pointer clinical-focus ${
                      isActive
                        ? 'text-sidebar-ink bg-sidebar-surface/60'
                        : 'text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface/40'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={`shrink-0 ${isActive ? 'text-accent' : 'text-sidebar-muted'}`}>
                        {entry.icon}
                      </span>
                      <span className="truncate">{entry.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Recent (last 3 visited pages per user) */}
          {!sidebarCollapsed && recentEntries.length > 0 && (
            <div className="relative z-10 space-y-0.5 pb-2 border-b border-sidebar-line/70">
              <div className="px-3 pb-1 flex items-center gap-1.5 text-[12px] font-semibold text-sidebar-muted">
                <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>آخر الصفحات</span>
              </div>
              {recentEntries.map((entry) => {
                const isActive = currentTab === entry.navKey && activeEntryId === entry.id;
                return (
                  <button
                    key={`rec-${entry.id}`}
                    type="button"
                    onClick={() => handleEntryClick(entry)}
                    className={`relative w-full flex items-center justify-between px-3 min-h-[38px] rounded-[var(--radius-control)] text-[13.5px] font-semibold transition-colors duration-150 cursor-pointer clinical-focus ${
                      isActive
                        ? 'text-sidebar-ink bg-sidebar-surface/60'
                        : 'text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface/40'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={`shrink-0 ${isActive ? 'text-accent' : 'text-sidebar-muted'}`}>
                        {entry.icon}
                      </span>
                      <span className="truncate">{entry.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Accordion Groups */}
          {sidebarGroups.map((group) => {
            const expanded = sidebarCollapsed ? true : isGroupExpanded(group.id);
            const groupBadge = group.entries.reduce((sum, e) => sum + (e.badgeCount || 0), 0);
            const groupContainsActive = group.id === activeGroupId;
            return (
              <div key={group.id} className="relative z-10 space-y-0.5">
                {!sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={expanded}
                    data-testid={`sidebar-group-${group.id}`}
                    className={`w-full flex items-center justify-between px-3 min-h-[36px] rounded-[8px] text-[13px] font-semibold transition-colors cursor-pointer clinical-focus ${
                      groupContainsActive
                        ? 'text-sidebar-ink'
                        : 'text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface/35'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="truncate">{group.label}</span>
                      {!expanded && groupBadge > 0 && (
                        <span className="num-tabular text-[11px] font-bold px-1.5 py-0.5 rounded-[6px] bg-accent text-[#14323B]">
                          {groupBadge}
                        </span>
                      )}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                        expanded ? 'rotate-0' : 'rotate-90'
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                )}

                {expanded && (
                  <div className="space-y-0.5">
                    {group.entries.map((entry) => {
                      const isActive =
                        currentTab === entry.navKey &&
                        (activeEntryId === entry.id ||
                          (!group.entries.some(
                            (other) => other.navKey === currentTab && other.id === activeEntryId
                          ) &&
                            entry.id ===
                              sidebarGroups
                                .flatMap((g) => g.entries)
                                .find((e) => e.navKey === currentTab)?.id));

                      return (
                        <button
                          key={entry.id}
                          ref={(el) => {
                            sidebarItemRefs.current[entry.id] = el;
                          }}
                          type="button"
                          onClick={() => handleEntryClick(entry)}
                          title={sidebarCollapsed ? entry.label : undefined}
                          aria-current={isActive ? 'page' : undefined}
                          className={`relative w-full flex items-center ${
                            sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-3'
                          } min-h-[44px] rounded-[var(--radius-control)] text-[14px] font-semibold transition-colors duration-150 cursor-pointer clinical-focus
                            ${
                              isActive
                                ? 'text-sidebar-ink'
                                : 'text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface/50'
                            }
                          `}
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <span
                              className={`shrink-0 ${
                                isActive ? 'text-accent' : 'text-sidebar-muted'
                              }`}
                            >
                              {entry.icon}
                            </span>
                            {!sidebarCollapsed && <span className="truncate">{entry.label}</span>}
                          </span>

                          {!sidebarCollapsed &&
                            entry.badgeCount !== undefined &&
                            entry.badgeCount > 0 && (
                              <span className="num-tabular text-[12px] font-bold px-2 py-0.5 rounded-[8px] bg-accent text-[#14323B]">
                                {entry.badgeCount}
                              </span>
                            )}
                          {sidebarCollapsed &&
                            entry.badgeCount !== undefined &&
                            entry.badgeCount > 0 && (
                              <span
                                aria-label={`${entry.badgeCount} تنبيهات`}
                                className="absolute top-2 left-2 w-2 h-2 rounded-full bg-accent"
                              />
                            )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Bottom Logout */}
        <div className="p-3 border-t border-sidebar-line shrink-0">
          <button
            type="button"
            onClick={logout}
            title={sidebarCollapsed ? AR_STRINGS.auth.logout : undefined}
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'justify-center' : 'justify-center gap-2'
            } min-h-[44px] px-3 rounded-[var(--radius-control)] text-[14px] font-semibold text-sidebar-ink bg-sidebar-surface/70 hover:bg-danger-solid hover:text-on-danger border border-sidebar-line clinical-press clinical-focus cursor-pointer`}
          >
            <LogOut className="w-5 h-5 shrink-0" strokeWidth={1.75} />
            {!sidebarCollapsed && <span>{AR_STRINGS.auth.logout}</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Header (< md) — Level 2 Glass */}
        <header className="md:hidden sticky top-0 z-[var(--z-sticky)] clinical-glass border-b border-line/70 shadow-[var(--shadow-level-2)] px-3 h-16 pt-safe flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setShowMobileDrawer(true)}
              aria-label="فتح القائمة الرئيسية"
              aria-expanded={showMobileDrawer}
              className="min-w-[44px] min-h-[44px] -mr-1 rounded-[var(--radius-control)] flex items-center justify-center text-ink hover:bg-surface-subtle clinical-focus cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" strokeWidth={1.75} />
            </button>
            <Logo size="sm" showWordmark={false} />
            <div className="min-w-0 overflow-hidden">
              <div className="text-[14px] font-bold text-ink truncate leading-tight">
                {office ? office.name : AR_STRINGS.app.title}
              </div>
              <div className="text-[12.5px] text-muted truncate leading-tight">
                {AR_STRINGS.roles[user.role]}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowCommandPalette(true)}
              aria-label="ابحث عن أي شيء"
              aria-expanded={showCommandPalette}
              data-testid="mobile-search-toggle"
              className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] flex items-center justify-center text-ink hover:bg-surface-subtle clinical-focus cursor-pointer"
            >
              <Search className="w-5 h-5" strokeWidth={1.75} />
            </button>
            {isMerchantSideUser(user) && (
              <button
                type="button"
                onClick={() => setShowAssistantPanel(true)}
                aria-label={AR_STRINGS.assistant.buttonLabel}
                data-testid="mobile-open-assistant-button"
                className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] flex items-center justify-center text-primary-strong hover:bg-primary-soft clinical-focus cursor-pointer"
              >
                <Bot className="w-5 h-5" strokeWidth={1.75} />
              </button>
            )}
            <div ref={mobileNotifRef} className="relative">
              <button
                type="button"
                onClick={() => setShowNotifPopover((v) => !v)}
                aria-label="التنبيهات والإشعارات"
                aria-expanded={showNotifPopover}
                className="relative min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] flex items-center justify-center text-ink hover:bg-surface-subtle clinical-focus cursor-pointer"
              >
                <Bell className="w-5 h-5" strokeWidth={1.75} />
                {unreadAlertsCount > 0 && (
                  <span
                    data-testid="mobile-unread-badge"
                    className="absolute top-1.5 left-1.5 min-w-[18px] h-[18px] px-1 rounded-[6px] bg-danger-solid text-on-danger text-[11px] font-bold num-tabular flex items-center justify-center"
                  >
                    {unreadAlertsCount}
                  </span>
                )}
              </button>

              {showNotifPopover && (
                <div className="absolute left-0 top-full mt-2 w-72 clinical-popover w1-popover-in overflow-hidden z-[var(--z-popover)]">
                  <div className="px-3.5 py-2.5 border-b border-line bg-surface-subtle flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-ink">
                      الإشعارات ({unreadAlertsCount})
                    </span>
                    {unreadAlertsCount > 0 && !isReadOnly && (
                      <button
                        type="button"
                        onClick={async () => {
                          await services.markAllNotificationsRead(user).catch(() => {});
                          refreshNotifications();
                        }}
                        className="text-[13px] font-semibold text-primary-strong hover:underline cursor-pointer"
                      >
                        تحديد كمقروء
                      </button>
                    )}
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-line">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-[14px] text-muted text-center">
                        لا توجد إشعارات حالياً
                      </div>
                    ) : (
                      notifications.slice(0, 6).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full text-right p-3 hover:bg-surface-subtle text-[14px] text-ink block cursor-pointer ${
                            !n.read ? 'bg-primary-soft/35 font-semibold' : ''
                          }`}
                        >
                          <span className="block leading-snug">{n.text}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Expandable Global Search Bar (< md) */}
        {showMobileSearch && (
          <div className="md:hidden bg-surface border-b border-line px-3 py-2.5 z-20 space-y-2">
            <div className="relative flex items-center">
              <Search
                className="w-5 h-5 text-muted absolute right-3 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن أي شيء..."
                aria-label="ابحث عن أي شيء في النظام"
                className="w-full pr-10 pl-9 bg-canvas border border-control-border rounded-[var(--radius-control)] text-[15px] text-ink placeholder:text-placeholder min-h-[44px] clinical-focus"
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults(null);
                  }}
                  aria-label="مسح البحث"
                  className="absolute left-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-muted cursor-pointer"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              )}
            </div>
            {searchResults && (
              <div className="clinical-dialog border border-line max-h-64 overflow-y-auto divide-y divide-line">
                {searchResults.products.slice(0, 3).map((p: any) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setShowMobileSearch(false);
                      handleGlobalSearchOpen('inventory');
                    }}
                    className="w-full text-right px-3 min-h-[44px] flex items-center justify-between text-[14px] hover:bg-surface-subtle cursor-pointer"
                  >
                    <span className="font-semibold text-ink truncate">{p.name}</span>
                    <span className="num-tabular text-primary-strong shrink-0">{p.stock} وحدة</span>
                  </button>
                ))}
                {searchResults.parties.slice(0, 3).map((pt: any) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => {
                      setShowMobileSearch(false);
                      handleGlobalSearchOpen('parties');
                    }}
                    className="w-full text-right px-3 min-h-[44px] flex items-center justify-between text-[14px] hover:bg-surface-subtle cursor-pointer"
                  >
                    <span className="font-semibold text-ink truncate">{pt.name}</span>
                    <MoneyText amount={pt.balance} size="sm" />
                  </button>
                ))}
                {searchResults.invoices.slice(0, 3).map((inv: any) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => {
                      setShowMobileSearch(false);
                      handleGlobalSearchOpen('invoices');
                    }}
                    className="w-full text-right px-3 min-h-[44px] flex items-center justify-between text-[14px] hover:bg-surface-subtle cursor-pointer"
                  >
                    <span className="num-tabular font-semibold text-ink truncate">
                      {inv.invoiceNumber} — {inv.partyName}
                    </span>
                    <MoneyText amount={inv.total} size="sm" />
                  </button>
                ))}
                {searchResults.products.length === 0 &&
                  searchResults.parties.length === 0 &&
                  searchResults.invoices.length === 0 && (
                    <div className="p-3 text-center text-[14px] text-muted">
                      لا توجد نتائج مطابقة للبحث
                    </div>
                  )}
              </div>
            )}
          </div>
        )}

        {/* Desktop Top Bar (md+) — Level 2 Glass */}
        <header className="hidden md:flex sticky top-0 z-[var(--z-sticky)] h-16 px-6 lg:px-8 clinical-glass border-b border-line/70 shadow-[var(--shadow-level-2)] items-center justify-between gap-4">
          {/* Global Search / Spotlight Command Palette Trigger */}
          <div ref={searchBoxRef} className="relative w-full max-w-md min-w-0">
            <div className="relative flex items-center">
              <Search
                className="w-5 h-5 text-muted absolute right-3 pointer-events-none"
                strokeWidth={1.75}
              />
              <input
                ref={searchInputRef}
                type="text"
                readOnly
                value={searchQuery}
                onClick={() => setShowCommandPalette(true)}
                onFocus={() => setShowCommandPalette(true)}
                placeholder="ابحث أو نفّذ أمراً... (مواد، عملاء، فواتير)"
                aria-label="فتح لوحة البحث والأوامر السريعة"
                data-testid="desktop-search-trigger"
                className="w-full pr-10 pl-16 bg-input-bg/75 hover:bg-surface-subtle border border-transparent rounded-[var(--radius-control)] text-[14px] text-ink placeholder:text-placeholder min-h-[44px] w1-input-focus cursor-pointer transition-colors duration-150"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults(null);
                    setShowSearchDropdown(false);
                  }}
                  aria-label="مسح البحث العام"
                  className="absolute left-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-muted hover:text-ink cursor-pointer hit-target-44"
                >
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </button>
              ) : (
                <kbd
                  dir="ltr"
                  className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[12px] font-medium text-muted bg-surface border border-line rounded-[6px] absolute left-2.5 pointer-events-none"
                >
                  Ctrl K
                </kbd>
              )}
            </div>

            {showSearchDropdown && searchResults && (
              <div className="absolute top-full mt-2 w-full clinical-dialog border border-line overflow-hidden z-50 divide-y divide-line">
                {searchResults.products.length > 0 && (
                  <div className="p-2">
                    <div className="px-2 py-1 text-[13px] font-semibold text-primary-strong bg-primary-soft rounded-[8px]">
                      المواد الطبية ({searchResults.products.length})
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {searchResults.products.slice(0, 4).map((p: any) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleGlobalSearchOpen('inventory')}
                          className="w-full text-right px-2.5 min-h-[44px] rounded-[var(--radius-control)] hover:bg-surface-subtle flex items-center justify-between gap-2 text-[14px] cursor-pointer"
                        >
                          <span className="font-semibold text-ink truncate">{p.name}</span>
                          <span className="num-tabular text-primary-strong shrink-0">
                            {p.stock} وحدة
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {searchResults.parties.length > 0 && (
                  <div className="p-2">
                    <div className="px-2 py-1 text-[13px] font-semibold text-primary-strong bg-primary-soft rounded-[8px]">
                      العملاء والموردون ({searchResults.parties.length})
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {searchResults.parties.slice(0, 4).map((pt: any) => (
                        <button
                          key={pt.id}
                          type="button"
                          onClick={() => handleGlobalSearchOpen('parties')}
                          className="w-full text-right px-2.5 min-h-[44px] rounded-[var(--radius-control)] hover:bg-surface-subtle flex items-center justify-between gap-2 text-[14px] cursor-pointer"
                        >
                          <span className="font-semibold text-ink truncate">{pt.name}</span>
                          <MoneyText amount={pt.balance} size="sm" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {searchResults.invoices.length > 0 && (
                  <div className="p-2">
                    <div className="px-2 py-1 text-[13px] font-semibold text-primary-strong bg-primary-soft rounded-[8px]">
                      الفواتير ({searchResults.invoices.length})
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {searchResults.invoices.slice(0, 4).map((inv: any) => (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => handleGlobalSearchOpen('invoices')}
                          className="w-full text-right px-2.5 min-h-[44px] rounded-[var(--radius-control)] hover:bg-surface-subtle flex items-center justify-between gap-2 text-[14px] cursor-pointer"
                        >
                          <span className="num-tabular font-semibold text-ink">
                            {inv.invoiceNumber} — {inv.partyName}
                          </span>
                          <MoneyText amount={inv.total} size="sm" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {searchResults.products.length === 0 &&
                  searchResults.parties.length === 0 &&
                  searchResults.invoices.length === 0 && (
                    <div className="p-4 text-center text-[14px] text-muted">
                      لا توجد نتائج مطابقة للبحث
                    </div>
                  )}
              </div>
            )}
          </div>

          {/* Left Controls: + جديد menu, Assistant, Mode Toggle, Notifications, User Menu */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Compact "+ جديد" Quick-Create Dropdown */}
            {quickActions.length > 0 && (
              <div ref={newMenuRef} className="relative">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setShowNewMenu((v) => !v)}
                  aria-expanded={showNewMenu}
                  aria-haspopup="menu"
                  data-testid="desktop-quick-new-btn"
                  leftIcon={<Plus className="w-4 h-4" strokeWidth={2} />}
                  rightIcon={<ChevronDown className="w-4 h-4" strokeWidth={1.75} />}
                >
                  جديد
                </Button>

                {showNewMenu && (
                  <div
                    role="menu"
                    aria-label="إنشاء سجل جديد"
                    className="absolute left-0 top-full mt-2 w-64 clinical-popover w1-popover-in py-1.5 z-[var(--z-popover)]"
                  >
                    {quickActions.slice(0, 6).map((act) => (
                      <button
                        key={act.key}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowNewMenu(false);
                          act.onSelect();
                        }}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] text-right hover:bg-surface-subtle transition-colors cursor-pointer clinical-focus"
                      >
                        <span className="w-8 h-8 rounded-[8px] bg-primary-soft text-primary-strong flex items-center justify-center shrink-0">
                          {act.icon}
                        </span>
                        <div className="min-w-0">
                          <span className="block text-[14px] font-semibold text-ink truncate">
                            {act.label}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Inline بسيط / محاسب Switch (hidden below lg to keep tablet bar roomy) */}
            <div
              className="hidden xl:grid grid-cols-2 p-0.5 rounded-[var(--radius-control)] bg-surface-subtle border border-line"
              role="group"
              aria-label="وضع العرض"
            >
              <button
                type="button"
                aria-pressed={uiMode === 'simple'}
                onClick={() => setUiMode('simple')}
                className={`min-h-[38px] px-3 rounded-[8px] text-[13px] font-semibold transition-colors cursor-pointer clinical-focus ${
                  uiMode === 'simple'
                    ? 'bg-surface text-primary-strong shadow-[var(--shadow-card)]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                بسيط
              </button>
              <button
                type="button"
                aria-pressed={uiMode === 'accountant'}
                onClick={() => setUiMode('accountant')}
                className={`min-h-[38px] px-3 rounded-[8px] text-[13px] font-semibold transition-colors cursor-pointer clinical-focus ${
                  uiMode === 'accountant'
                    ? 'bg-surface text-primary-strong shadow-[var(--shadow-card)]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                محاسب
              </button>
            </div>

            {isMerchantSideUser(user) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowAssistantPanel(true)}
                data-testid="desktop-open-assistant-button"
                leftIcon={<Bot className="w-5 h-5 text-primary" strokeWidth={1.75} />}
              >
                <span className="hidden lg:inline">{AR_STRINGS.assistant.buttonLabel}</span>
              </Button>
            )}

            {/* Notification Bell + Popover (Visible for EVERY role) */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => setShowNotifPopover((v) => !v)}
                aria-label="مركز التنبيهات"
                aria-expanded={showNotifPopover}
                data-testid="desktop-notif-bell"
                className="relative min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] border border-control-border bg-surface hover:bg-surface-subtle flex items-center justify-center text-ink clinical-press clinical-focus cursor-pointer"
              >
                <Bell className="w-5 h-5" strokeWidth={1.75} />
                {unreadAlertsCount > 0 && (
                  <span
                    data-testid="desktop-unread-badge"
                    className="absolute -top-1.5 -left-1.5 min-w-[20px] h-[20px] px-1 rounded-[6px] bg-danger-solid text-on-danger text-[12px] font-bold num-tabular flex items-center justify-center"
                  >
                    {unreadAlertsCount}
                  </span>
                )}
              </button>

              {showNotifPopover && (
                <div className="absolute left-0 top-full mt-2 w-80 clinical-popover w1-popover-in overflow-hidden z-[var(--z-popover)]">
                  <div className="px-4 py-3 border-b border-line bg-surface-subtle flex items-center justify-between gap-2">
                    <span className="text-[15px] font-semibold text-ink">
                      الإشعارات ({unreadAlertsCount})
                    </span>
                    <div className="flex items-center gap-2">
                      {unreadAlertsCount > 0 && !isReadOnly && (
                        <button
                          type="button"
                          onClick={async () => {
                            await services.markAllNotificationsRead(user).catch(() => {});
                            refreshNotifications();
                          }}
                          className="text-[13px] font-semibold text-muted hover:text-ink cursor-pointer"
                        >
                          تحديد كمقروء
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setShowNotifPopover(false);
                          if (allowedKeys.has('merchants_admin')) {
                            onNavigate('merchants_admin');
                          } else if (allowedKeys.has('inventory')) {
                            navigateWithIntent('inventory', { subTab: 'alerts' });
                          } else if (allowedKeys.has('market')) {
                            onNavigate('market');
                          }
                        }}
                        className="text-[14px] font-semibold text-primary-strong hover:underline cursor-pointer"
                      >
                        عرض الكل
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-line">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-[14px] text-muted text-center">
                        لا توجد تنبيهات نشطة حالياً
                      </div>
                    ) : (
                      notifications.slice(0, 6).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full text-right p-3.5 hover:bg-surface-subtle text-[14px] text-ink block cursor-pointer ${
                            !n.read ? 'bg-primary-soft/35 font-semibold' : ''
                          }`}
                        >
                          <span className="block leading-snug">{n.text}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Office + User Menu (with Theme Switcher + Mode Toggle) */}
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowUserMenu((v) => !v)}
                aria-expanded={showUserMenu}
                className="flex items-center gap-2.5 px-3 min-h-[44px] rounded-[var(--radius-control)] border border-control-border bg-surface hover:bg-surface-subtle clinical-press clinical-focus cursor-pointer"
              >
                <div className="text-right">
                  <div className="text-[14px] font-semibold text-ink leading-tight max-w-[180px] truncate">
                    {office ? office.name : user.name}
                  </div>
                  <div className="text-[13px] text-muted leading-tight">
                    {AR_STRINGS.roles[user.role]}
                  </div>
                </div>
                <ChevronDown className="w-4 h-4 text-muted shrink-0" strokeWidth={1.75} />
              </button>

              {showUserMenu && (
                <div className="absolute left-0 top-full mt-2 w-72 clinical-popover w1-popover-in py-2 z-[var(--z-popover)]">
                  <div className="px-4 py-2.5 border-b border-line space-y-1">
                    <div className="text-[15px] font-semibold text-ink">{user.name}</div>
                    <StatusBadge variant="teal" size="sm">
                      {AR_STRINGS.roles[user.role]}
                    </StatusBadge>
                  </div>

                  {/* Two-Mode Toggle: بسيط vs محاسب */}
                  <div className="px-4 py-2.5 border-b border-line space-y-1.5">
                    <div className="text-[13px] font-semibold text-muted">
                      وضع العرض في الواجهة
                    </div>
                    <div
                      className="grid grid-cols-2 gap-1 p-1 rounded-[var(--radius-control)] bg-surface-subtle border border-line"
                      role="group"
                      aria-label="تبديل وضع العرض"
                    >
                      <button
                        type="button"
                        data-testid="ui-mode-simple-btn"
                        aria-pressed={uiMode === 'simple'}
                        onClick={() => setUiMode('simple')}
                        className={`min-h-[38px] rounded-[8px] text-[13px] font-bold transition-colors cursor-pointer clinical-focus ${
                          uiMode === 'simple'
                            ? 'bg-primary text-on-primary'
                            : 'text-ink hover:bg-surface'
                        }`}
                      >
                        بسيط
                      </button>
                      <button
                        type="button"
                        data-testid="ui-mode-accountant-btn"
                        aria-pressed={uiMode === 'accountant'}
                        onClick={() => setUiMode('accountant')}
                        className={`min-h-[38px] rounded-[8px] text-[13px] font-bold transition-colors cursor-pointer clinical-focus ${
                          uiMode === 'accountant'
                            ? 'bg-primary text-on-primary'
                            : 'text-ink hover:bg-surface'
                        }`}
                      >
                        محاسب
                      </button>
                    </div>
                    <p className="text-[12px] text-muted leading-snug">
                      {uiMode === 'simple'
                        ? 'كلمات واضحة بدون مدين ودائن'
                        : 'يعرض الحسابات والمدين والدائن والقيود'}
                    </p>
                  </div>

                  {/* Theme Switcher: فاتح / داكن / تلقائي */}
                  <div className="px-4 py-2.5 border-b border-line space-y-1.5">
                    <div className="text-[13px] font-semibold text-muted">مظهر التطبيق</div>
                    <div
                      className="grid grid-cols-3 gap-1 p-1 rounded-[var(--radius-control)] bg-surface-subtle border border-line"
                      role="group"
                      aria-label="تبديل مظهر التطبيق"
                    >
                      {THEME_OPTIONS.map((opt) => {
                        const active = themePreference === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`theme-option-${opt.value}`}
                            aria-pressed={active}
                            onClick={() => setThemePreference(opt.value)}
                            className={`min-h-[38px] rounded-[8px] text-[13px] font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer clinical-focus ${
                              active
                                ? 'bg-primary text-on-primary'
                                : 'text-ink hover:bg-surface'
                            }`}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* In-App Reduced Motion Toggle ("تقليل الحركة", remembered per user) */}
                  <div className="px-4 py-2 border-b border-line">
                    <Switch
                      checked={userReducedMotion}
                      onChange={setUserReducedMotion}
                      label="تقليل الحركة"
                      description="استبدال الحركات بانتقال شفاف هادئ"
                      testId="reduced-motion-switch"
                    />
                  </div>

                  {allowedKeys.has('settings') && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        onNavigate('settings');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 min-h-[44px] text-[14px] font-semibold text-ink hover:bg-surface-subtle cursor-pointer"
                    >
                      <Settings className="w-5 h-5 text-muted" strokeWidth={1.75} />
                      <span>{AR_STRINGS.nav.settings}</span>
                    </button>
                  )}

                  {APP_CONFIG.demoMode && allowedKeys.has('self_test') && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowUserMenu(false);
                        onNavigate('self_test');
                      }}
                      className="w-full flex items-center gap-2.5 px-4 min-h-[44px] text-[14px] font-semibold text-ink hover:bg-surface-subtle cursor-pointer"
                    >
                      <ShieldCheck className="w-5 h-5 text-muted" strokeWidth={1.75} />
                      <span>{AR_STRINGS.nav.self_test}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      logout();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 min-h-[44px] text-[14px] font-semibold text-danger-ink hover:bg-danger-bg cursor-pointer border-t border-line mt-1"
                  >
                    <LogOut className="w-5 h-5" strokeWidth={1.75} />
                    <span>{AR_STRINGS.auth.logout}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Offline / Pending Sync / Conflict Status Banners */}
        {(!isOnline || pendingCount > 0 || conflictCount > 0) && (
          <div className="px-4 pt-3 sm:px-6 lg:px-8 max-w-7xl w-full mx-auto space-y-2">
            {!isOnline && (
              <div
                role="status"
                data-testid="offline-status-banner"
                className="p-3.5 rounded-[var(--radius-control)] bg-warning-bg border border-warning-border text-warning-ink flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start sm:items-center gap-2.5">
                  <WifiOff className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
                  <div className="text-[14px]">
                    <span className="font-bold">{AR_STRINGS.offline.offlineBannerTitle}</span>
                    <span className="mx-1.5">—</span>
                    <span>{AR_STRINGS.offline.offlineBannerDesc}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <StatusBadge variant="warning" size="sm">
                    {AR_STRINGS.offline.pendingCounterLabel}{' '}
                    <span data-testid="offline-pending-count" className="num-tabular font-bold">
                      {pendingCount}
                    </span>
                  </StatusBadge>
                </div>
              </div>
            )}

            {isOnline && pendingCount > 0 && (
              <div
                role="status"
                data-testid="pending-sync-banner"
                className="p-3.5 rounded-[var(--radius-control)] bg-primary-soft border border-primary/40 text-primary-strong flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 text-[14px]">
                  <CloudUpload className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                  <span>
                    <strong>{AR_STRINGS.offline.pendingSyncBannerTitle}</strong> ·{' '}
                    <span className="num-tabular font-bold" data-testid="offline-pending-count">
                      {pendingCount}
                    </span>
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={isSyncing}
                  onClick={() => syncNow(false)}
                  leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.75} />}
                >
                  {isSyncing ? AR_STRINGS.offline.syncingLabel : AR_STRINGS.offline.syncNowButton}
                </Button>
              </div>
            )}

            {conflictCount > 0 && (
              <div
                role="alert"
                data-testid="offline-conflict-banner"
                className="p-3.5 rounded-[var(--radius-control)] bg-danger-bg border border-danger-border text-danger-ink flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 text-[14px] font-semibold">
                  <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                  <span>
                    تعارض في المزامنة: توجد{' '}
                    <span className="num-tabular font-bold" data-testid="offline-conflict-count">
                      {conflictCount}
                    </span>{' '}
                    عملية تتطلب مراجعتك (لم يتم الكتابة فوق المخزون).
                  </span>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setShowConflictsModal(true)}
                >
                  {AR_STRINGS.offline.reviewConflictsButton}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8 pb-24 md:pb-8 max-w-7xl w-full mx-auto min-w-0">
          {!isOnline && currentTab !== 'pos' && currentTab !== 'inventory' && currentTab !== 'self_test' ? (
            <OfflineScreen
              role={user.role}
              pendingCount={pendingCount}
              onNavigate={onNavigate}
              onRetryConnection={() => syncNow(false)}
            />
          ) : (
            children
          )}
        </main>
      </div>

      {/* Mobile Bottom Bar (< md): Level 2 Glass — 4 Role-Specific Destinations ending with "المزيد" */}
      <nav
        aria-label="شريط التنقل السريع للهاتف"
        className={`md:hidden fixed bottom-0 inset-x-0 z-[var(--z-sticky)] clinical-glass border-t border-line/70 shadow-[var(--shadow-level-2)] px-1 pb-safe min-h-[64px] grid items-center ${
          mobileBarItems.length === 3 ? 'grid-cols-3' : 'grid-cols-4'
        }`}
      >
        {mobileBarItems.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={item.onClick}
            aria-current={item.active && !item.isMore ? 'page' : undefined}
            aria-expanded={item.isMore ? showMobileDrawer : undefined}
            data-testid={`mobile-nav-${item.key}`}
            className={`relative flex flex-col items-center justify-center min-h-[44px] py-1.5 px-1 rounded-[var(--radius-control)] cursor-pointer clinical-focus ${
              item.active ? 'text-primary-strong font-bold' : 'text-muted font-medium'
            }`}
          >
            {item.active && (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-5 h-0.5 rounded-full bg-primary"
              />
            )}
            {item.icon}
            <span className="text-[12px] truncate max-w-full mt-0.5">{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Mobile Quick Actions Glass Bottom Sheet with drag-to-dismiss */}
      {showQuickSheet && (
        <div
          className="md:hidden fixed inset-0 z-[var(--z-sheet)] flex items-end bg-overlay w1-backdrop-in"
          dir="rtl"
          lang="ar"
        >
          <div
            className="fixed inset-0"
            onClick={() => setShowQuickSheet(false)}
            aria-hidden="true"
          />
          <div
            ref={quickSheetRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="لوحة الإجراءات السريعة"
            style={
              quickSheetDragY > 0
                ? { transform: `translate3d(0, ${quickSheetDragY}px, 0)`, transition: 'none' }
                : undefined
            }
            className="relative z-10 w-full clinical-glass rounded-t-[var(--radius-sheet)] border-t border-line/70 shadow-[var(--shadow-level-4)] px-5 pb-5 pt-2 pb-safe space-y-3 outline-none max-h-[82vh] overflow-y-auto w1-sheet-in"
          >
            {/* Drag-to-dismiss handle */}
            <div
              onPointerDown={(e) => {
                quickSheetDragStartRef.current = e.clientY;
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (quickSheetDragStartRef.current === null) return;
                setQuickSheetDragY(Math.max(0, e.clientY - quickSheetDragStartRef.current));
              }}
              onPointerUp={(e) => {
                if (quickSheetDragStartRef.current === null) return;
                const dy = Math.max(0, e.clientY - quickSheetDragStartRef.current);
                quickSheetDragStartRef.current = null;
                setQuickSheetDragY(0);
                if (dy > 85) setShowQuickSheet(false);
              }}
              onPointerCancel={() => {
                quickSheetDragStartRef.current = null;
                setQuickSheetDragY(0);
              }}
              aria-hidden="true"
              className="flex justify-center pt-1 pb-2 touch-none cursor-grab active:cursor-grabbing"
            >
              <span className="w-10 h-1 rounded-full bg-control-border/60" />
            </div>

            <div className="flex items-center justify-between pb-2 border-b border-line">
              <h2 className="clinical-heading-3">إجراء سريع جديد</h2>
              <button
                type="button"
                aria-label="رجوع"
                onClick={() => setShowQuickSheet(false)}
                className="min-w-[44px] min-h-[44px] px-2.5 rounded-[var(--radius-control)] text-ink hover:bg-surface-subtle inline-flex items-center gap-1 text-[14px] font-semibold clinical-focus cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
                <span>رجوع</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {quickActions.map((act) => (
                <button
                  key={act.key}
                  type="button"
                  onClick={() => {
                    setShowQuickSheet(false);
                    act.onSelect();
                  }}
                  className="w-full flex items-center gap-3.5 p-3.5 min-h-[52px] rounded-[var(--radius-control)] border border-line bg-surface hover:bg-primary-soft/50 text-right clinical-press clinical-focus cursor-pointer"
                >
                  <span className="w-10 h-10 rounded-[var(--radius-control)] bg-primary-soft text-primary-strong flex items-center justify-center shrink-0">
                    {act.icon}
                  </span>
                  <div className="min-w-0">
                    <span className="block text-[15px] font-semibold text-ink">
                      {act.label}
                    </span>
                    <span className="block text-[13px] text-muted truncate">
                      {act.description}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Full Navigation Drawer (< md, dark sidebar identity) */}
      {showMobileDrawer && (
        <div
          className="md:hidden fixed inset-0 z-[var(--z-sheet)] flex bg-overlay w1-backdrop-in"
          dir="rtl"
          lang="ar"
        >
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="القائمة الرئيسية"
            className="relative z-10 w-72 max-w-[85vw] h-full bg-sidebar text-sidebar-ink border-l border-sidebar-line flex flex-col outline-none shadow-[var(--shadow-level-4)] w1-drawer-in-start"
          >
            <div className="h-16 px-4 border-b border-sidebar-line flex items-center justify-between gap-2 shrink-0">
              <Logo
                size="sm"
                tone="inverted"
                subtitle={office ? office.city : AR_STRINGS.app.country}
                className="flex-1 min-w-0"
              />
              <button
                type="button"
                aria-label="رجوع"
                onClick={() => setShowMobileDrawer(false)}
                className="min-w-[44px] min-h-[44px] rounded-[var(--radius-control)] text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface flex items-center justify-center clinical-focus cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="px-4 py-3 border-b border-sidebar-line space-y-2.5 bg-sidebar-surface/40 shrink-0">
              <div className="space-y-1.5">
                <div className="text-[13px] font-semibold text-sidebar-muted">
                  وضع العرض:{' '}
                  <span className="text-sidebar-ink">
                    {uiMode === 'simple' ? 'بسيط' : 'محاسب'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-[var(--radius-control)] bg-sidebar border border-sidebar-line">
                  <button
                    type="button"
                    aria-pressed={uiMode === 'simple'}
                    onClick={() => setUiMode('simple')}
                    className={`min-h-[38px] rounded-[8px] text-[13px] font-bold cursor-pointer clinical-focus ${
                      uiMode === 'simple'
                        ? 'bg-primary text-on-primary'
                        : 'text-sidebar-muted hover:text-sidebar-ink'
                    }`}
                  >
                    بسيط
                  </button>
                  <button
                    type="button"
                    aria-pressed={uiMode === 'accountant'}
                    onClick={() => setUiMode('accountant')}
                    className={`min-h-[38px] rounded-[8px] text-[13px] font-bold cursor-pointer clinical-focus ${
                      uiMode === 'accountant'
                        ? 'bg-primary text-on-primary'
                        : 'text-sidebar-muted hover:text-sidebar-ink'
                    }`}
                  >
                    محاسب
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[13px] font-semibold text-sidebar-muted">مظهر التطبيق</div>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-[var(--radius-control)] bg-sidebar border border-sidebar-line">
                  {THEME_OPTIONS.map((opt) => {
                    const active = themePreference === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setThemePreference(opt.value)}
                        className={`min-h-[38px] rounded-[8px] text-[12px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer clinical-focus ${
                          active
                            ? 'bg-primary text-on-primary'
                            : 'text-sidebar-muted hover:text-sidebar-ink'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <nav
              className="flex-1 overflow-y-auto px-3 py-4 space-y-4"
              aria-label="التنقل الرئيسي للهاتف"
            >
              {quickActions.length > 0 && (
                <div className="space-y-1.5 pb-3 border-b border-sidebar-line">
                  <div className="px-3 text-[12px] font-semibold text-sidebar-muted">
                    إجراء سريع
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-2">
                    {quickActions.slice(0, 4).map((act) => (
                      <button
                        key={act.key}
                        type="button"
                        onClick={() => {
                          setShowMobileDrawer(false);
                          act.onSelect();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-[var(--radius-control)] bg-primary text-on-primary text-[13px] font-semibold clinical-press cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {sidebarGroups.map((group) => (
                <div key={group.id} className="space-y-1">
                  <div className="px-3 pb-1 text-[13px] font-semibold text-sidebar-muted">
                    {group.label}
                  </div>
                  {group.entries.map((entry) => {
                    const isActive = currentTab === entry.navKey && activeEntryId === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => {
                          setShowMobileDrawer(false);
                          handleEntryClick(entry);
                        }}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative w-full flex items-center justify-between px-3 min-h-[44px] rounded-[var(--radius-control)] text-[14.5px] font-semibold transition-colors duration-150 cursor-pointer clinical-focus ${
                          isActive
                            ? 'bg-sidebar-surface text-sidebar-ink'
                            : 'text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-surface/60'
                        }`}
                      >
                        {isActive && (
                          <span
                            aria-hidden="true"
                            className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-accent"
                          />
                        )}
                        <span className="flex items-center gap-3 min-w-0">
                          <span className={`shrink-0 ${isActive ? 'text-accent' : 'text-sidebar-muted'}`}>
                            {entry.icon}
                          </span>
                          <span className="truncate">{entry.label}</span>
                        </span>
                        {entry.badgeCount !== undefined && entry.badgeCount > 0 && (
                          <span className="num-tabular text-[12px] font-bold px-2 py-0.5 rounded-[8px] bg-accent text-[#14323B]">
                            {entry.badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="p-3 pb-safe border-t border-sidebar-line shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowMobileDrawer(false);
                  logout();
                }}
                className="w-full flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-[var(--radius-control)] text-[14px] font-semibold text-sidebar-ink bg-sidebar-surface/70 hover:bg-danger-solid hover:text-on-danger border border-sidebar-line clinical-press clinical-focus cursor-pointer"
              >
                <LogOut className="w-5 h-5 shrink-0" strokeWidth={1.75} />
                <span>{AR_STRINGS.auth.logout}</span>
              </button>
            </div>
          </div>
          <div
            className="flex-1"
            onClick={() => setShowMobileDrawer(false)}
            aria-hidden="true"
          />
        </div>
      )}

      <OfflineConflictsModal
        isOpen={showConflictsModal}
        onClose={() => setShowConflictsModal(false)}
      />

      <AssistantPanel
        isOpen={showAssistantPanel}
        onClose={() => setShowAssistantPanel(false)}
      />

      {showCommandPalette && (
        <React.Suspense fallback={null}>
          <CommandPalette
            isOpen={showCommandPalette}
            onClose={() => setShowCommandPalette(false)}
            user={user}
            quickActions={quickActions}
            onNavigate={onNavigate}
            onNavigateWithIntent={(tab, intent) => navigateWithIntent(tab, intent as any)}
          />
        </React.Suspense>
      )}
    </div>
  );
};
