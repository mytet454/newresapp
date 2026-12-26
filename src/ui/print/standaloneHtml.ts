/**
 * src/ui/print/standaloneHtml.ts
 * Generates a standalone printable RTL HTML document using renderToStaticMarkup
 * for iframe-blocked fallback downloads. Uses IBM Plex Sans Arabic / Tajawal (never Cairo).
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSafeHtmlFilename, sanitizePrintTitle } from './printEngine';

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STANDALONE_PRINT_CSS = `
  @page {
    size: A4 portrait;
    margin: 12mm;
    @bottom-center {
      content: "صفحة " counter(page) " من " counter(pages);
      font-family: 'IBM Plex Sans Arabic', 'Tajawal', sans-serif;
      font-size: 9pt;
      color: #4F6670;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #FFFFFF;
    color: #14323B;
    font-family: 'IBM Plex Sans Arabic', 'Tajawal', 'Segoe UI', Tahoma, sans-serif;
    direction: rtl;
    text-align: right;
    font-size: 13px;
    line-height: 1.5;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .standalone-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 20px;
    background: #E3F2F5;
    border-bottom: 1px solid #0B7285;
    color: #095C6B;
    font-weight: 600;
  }
  .standalone-toolbar button {
    background: #0B7285;
    color: #FFFFFF;
    border: none;
    border-radius: 8px;
    padding: 8px 16px;
    font-family: inherit;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }
  .standalone-page {
    max-width: 210mm;
    margin: 16px auto;
    padding: 0 12px;
  }
  .print-doc {
    background: #FFFFFF;
    color: #14323B;
    padding: 20px;
    border: 1px solid #D5DEE1;
    border-radius: 10px;
  }
  .print-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    border-bottom: 2px solid #14323B;
    padding-bottom: 12px;
    margin-bottom: 16px;
    break-inside: avoid;
  }
  .print-brand-name { font-size: 19px; font-weight: 700; margin: 0; color: #14323B; }
  .print-brand-meta { font-size: 12px; color: #4F6670; margin: 4px 0 0; }
  .print-doc-meta { text-align: left; font-size: 12.5px; flex-shrink: 0; }
  .print-doc-title { font-size: 15px; font-weight: 700; margin: 0; color: #14323B; }
  .print-doc-number { font-size: 13px; font-weight: 700; color: #095C6B; margin-top: 2px; }
  .print-doc-sub { font-size: 12px; color: #4F6670; margin-top: 2px; }
  .print-section-heading { text-align: center; margin: 0 0 12px; break-after: avoid; }
  .print-section-heading h2 { font-size: 16px; font-weight: 700; margin: 0; }
  .print-section-heading p { font-size: 12px; color: #4F6670; margin: 2px 0 0; }
  .print-alert-danger {
    padding: 10px 12px; margin-bottom: 14px;
    background: #FEE2E2; border: 1px solid #FCA5A5; color: #991B1B;
    font-weight: 700; text-align: center; border-radius: 6px; break-inside: avoid;
  }
  .print-party-grid {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px;
    padding: 10px 12px; margin-bottom: 14px;
    background: #F7FAFB; border: 1px solid #D5DEE1; border-radius: 6px; font-size: 12.5px;
    break-inside: avoid;
  }
  .print-party-grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .print-party-label { display: block; font-size: 11px; color: #4F6670; margin-bottom: 2px; }
  .print-party-value { font-weight: 700; color: #14323B; }
  .print-badge {
    display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
    font-size: 11.5px; font-weight: 700; border-radius: 6px;
    border: 1px solid #D5DEE1; background: #F7FAFB; color: #14323B; white-space: nowrap;
  }
  .print-badge-success { background: #DCFCE7; color: #166534; border-color: #86EFAC; }
  .print-badge-warning { background: #FEF3C7; color: #92400E; border-color: #FCD34D; }
  .print-badge-danger { background: #FEE2E2; color: #991B1B; border-color: #FCA5A5; }
  .print-badge-teal { background: #E3F2F5; color: #095C6B; border-color: #0B7285; }
  .print-table, .print-doc table {
    width: 100%; border-collapse: collapse; font-size: 12px; text-align: right;
    border: 1px solid #D5DEE1; margin-bottom: 14px;
  }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  tr.print-keep-with-totals { break-after: avoid; page-break-after: avoid; }
  .print-table thead th, .print-doc thead th {
    background: #F0F5F6; color: #14323B; font-weight: 700;
    padding: 7px 9px; border: 1px solid #D5DEE1; white-space: nowrap;
  }
  .print-table tbody td, .print-doc tbody td {
    padding: 6px 9px; border: 1px solid #D5DEE1; vertical-align: top;
  }
  .print-table tfoot td, .print-doc tfoot td {
    background: #F7FAFB; font-weight: 700; padding: 7px 9px;
    border: 1px solid #D5DEE1; border-top: 2px solid #14323B;
  }
  .print-num, .num-tabular, td, th { font-variant-numeric: tabular-nums; }
  .print-align-center { text-align: center; }
  .print-align-left { text-align: left; }
  .print-totals-wrap {
    display: flex; justify-content: space-between; align-items: flex-start; gap: 16px;
    margin-top: 8px; break-inside: avoid; break-before: avoid;
  }
  .print-notes-box { flex: 1; max-width: 60%; font-size: 12px; color: #4F6670; }
  .print-notes-box p {
    margin: 0; padding: 8px 10px; background: #F7FAFB; border: 1px solid #D5DEE1; border-radius: 6px;
  }
  .print-totals-box {
    width: 245px; flex-shrink: 0; border: 1px solid #D5DEE1; background: #F7FAFB;
    border-radius: 6px; padding: 10px 12px; font-size: 12.5px;
  }
  .print-total-row { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; }
  .print-total-row-danger { color: #991B1B; }
  .print-total-row-final {
    border-top: 1.5px solid #14323B; margin-top: 5px; padding-top: 6px;
    font-size: 14px; font-weight: 700;
  }
  .print-kv-card {
    border: 1px solid #D5DEE1; border-radius: 6px; padding: 12px; font-size: 12.5px; break-inside: avoid;
  }
  .print-kv-card-title { font-weight: 700; border-bottom: 1px solid #D5DEE1; padding-bottom: 5px; margin-bottom: 6px; }
  .print-kv-row { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0; border-bottom: 1px solid #EEF2F4; }
  .print-kv-row:last-child { border-bottom: none; }
  .print-kv-highlight { background: #F7FAFB; padding: 7px 9px; border-radius: 4px; font-weight: 700; }
  .print-signatures {
    margin-top: 20px; padding-top: 12px; border-top: 1px solid #D5DEE1;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    font-size: 12px; color: #4F6670; break-inside: avoid;
  }
  .print-signature-lines { display: flex; flex-direction: column; gap: 6px; }
  .print-signature-row { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 20px; width: 100%; }
  .print-qr-wrap { display: flex; align-items: center; gap: 10px; flex-shrink: 0; break-inside: avoid; }
  .print-qr-text { text-align: left; }
  .print-qr-title { font-size: 11.5px; font-weight: 700; color: #14323B; }
  .print-qr-url { font-size: 10px; color: #4F6670; direction: ltr; unicode-bidi: isolate; }
  .print-footer-bar {
    margin-top: 14px; padding-top: 6px; border-top: 1px dashed #D5DEE1;
    display: flex; justify-content: space-between; font-size: 10.5px; color: #627B85; break-inside: avoid;
  }
  .grid { display: grid; gap: 12px; }
  .grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .flex { display: flex; }
  .justify-between { justify-content: space-between; }
  .font-bold { font-weight: 700; }
  .font-semibold { font-weight: 600; }
  .space-y-4 > * + * { margin-top: 14px; }
  .space-y-3 > * + * { margin-top: 10px; }
  .space-y-2 > * + * { margin-top: 8px; }
  @media print {
    .standalone-toolbar { display: none !important; }
    .standalone-page { max-width: none; margin: 0; padding: 0; }
    .print-doc { border: none; border-radius: 0; padding: 0; }
  }
`;

export function buildStandalonePrintHtml(
  documentNode: React.ReactElement,
  rawTitle: string
): string {
  const safeTitle = escapeHtmlText(sanitizePrintTitle(rawTitle));
  const bodyMarkup = renderToStaticMarkup(documentNode);

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Tajawal:wght@400;500;700&display=swap" rel="stylesheet" />
  <style>${STANDALONE_PRINT_CSS}</style>
</head>
<body>
  <div class="standalone-toolbar">
    <span>${safeTitle}</span>
    <button type="button" onclick="window.print()">طباعة / حفظ PDF</button>
  </div>
  <main class="standalone-page">${bodyMarkup}</main>
  <script>
    window.addEventListener('load', function () {
      var startPrint = function () {
        setTimeout(function () {
          try { window.print(); } catch (e) {}
        }, 120);
      };
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(startPrint).catch(startPrint);
      } else {
        startPrint();
      }
    });
  </script>
</body>
</html>`;
}

export function downloadStandalonePrintHtml(
  documentNode: React.ReactElement,
  rawTitle: string
): void {
  const html = buildStandalonePrintHtml(documentNode, rawTitle);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = buildSafeHtmlFilename(rawTitle);
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
