# Security Summary

**Reviewed Files**: 14 (`server.ts`, `src/domain/security.ts`, `src/services/index.ts`, `src/data/unexpectedErrorLog.ts`, `src/utils/csvExport.ts`, `src/ui/components/DataTable.tsx`, `src/ui/context/AuthContext.tsx`, `src/ui/pages/Login.tsx`, `src/ui/pages/Employees.tsx`, `src/ui/pages/AdminMerchants.tsx`, `src/ui/pages/Settings.tsx`, `src/ui/layouts/AppShell.tsx`, `src/ui/components/ErrorBoundary.tsx`, `src/App.tsx`)
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Weak Backup Tenant Isolation & Integrity | `src/services/index.ts` | 3132 | `exportBackup` and `importBackup` exported/overwrote all offices and raw `passwordHash` values even for a single-office owner, and ignored `checksum`. | High | Fixed | Scoped owner backups strictly to `actor.officeId`, redacted password hashes on client export, and verified CRC32 `checksum` before restore. |
| Static 2FA Fallback Bypass | `src/services/index.ts` | 1068 | `login` accepted `'123456'` even when an account had a different `twoStepCode`. | High | Fixed | Removed the hardcoded fallback comparison so only the user's configured `twoStepCode` matches. |
| Unauthenticated Invoice Number Sequence | `src/services/index.ts` | 2065 | `getNextInvoiceNumber(officeId, kind)` accepted a raw `officeId` without `actor` or role/tenant validation. | Medium | Fixed | Updated signature to require `actor` and `checkPermission(actor, ['owner', 'accountant', 'cashier'], officeId)`. |
| Cross-Warehouse Purchase Reference | `src/services/index.ts` | 2400 | `createPurchaseInvoice` verified product ownership but did not verify that `warehouseId` belonged to `actor.officeId`. | Medium | Fixed | Added `warehouse.officeId === actor.officeId` and `isValidDateYmd` checks before accepting purchase lines. |
| Client Credential Exposure | `src/services/index.ts` | 162 | `User` objects returned from `login`, `createEmployee`, `updateEmployee`, and `getEmployees` included raw `passwordHash` and `twoStepCode`. | High | Fixed | Applied `sanitizeUserForClient` across client-facing user responses to redact `passwordHash` and remove `twoStepCode`. |
| Dual Session Expiry Gap | `src/services/index.ts` | 124 | Only inactivity timeout was checked in `getCurrentUser`, without enforcing an absolute session limit or checking inside `checkPermission`. | Medium | Fixed | Enforced both 30-minute inactivity and 12-hour absolute limits via `isSessionExpired` inside `checkPermission` and `getCurrentUser`. |
| Weak Employee Password Policy | `src/services/index.ts` | 1272 | Staff creation/update allowed short or numeric-only passwords and omitted duplicate contact checks on update. | Medium | Fixed | Enforced `validatePasswordPolicy` (8+ chars, letters + digits, common-password blocklist) and duplicate phone/email checks on update. |
| Unsafe SVG Data URL Upload | `src/ui/pages/AdminMerchants.tsx` | 238 | Merchant license upload/preview accepted any `image/*` MIME type, including `image/svg+xml`. | Medium | Fixed | Restricted `uploadMerchantLicense` and `<img src>` rendering with `isSafeImageDataUrl` (PNG/JPEG/WEBP only). |
| Raw Markup / Script Payloads in Text Inputs | `src/services/index.ts` | 1715 | Product, party, office, quotation, chat, and complaint inputs accepted raw `<script>` / `javascript:` strings without length or markup checks. | Medium | Fixed | Validated text fields through `assertSafeText` and numeric inputs with `Number.isFinite` / bounded checks. |
| Spreadsheet Formula Injection | `src/utils/csvExport.ts` | 5 | CSV exports wrote raw cell values starting with `=`, `+`, `-`, or `@`, which spreadsheets can evaluate as formulas. | Medium | Fixed | Neutralized dangerous formula prefixes with `sanitizeCsvCell` across `csvExport.ts` and `DataTable.tsx`, plus filename sanitization. |
| Server Error Leakage & Missing Rate Limit | `server.ts` | 20 | `/api/gemini/*` endpoints lacked rate limiting, strict MIME/base64 size checks, and returned raw `error.message` strings. | Medium | Fixed | Added security headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`), per-IP `SlidingWindowRateLimiter`, strict payload validation, and sanitized Arabic error responses. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Gemini Proxy | `server.ts` | `GEMINI_API_KEY` stays server-side in `process.env`; `/api/gemini/*` validates payload types/MIME/size and applies per-IP rate limiting. |
| Role & Office Access Control | `src/services/index.ts` | Every service mutation and query verifies `actor`, session validity, permitted roles, and `officeId` tenant isolation. |
| React Output Escaping | `src/ui/` | User data renders via standard React JSX bindings without `dangerouslySetInnerHTML`, paired with server/service input validation and `escapeHtml` helper. |
| Unexpected Error Resilience | `src/ui/components/ErrorBoundary.tsx` | Top-level error boundary + global error listeners catch unexpected failures, show a friendly Arabic recovery screen, and log redacted diagnostics to `unexpectedErrorLog`. |
| Offline UX & Sync Boundary | `src/ui/layouts/AppShell.tsx` | Dedicated Arabic `OfflineScreen` blocks online-only screens gracefully while keeping POS and Stock Counts operational offline. |

### Dependency Audit Note
- `bun audit` identified one transitive advisory in `ws@8.22.2` pulled by `@google/genai`. This application uses `@google/genai` solely for server-side HTTP generation requests and does not expose or run `ws` WebSocket servers in production; upgrading `@google/genai` when a patched upstream release ships is tracked as a follow-up item.

## PoC Verification

### Unscoped Backup Export & Tampered Restore Checksum

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Tenant Data Exposure & Unverified Backup Integrity |
| Impact | High |
| Affected File | `src/services/index.ts:3132` |
| Test Scenario | Call `services.exportBackup(owner)` for a single office and verify whether foreign offices, admin accounts, or raw password hashes appear; then tamper with `checksum` before `services.importBackup(owner, tamperedJson)`. |

#### How It Was Fixed
`exportBackup` now filters all exported collections strictly to `actor.officeId` when called by an office owner and replaces user `passwordHash` values with `'[REDACTED]'`. `importBackup` computes the CRC32 checksum when present and rejects modified payloads with `CORRUPT_BACKUP_CHECKSUM`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `owner` invokes `services.exportBackup(owner)` | Enters `src/services/index.ts:3132` |
| 2 | `checkPermission` validates role + active session + `officeId` | Role & tenant verified |
| 3 | Office scoping filters records to `actor.officeId` and redacts `passwordHash` | No foreign office data or hashes exported |
| 4 | Tampered payload with `checksum: 'deadbeef'` reaches `services.importBackup` | Checksum check throws `CORRUPT_BACKUP_CHECKSUM` |

#### Conclusion
**Fix Verified** - Single-office backups can neither leak other tenants' data or password hashes nor restore modified payloads with invalid checksums.

### Unsafe Markup, SVG License Upload & CSV Formula Injection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Input Handling & Formula Injection |
| Impact | Medium |
| Affected File | `src/domain/security.ts:40` |
| Test Scenario | Submit `'<script>alert(1)</script>'` to `createProduct`, `'data:image/svg+xml;base64,...'` to `uploadMerchantLicense`, and `'=CMD("calc")'` to CSV export. |

#### How It Was Fixed
`assertSafeText` rejects unsafe markup patterns before persisting text, `isSafeImageDataUrl` restricts license images to raster PNG/JPEG/WEBP data URLs, and `sanitizeCsvCell` prefixes dangerous spreadsheet formula characters with `'`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `createProduct` calls `assertSafeText('<script>alert(1)</script>', ...)` | Throws `AppError('UNSAFE_INPUT', ...)` |
| 2 | `uploadMerchantLicense` calls `isSafeImageDataUrl('data:image/svg+xml;...')` | Throws `AppError('INVALID_FILE_TYPE', ...)` |
| 3 | `sanitizeCsvCell('=CMD("calc")')` inspects leading character | Returns `'=CMD("calc")'` neutralized |

#### Conclusion
**Fix Verified** - Unsafe markup, SVG scripts, and spreadsheet formula payloads are blocked or neutralized at validation and export boundaries.
