/**
 * src/data/unexpectedErrorLog.ts
 * Persistent bounded log of unexpected runtime/UI/API errors (sanitized, never stores secrets or tokens).
 */
import { sanitizePlainText, toSafeArabicErrorMessage } from '../domain/security';
import { secureRandomId } from '../utils/random';

export interface UnexpectedErrorEntry {
  id: string;
  source: 'ui_boundary' | 'window_error' | 'unhandled_rejection' | 'service' | 'api_client';
  code: string;
  messageArabic: string;
  safeHint: string;
  screen?: string;
  officeId?: string;
  userId?: string;
  occurredAt: string;
}

const STORAGE_KEY = 'iraq_med_supplies_unexpected_errors_v1';
const MAX_ENTRIES = 100;

let memoryEntries: UnexpectedErrorEntry[] = [];

function readStoredEntries(): UnexpectedErrorEntry[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    }
  } catch {
    // Fallback cleanly to memoryEntries
  }
  return memoryEntries;
}

function writeStoredEntries(entries: UnexpectedErrorEntry[]): void {
  const bounded = entries.slice(0, MAX_ENTRIES);
  memoryEntries = bounded;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bounded));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export const unexpectedErrorLog = {
  record(params: {
    source: UnexpectedErrorEntry['source'];
    error: unknown;
    code?: string;
    screen?: string;
    officeId?: string;
    userId?: string;
  }): UnexpectedErrorEntry {
    const rawMsg =
      params.error instanceof Error
        ? params.error.name + ': ' + params.error.message
        : typeof params.error === 'string'
        ? params.error
        : 'Unknown error';

    // Redact paths, tokens, and API key patterns from diagnostic hint
    const safeHint = sanitizePlainText(
      rawMsg
        .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]')
        .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
        .replace(/passwordHash["':\s]+[^,}\s]+/gi, 'passwordHash:[REDACTED]'),
      260
    );

    const entry: UnexpectedErrorEntry = {
      id: secureRandomId('uerr', '', 6),
      source: params.source,
      code: sanitizePlainText(params.code || 'UNEXPECTED_ERROR', 48),
      messageArabic: toSafeArabicErrorMessage(params.error),
      safeHint,
      screen: params.screen ? sanitizePlainText(params.screen, 80) : undefined,
      officeId: params.officeId ? sanitizePlainText(params.officeId, 64) : undefined,
      userId: params.userId ? sanitizePlainText(params.userId, 64) : undefined,
      occurredAt: new Date().toISOString(),
    };

    const next = [entry, ...readStoredEntries()];
    writeStoredEntries(next);
    return entry;
  },

  list(officeId?: string | null): UnexpectedErrorEntry[] {
    const all = readStoredEntries();
    if (!officeId) return all;
    return all.filter((e) => !e.officeId || e.officeId === officeId);
  },

  clear(officeId?: string | null): void {
    if (!officeId) {
      writeStoredEntries([]);
      return;
    }
    const remaining = readStoredEntries().filter((e) => e.officeId && e.officeId !== officeId);
    writeStoredEntries(remaining);
  },
};
