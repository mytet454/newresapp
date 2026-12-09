/**
 * src/utils/csvExport.ts
 * CSV export utility with UTF-8 BOM and formula-injection neutralization.
 */
import { sanitizeCsvCell } from '../domain/security';

export function exportToCSV(filename: string, headers: string[], rows: (string | number)[][]): void {
  const BOM = '\uFEFF';
  const safeName = (filename || 'export').replace(/[^A-Za-z0-9_\-\u0600-\u06FF]/g, '_');
  const csvContent =
    BOM +
    [
      headers.map((h) => `"${sanitizeCsvCell(h).replace(/"/g, '""')}"`).join(','),
      ...rows.map((row) =>
        row.map((cell) => `"${sanitizeCsvCell(cell).replace(/"/g, '""')}"`).join(',')
      ),
    ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${safeName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
