import { useMemo } from 'react';
import { qrMatrix, qrPath } from './qr';

// The code is drawn here, in the page. The text goes to no service.
export function QrCode({ text, label }: { text: string; label: string }) {
  const drawing = useMemo(() => {
    try {
      return qrPath(qrMatrix(text));
    } catch {
      return null;
    }
  }, [text]);
  if (!drawing) return <p className="settings-inline-status">This link is too long for a QR code. Open the link on the other device.</p>;
  return (
    <svg className="remote-qr" role="img" aria-label={label} viewBox={`0 0 ${drawing.size} ${drawing.size}`} shapeRendering="crispEdges">
      <rect width={drawing.size} height={drawing.size} fill="#ffffff" />
      <path d={drawing.path} fill="#000000" />
    </svg>
  );
}
