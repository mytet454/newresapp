/**
 * src/domain/types.ts
 * Pure business logic and domain entities for "سوق المستلزمات الطبية" (Iraq).
 * No React and no storage inside.
 */

import { APP_CONFIG } from '../config/appConfig';

export type UserRole =
  | 'owner'
  | 'accountant'
  | 'external_accountant'
  | 'warehouse_keeper'
  | 'cashier'
  | 'customer'
  | 'platform_admin';

export type MerchantStatus = 'pending' | 'approved' | 'rejected';

export interface Office {
  id: string;
  name: string;
  city: string;
  phone: string;
  status: MerchantStatus;
  licenseFile?: string;
  licenseFileId?: string;
  licenseFileType?: string;
  licenseFileSize?: number;
  licenseUploadedAt?: string;
  licenseDataUrl?: string;
  rejectionReason?: string;
  invoiceHeader?: string;
  invoiceFooter?: string;
  nearExpiryDays: number;
  defaultReorderLevel: number;
  allowNegativeStock: boolean;
  sessionTimeoutMinutes?: number; // Configurable idle timeout in minutes (5..120, default 30)
  suspiciousRules?: SuspiciousActivitySettings;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  phone: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  officeId: string | null; // null for Customer and Platform Admin
  failedAttempts: number;
  lockedUntil: string | null;
  twoStepEnabled: boolean;
  twoStepCode?: string;
  active: boolean;
  expiresAt?: string | null; // Optional YYYY-MM-DD or ISO expiry date (used for external_accountant)
  lastActiveAt?: string;
  failedLoginTimestamps?: string[];
}

export interface Warehouse {
  id: string;
  officeId: string;
  name: string;
  city: string;
  isDefault?: boolean;
}

export interface Product {
  id: string;
  officeId: string;
  name: string;
  unit: string;
  purchasePrice: number; // IQD integer
  salePrice: number;     // IQD integer
  reorderLevel: number;
  avgCost: number;       // IQD integer WAC
  active: boolean;
}

export interface Batch {
  id: string;
  productId: string;
  warehouseId: string;
  lotNumber: string;
  expiryDate: string; // ISO or YYYY-MM-DD
}

export interface ProductStockInfo extends Product {
  quantityOnHand: number;
  inTransitQuantity?: number;
  batches: Array<Batch & { quantityOnHand: number; daysToExpiry: number }>;
  isLowStock: boolean;
  isNearExpiry: boolean;
}

export type MovementType = 'purchase' | 'sale' | 'return' | 'adjustment' | 'transfer' | 'count';

export interface StockMovement {
  id: string;
  officeId: string;
  type: MovementType;
  productId: string;
  batchId: string;
  warehouseId: string;
  quantity: number; // + or -
  refType: string;
  refId: string;
  date: string;
  userId: string;
}

export type PartyKind = 'customer' | 'supplier';

export interface Party {
  id: string;
  officeId: string;
  kind: PartyKind;
  name: string;
  phone: string;
  city: string;
  openingBalance: number;
  linkedUserId?: string | null;
}

export type InvoiceKind = 'sale' | 'purchase';
export type InvoiceStatus = 'posted' | 'void';

export interface InvoiceLine {
  productId: string;
  batchId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
}

export interface Invoice {
  id: string;
  officeId: string;
  kind: InvoiceKind;
  number: string; // sequential per office e.g. INV-2026-000001
  date: string;
  partyId: string;
  lines: InvoiceLine[];
  discount: number;
  total: number;
  paid: number;
  paymentMethod: 'cash' | 'transfer' | 'credit';
  status: InvoiceStatus;
  notes?: string;
  userId: string;
  createdByName?: string;
  qrToken?: string;
  clientOpId?: string;
  voidReason?: string;
  voidedAt?: string;
}

export interface Payment {
  id: string;
  officeId: string;
  partyId: string;
  invoiceId?: string;
  direction: 'in' | 'out';
  amount: number;
  method: 'cash' | 'transfer';
  date: string;
  memo?: string;
  clientOpId?: string;
}

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface Account {
  id: string;
  officeId: string;
  code: string;
  name: string;
  type: AccountType;
}

export interface JournalLine {
  accountId: string;
  debit: number;
  credit: number;
}

export interface JournalEntry {
  id: string;
  officeId: string;
  date: string;
  memo: string;
  refType: string;
  refId: string;
  reversalOf?: string;
  lines: JournalLine[];
}

export interface Expense {
  id: string;
  officeId: string;
  category: string;
  amount: number;
  date: string;
  paidFrom: string;
  memo?: string;
  clientOpId?: string;
}

export interface Notification {
  id: string;
  userId: string;
  kind: 'alert' | 'info' | 'system';
  text: string;
  read: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  officeId: string;
  userId: string;
  userName?: string;
  action: string;
  entity: string;
  entityId: string;
  before?: any;
  after?: any;
  at: string;
}

export interface Period {
  id: string;
  officeId: string;
  closedUntil: string;
}

// ==========================================
// Step 10: Closing, External Accountant, QR Verification & Reports
// ==========================================
export type ClosingKind = 'month' | 'year';

export interface ClosingReportSnapshot {
  periodStart: string;
  periodEnd: string;
  salesRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  cashAndBankBalance: number;
  receivablesBalance: number;
  inventoryBalance: number;
  payablesBalance: number;
  postedInvoicesCount: number;
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
}

export interface ClosingRecord {
  id: string;
  officeId: string;
  kind: ClosingKind;
  periodKey: string; // YYYY-MM or YYYY
  periodStart: string; // YYYY-MM-DD
  periodEnd: string; // YYYY-MM-DD (becomes closedUntil)
  closedAt: string;
  closedByUserId: string;
  closedByName: string;
  notes?: string;
  report: ClosingReportSnapshot;
}

export interface PublicInvoiceVerification {
  invoiceNumber: string;
  date: string;
  total: number;
  officeName: string;
}

// ==========================================
// Step 6: The Market (Requests & Offers)
// ==========================================
export type PurchaseRequestStatus = 'open' | 'offered' | 'accepted' | 'cancelled';

export interface RequestMatch {
  officeId: string;
  officeName: string;
  officeCity: string;
  productId?: string;
  productName?: string;
  unitPrice?: number;
  availableStock?: number;
  score: number;
  reasonAr: string;
}

export interface PurchaseRequest {
  id: string;
  customerUserId: string;
  customerName: string;
  customerPhone: string;
  productName: string;
  quantity: number;
  targetPrice: number; // IQD unit price
  deliveryCity: string;
  deadline: string; // YYYY-MM-DD
  notes?: string;
  status: PurchaseRequestStatus;
  matches: RequestMatch[];
  acceptedOfferId?: string;
  acceptedOfficeId?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  createdAt: string;
}

export type OfferStatus = 'pending' | 'accepted' | 'rejected' | 'expired';

export interface Offer {
  id: string;
  requestId: string;
  officeId: string;
  officeName: string;
  officeCity: string;
  productId?: string;
  productName?: string;
  price: number; // IQD unit price
  availableQuantity: number;
  deliveryTime: string;
  validity: string; // YYYY-MM-DD
  notes?: string;
  status: OfferStatus;
  createdByUserId: string;
  createdAt: string;
}

export interface GeneralOffer {
  id: string;
  officeId: string;
  officeName: string;
  officeCity: string;
  productId?: string;
  productName: string;
  unit?: string;
  price: number;
  quantity: number;
  validity: string; // YYYY-MM-DD
  notes?: string;
  active: boolean;
  createdByUserId: string;
  createdAt: string;
}

// ==========================================
// Step 7: Market Orders, Chat, Favorites, Complaints
// ==========================================
export type MarketOrderStatus = 'confirmed' | 'preparing' | 'shipped' | 'delivered';

export interface OrderStatusChange {
  status: MarketOrderStatus;
  changedAt: string;
  changedByUserId: string;
  changedByName: string;
  note?: string;
}

export interface MarketOrder {
  id: string;
  orderNumber: string;
  requestId: string;
  offerId: string;
  invoiceId: string;
  invoiceNumber: string;
  customerUserId: string;
  customerName: string;
  customerPhone: string;
  officeId: string;
  officeName: string;
  officeCity: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  total: number;
  deliveryCity: string;
  status: MarketOrderStatus;
  statusHistory: OrderStatusChange[];
  createdAt: string;
  updatedAt: string;
}

export type ChatThreadType = 'request' | 'order';

export interface MarketChatMessage {
  id: string;
  threadType: ChatThreadType;
  threadId: string; // requestId or orderId
  requestId: string;
  orderId?: string;
  customerUserId: string;
  officeId: string;
  senderUserId: string;
  senderName: string;
  senderRole: 'customer' | 'merchant';
  body: string;
  createdAt: string;
}

export type MarketFavoriteKind = 'product' | 'merchant';

export interface MarketFavorite {
  id: string;
  customerUserId: string;
  kind: MarketFavoriteKind;
  officeId: string;
  officeName: string;
  officeCity: string;
  productId?: string;
  productName?: string;
  unitPrice?: number;
  unit?: string;
  createdAt: string;
}

export type ComplaintStatus = 'open' | 'in_review' | 'resolved' | 'customer_confirmed';

export interface ComplaintHistoryItem {
  status: ComplaintStatus;
  changedAt: string;
  actorUserId: string;
  actorName: string;
  note?: string;
}

export interface OrderComplaint {
  id: string;
  orderId: string;
  orderNumber: string;
  requestId: string;
  customerUserId: string;
  customerName: string;
  officeId: string;
  officeName: string;
  reason: string;
  description: string;
  merchantReply?: string;
  status: ComplaintStatus;
  history: ComplaintHistoryItem[];
  createdAt: string;
  updatedAt: string;
}

// ==========================================
// Step 8: Advanced Accounting Part 1 (Quotations & Returns)
// ==========================================
export type QuotationStatus = 'draft' | 'sent' | 'converted' | 'expired';

export interface QuotationLine {
  productId: string;
  productName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
}

export interface Quotation {
  id: string;
  officeId: string;
  number: string; // QUO-2026-000001
  date: string;
  validUntil: string; // YYYY-MM-DD
  partyId: string;
  lines: QuotationLine[];
  discount: number;
  subtotal: number;
  total: number;
  status: QuotationStatus;
  notes?: string;
  convertedInvoiceId?: string;
  convertedInvoiceNumber?: string;
  convertedAt?: string;
  userId: string;
  createdAt: string;
}

export type ReturnKind = 'sale_return' | 'purchase_return';

export interface ReturnLine {
  productId: string;
  batchId: string;
  warehouseId: string;
  quantity: number;
  unitPrice: number;
  total: number;
  costUnitPrice?: number;
}

export interface ReturnNote {
  id: string;
  officeId: string;
  kind: ReturnKind;
  number: string; // RET-S-2026-000001 or RET-P-2026-000001
  date: string;
  originalInvoiceId: string;
  originalInvoiceNumber: string;
  partyId: string;
  refundMethod: 'credit' | 'cash' | 'transfer';
  lines: ReturnLine[];
  total: number;
  reason: string;
  status: 'posted';
  userId: string;
  clientOpId?: string;
  createdAt: string;
}

// ==========================================
// Step 9: Advanced Accounting Part 2
// (Supplier Dues, Installments NO CHEQUES, Recurring Expenses, Payroll)
// ==========================================
export type SupplierDueStatus = 'upcoming' | 'due_soon' | 'overdue' | 'paid';

export interface SupplierDue {
  id: string;
  officeId: string;
  partyId: string;
  partyName?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  description: string;
  totalAmount: number;
  paidAmount: number;
  dueDate: string; // YYYY-MM-DD
  status: SupplierDueStatus;
  createdByUserId: string;
  createdAt: string;
}

export type InstallmentStatus = 'pending' | 'partial' | 'paid' | 'overdue';

export interface InstallmentItem {
  id: string;
  index: number; // 1..N
  dueDate: string; // YYYY-MM-DD
  amount: number;
  paidAmount: number;
  status: InstallmentStatus;
  paidAt?: string;
}

export interface InstallmentPlan {
  id: string;
  officeId: string;
  invoiceId: string;
  invoiceNumber: string;
  partyId: string;
  partyName: string;
  totalInvoiceAmount: number;
  downPayment: number;
  financedAmount: number;
  paidAmount: number; // installments paid (excluding downPayment)
  remainingBalance: number;
  chequesAllowed: false; // Strictly NO cheques
  items: InstallmentItem[];
  notes?: string;
  createdByUserId: string;
  createdAt: string;
}

export type RecurringExpenseFrequency = 'monthly';

export interface RecurringExpense {
  id: string;
  officeId: string;
  title: string;
  category: string;
  accountCode: string; // e.g. '502', '503', '505'
  amount: number;
  paidFrom: 'cash' | 'bank';
  frequency: RecurringExpenseFrequency;
  dayOfMonth: number; // 1..28
  startMonth: string; // YYYY-MM
  lastPostedMonth?: string; // YYYY-MM
  postedMonths: string[]; // ['2026-02', ...] for strict idempotency
  active: boolean;
  memo?: string;
  createdByUserId: string;
  createdAt: string;
}

export interface EmployeePayrollProfile {
  id: string;
  officeId: string;
  userId?: string;
  employeeName: string;
  roleTitle: string;
  baseSalary: number;
  defaultAdvances: number;
  defaultDeductions: number;
  defaultBonuses: number;
  active: boolean;
  updatedAt: string;
}

export interface PayrollEmployeeLine {
  profileId: string;
  employeeName: string;
  roleTitle: string;
  baseSalary: number;
  bonuses: number;
  advances: number;
  deductions: number;
  netPay: number;
}

export interface PayrollRun {
  id: string;
  officeId: string;
  monthKey: string; // YYYY-MM
  date: string;
  paidFrom: '101' | '102';
  lines: PayrollEmployeeLine[];
  totalBaseSalary: number;
  totalBonuses: number;
  totalAdvances: number;
  totalDeductions: number;
  totalNetPay: number;
  journalEntryId: string;
  notes?: string;
  createdByUserId: string;
  createdAt: string;
}

// ==========================================
// Step 11: Advanced Inventory (Stock Counts, Transfers, Reorder Suggestions)
// ==========================================
export type StockCountStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

export interface StockCountLine {
  productId: string;
  productName: string;
  unit: string;
  batchId: string;
  lotNumber: string;
  expiryDate: string;
  recordedQuantity: number;
  countedQuantity: number;
  difference: number; // countedQuantity - recordedQuantity
  unitCost?: number; // stripped for warehouse_keeper
  differenceValue?: number; // signed IQD value; stripped for warehouse_keeper
}

export interface StockCount {
  id: string;
  officeId: string;
  number: string; // CNT-2026-000001
  warehouseId: string;
  warehouseName: string;
  date: string;
  lines: StockCountLine[];
  shortageUnits: number;
  surplusUnits: number;
  totalLossValue?: number; // stripped for warehouse_keeper
  totalGainValue?: number; // stripped for warehouse_keeper
  status: StockCountStatus;
  notes?: string;
  rejectionReason?: string;
  journalEntryId?: string;
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  submittedAt?: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  clientOpId?: string;
}

export type StockTransferStatus = 'in_transit' | 'received';

export interface StockTransferLine {
  productId: string;
  productName: string;
  unit: string;
  batchId: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
  destinationBatchId?: string;
}

export interface StockTransfer {
  id: string;
  officeId: string;
  number: string; // TRF-2026-000001
  date: string;
  fromWarehouseId: string;
  fromWarehouseName: string;
  toWarehouseId: string;
  toWarehouseName: string;
  lines: StockTransferLine[];
  totalQuantity: number;
  status: StockTransferStatus;
  notes?: string;
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
  receivedByUserId?: string;
  receivedByName?: string;
  receivedAt?: string;
}

export type ReorderUrgency = 'critical' | 'soon' | 'healthy';

export interface ReorderSuggestion {
  productId: string;
  productName: string;
  unit: string;
  currentStock: number;
  reorderLevel: number;
  soldQtyInWindow: number;
  lookbackDays: number;
  dailySalesRate: number; // units per day (rounded to 2 decimals)
  daysOfStockLeft: number | null; // null when dailySalesRate === 0 and currentStock > 0
  suggestedQuantity: number;
  urgency: ReorderUrgency;
  bestSupplierId?: string;
  bestSupplierName?: string;
  bestSupplierPhone?: string;
  bestRecentPrice?: number; // stripped for warehouse_keeper
  lastPurchaseDate?: string;
}

// ==========================================
// Step 12: Offline Queue (Sales & Stock Counts ONLY) & Invoice Scanner
// ==========================================
export type OfflineOpKind = 'sale' | 'stock_count';
export type OfflineOpStatus = 'pending' | 'syncing' | 'conflict' | 'synced';

export interface OfflineSalePayload {
  date: string;
  partyId: string;
  paymentMethod: 'cash' | 'transfer' | 'credit';
  invoiceDiscount?: number;
  notes?: string;
  lines: Array<{
    productId: string;
    manualBatchId?: string;
    quantity: number;
    unitPrice: number;
    discount?: number;
  }>;
}

export interface OfflineStockCountPayload {
  warehouseId: string;
  countedQuantities: Record<string, number>;
  date?: string;
  notes?: string;
  saveAsDraft?: boolean;
  draftId?: string;
}

export interface OfflineQueuedOperation {
  id: string;
  clientOpId: string;
  kind: OfflineOpKind;
  officeId: string;
  userId: string;
  createdAt: string;
  status: OfflineOpStatus;
  payload: OfflineSalePayload | OfflineStockCountPayload;
  summaryLabel: string;
  attempts: number;
  lastAttemptAt?: string;
  errorCode?: string;
  conflictReason?: string;
  conflictDetails?: string;
  syncedRecordId?: string;
  syncedNumber?: string;
}

export interface ScannedInvoiceRawLine {
  productName: string;
  lotNumber?: string;
  expiryDate?: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
}

export interface ScannedInvoiceRawResult {
  supplierName?: string;
  invoiceDate?: string;
  notes?: string;
  lines: ScannedInvoiceRawLine[];
}

export interface EditableScannedLine {
  uid: string;
  rawProductName: string;
  matchedProductId: string;
  lotNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  discount: number;
}

export interface ScannedInvoiceDraft {
  supplierName: string;
  invoiceDate: string;
  notes: string;
  lines: EditableScannedLine[];
}

// ==========================================
// Step 13: AI Assistant & Suspicious Activity Detection
// ==========================================
export interface SuspiciousActivitySettings {
  enabled: boolean;
  repeatedVoidsCount: number;
  repeatedVoidsWindowHours: number;
  repeatedEditsCount: number;
  repeatedEditsWindowHours: number;
  largeDiscountPercent: number;
  alertOnSaleBelowCost: boolean;
  oddHoursStart: number; // 0-23, e.g. 23
  oddHoursEnd: number; // 0-23, e.g. 5
  failedLoginsThreshold: number;
  failedLoginsWindowHours: number;
  largeStockAdjustmentUnits: number;
}

export type SuspiciousRuleKey =
  | 'repeated_voids'
  | 'repeated_edits'
  | 'large_discount'
  | 'sale_below_cost'
  | 'odd_hours_activity'
  | 'failed_logins'
  | 'large_stock_adjustment';

export type SuspiciousAlertSeverity = 'high' | 'medium';

export interface SuspiciousAlert {
  id: string;
  officeId: string;
  ruleKey: SuspiciousRuleKey;
  severity: SuspiciousAlertSeverity;
  title: string;
  details: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  entityType: string;
  entityId: string;
  entityNumber?: string;
  metrics: Record<string, number | string>;
  detectedAt: string;
  reviewed: boolean;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export type AssistantToolName =
  | 'get_profit_for_period'
  | 'get_sales_by_product'
  | 'get_sales_by_customer'
  | 'get_products_near_expiry'
  | 'get_product_stock'
  | 'get_customer_debts'
  | 'get_supplier_debts'
  | 'get_upcoming_installments'
  | 'get_cash_balance'
  | 'get_month_closing_status';

export interface AssistantNumberUsed {
  label: string;
  value: string;
  unit?: string;
}

export interface AssistantToolOutput {
  toolName: AssistantToolName;
  ok: boolean;
  noData?: boolean;
  forbidden?: boolean;
  tenantViolation?: boolean;
  requiredRolesArabic?: string;
  messageArabic?: string;
  data?: unknown;
  numbersUsed: AssistantNumberUsed[];
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  numbersUsed?: AssistantNumberUsed[];
  toolsCalled?: AssistantToolName[];
  forbidden?: boolean;
  noData?: boolean;
  error?: boolean;
  createdAt: string;
}

export class AppError extends Error {
  code: string;
  constructor(code: string, messageArabic: string) {
    super(messageArabic);
    this.name = 'AppError';
    this.code = code;
  }
}

// Navigation Item Keys
export type NavItemKey =
  | 'dashboard'
  | 'market'
  | 'pos'
  | 'invoices'
  | 'quotations'
  | 'returns'
  | 'inventory'
  | 'parties'
  | 'accounting'
  | 'reports'
  | 'expenses'
  | 'payroll'
  | 'employees'
  | 'settings'
  | 'alerts'
  | 'audit_log'
  | 'merchants_admin'
  | 'customer_portal'
  | 'self_test';

export interface NavItemConfig {
  key: NavItemKey;
  label: string;
  iconName: string;
  allowedRoles: UserRole[];
}

export const NAV_ITEMS_REGISTRY: NavItemConfig[] = [
  {
    key: 'dashboard',
    label: 'لوحة التحكم',
    iconName: 'LayoutDashboard',
    allowedRoles: ['owner', 'accountant', 'external_accountant'],
  },
  {
    key: 'market',
    label: 'سوق العرض والطلب',
    iconName: 'ShoppingBag',
    allowedRoles: ['owner', 'accountant', 'cashier', 'customer'],
  },
  {
    key: 'pos',
    label: 'نقطة البيع (الكاشير)',
    iconName: 'Calculator',
    allowedRoles: ['owner', 'accountant', 'cashier'],
  },
  {
    key: 'invoices',
    label: 'الفواتير والمبيعات',
    iconName: 'FileText',
    allowedRoles: ['owner', 'accountant', 'cashier', 'external_accountant'],
  },
  {
    key: 'quotations',
    label: 'عروض الأسعار',
    iconName: 'FileCheck2',
    allowedRoles: ['owner', 'accountant', 'cashier', 'external_accountant'],
  },
  {
    key: 'returns',
    label: 'المرتجعات والإشعارات',
    iconName: 'RotateCcw',
    allowedRoles: ['owner', 'accountant', 'external_accountant'],
  },
  {
    key: 'inventory',
    label: 'المستودع والمخزون',
    iconName: 'Package',
    allowedRoles: ['owner', 'accountant', 'warehouse_keeper'],
  },
  {
    key: 'parties',
    label: 'العملاء والموردون',
    iconName: 'Users',
    allowedRoles: ['owner', 'accountant', 'cashier', 'external_accountant'],
  },
  {
    key: 'accounting',
    label: 'النظام المحاسبي',
    iconName: 'Scale',
    allowedRoles: ['owner', 'accountant', 'external_accountant'],
  },
  {
    key: 'reports',
    label: 'التقارير المالية',
    iconName: 'BarChart3',
    allowedRoles: ['owner', 'accountant', 'external_accountant'],
  },
  {
    key: 'expenses',
    label: 'المصاريف',
    iconName: 'Receipt',
    allowedRoles: ['owner', 'accountant'],
  },
  {
    key: 'payroll',
    label: 'الرواتب والأجور',
    iconName: 'Wallet',
    allowedRoles: ['owner', 'accountant'],
  },
  {
    key: 'employees',
    label: 'الموظفون والصلاحيات',
    iconName: 'UserCheck',
    allowedRoles: ['owner'],
  },
  {
    key: 'settings',
    label: 'إعدادات المكتب',
    iconName: 'Settings',
    allowedRoles: ['owner'],
  },
  {
    key: 'alerts',
    label: 'تنبيهات الرقابة',
    iconName: 'ShieldAlert',
    allowedRoles: ['owner'],
  },
  {
    key: 'audit_log',
    label: 'سجل الرقابة والتدقيق',
    iconName: 'ShieldAlert',
    allowedRoles: ['owner', 'external_accountant'],
  },
  {
    key: 'self_test',
    label: 'فحص النظام والاعتماد',
    iconName: 'ShieldCheck',
    allowedRoles: ['owner', 'platform_admin'],
  },
  {
    key: 'merchants_admin',
    label: 'إدارة تراخيص المكاتب',
    iconName: 'Building2',
    allowedRoles: ['platform_admin'],
  },
  {
    key: 'customer_portal',
    label: 'بوابة المستشفى والمشتري',
    iconName: 'Store',
    allowedRoles: ['customer'],
  },
];

/**
 * Pure function: get allowed navigation items for a given role
 */
export function getAllowedNavItems(role: UserRole): NavItemConfig[] {
  return NAV_ITEMS_REGISTRY.filter(
    (item) =>
      item.allowedRoles.includes(role) &&
      (item.key !== 'self_test' || APP_CONFIG.demoMode)
  );
}

/**
 * Pure function: calculate simple deterministic hash for passwords
 */
export function hashPassword(password: string): string {
  let hash = 0;
  const salt = 'iq_medical_salt_2026';
  const combined = password + salt;
  for (let i = 0; i < combined.length; i++) {
    const char = combined.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convert to 32bit integer
  }
  return 'h_' + Math.abs(hash).toString(16);
}

/**
 * Pure function: check if account is locked
 */
export function isAccountLocked(user: User, currentTime: Date = new Date()): { locked: boolean; remainingMinutes: number } {
  if (!user.lockedUntil) return { locked: false, remainingMinutes: 0 };
  const lockedDate = new Date(user.lockedUntil);
  if (lockedDate > currentTime) {
    const remainingMs = lockedDate.getTime() - currentTime.getTime();
    const remainingMinutes = Math.ceil(remainingMs / (60 * 1000));
    return { locked: true, remainingMinutes };
  }
  return { locked: false, remainingMinutes: 0 };
}
