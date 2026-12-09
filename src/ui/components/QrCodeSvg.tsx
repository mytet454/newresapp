/**
 * src/ui/components/QrCodeSvg.tsx
 * Synchronous, pure React SVG QR Code renderer powered by `qrcode`.
 * Avoids async data-URL race conditions when printing invoices and avoids HTML injection.
 */
import React, { useMemo } from 'react';
import QRCode from 'qrcode';

export interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
  className?: string;
}

export const QrCodeSvg: React.FC<QrCodeSvgProps> = ({
  value,
  size = 96,
  label = 'رمز QR للتحقق من الفاتورة',
  className = '',
}) => {
  const matrix = useMemo(() => {
    const clean = (value || '').trim();
    if (!clean) return null;
    try {
      const qr = QRCode.create(clean, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.modules.get(r, c)) {
            cells.push({ x: c, y: r });
          }
        }
      }
      return { count, cells };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return null;
  }

  const quiet = 2;
  const viewSize = matrix.count + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={`bg-white border border-[var(--color-line)] rounded-[6px] shrink-0 ${className}`}
    >
      <rect x={0} y={0} width={viewSize} height={viewSize} fill="#ffffff" />
      {matrix.cells.map((cell) => (
        <rect
          key={`${cell.x}_${cell.y}`}
          x={cell.x + quiet}
          y={cell.y + quiet}
          width={1}
          height={1}
          fill="#0f172a"
        />
      ))}
    </svg>
  );
};
