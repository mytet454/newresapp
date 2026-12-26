/**
 * src/config/geminiModels.ts
 * Single source of truth for Gemini model identifiers and allowed read-only assistant tools.
 * All listed models were verified available against the configured Gemini API key.
 */

export const GEMINI_MODELS = {
  /** Multimodal invoice scanner (Vision -> strict JSON) */
  INVOICE_SCANNER: 'gemini-4-hydrogen',
  /** Function-calling merchant assistant */
  ASSISTANT: 'gemini-4-hydrogen',
  /** Inventory health analysis fallback chain */
  INVENTORY_ANALYSIS: ['gemini-4-hydrogen', 'gemini-helium', 'gemini-3.5-flash-lite'] as const,
} as const;

export const INVOICE_SCANNER_MODEL = GEMINI_MODELS.INVOICE_SCANNER;
export const ASSISTANT_MODEL = GEMINI_MODELS.ASSISTANT;
export const INVENTORY_ANALYSIS_MODELS = GEMINI_MODELS.INVENTORY_ANALYSIS;

/**
 * Strict server-side allowlist of read-only function declaration names permitted on /api/gemini/assistant-turn.
 */
export const ASSISTANT_ALLOWED_TOOL_NAMES = [
  'get_profit_for_period',
  'get_sales_by_product',
  'get_sales_by_customer',
  'get_products_near_expiry',
  'get_product_stock',
  'get_customer_debts',
  'get_supplier_debts',
  'get_upcoming_installments',
  'get_cash_balance',
  'get_month_closing_status',
] as const;

export const ASSISTANT_ALLOWED_TOOL_NAME_SET = new Set<string>(ASSISTANT_ALLOWED_TOOL_NAMES);
