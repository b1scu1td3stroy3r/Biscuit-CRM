'use client';

// Reads a barcode with the camera. Pictures are looked at on this device and
// never kept or sent. Uses the browser's own reader where it has one, and a
// free library (ZXing) everywhere else, including iPhones.

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

type Read = (c: HTMLCanvasElement) => Promise<string | null>;

async function reader(): Promise<Read> {
  const D = (window as any).BarcodeDetector;
  if (D) try {
    const want = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code', 'data_matrix'], has: string[] = await D.getSupportedFormats();
    const formats = want.filter((f) => has.includes(f));
    if (formats.includes('ean_13') && formats.includes('code_128')) { const d = new D({ formats }); return async (c) => (await d.detect(c))[0]?.rawValue || null; }
  } catch { /* Use the library instead. */ }
  const z = await import('@zxing/library'), F = z.BarcodeFormat, r = new z.MultiFormatReader();
  r.setHints(new Map<any, any>([[z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE, F.DATA_MATRIX]], [z.DecodeHintType.TRY_HARDER, true], [z.DecodeHintType.ASSUME_GS1, true]]));
  return async (c) => { try { return r.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(new z.HTMLCanvasElementLuminanceSource(c)))).getText(); } catch { return null; } finally { r.reset(); } };
}

export default function BarcodeCamera({ onRead, onClose }: { onRead: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), done = useRef(onRead);
  const [error, setError] = useState('');
  done.current = onRead;
  useEffect(() => {
    let on = true, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout>;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        if (!on) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!, read = await reader(), c = document.createElement('canvas');
        v.srcObject = stream;
        await v.play();
        let last = '';
        const look = async () => {
          if (!on) return;
          if (v.videoWidth) {
            const k = Math.min(1, 1000 / v.videoWidth);
            c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
            c.getContext('2d', { willReadFrequently: true })!.drawImage(v, 0, 0, c.width, c.height);
            const text = await read(c).catch(() => null);
            // The same answer twice running, because a blurred frame can misread.
            if (on && text && text === last) { navigator.vibrate?.(60); done.current(text); return; }
            last = text ?? last;
          }
          timer = setTimeout(look, 120);
        };
        look();
      } catch (e: any) {
        if (on) setError(e?.name === 'NotAllowedError' ? 'Biscuit CRM isn’t allowed to use the camera. Allow it in your browser’s settings for this site, or type the number in.' : 'There’s no camera Biscuit CRM can use here. Type the number in, or use a USB scanner.');
      }
    })();
    return () => { on = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black/90 p-4" role="dialog" aria-modal="true" aria-label="Scan with the camera">
      {error ? <p role="alert" className="max-w-sm text-center text-sm text-rose-200">{error}</p> : <><div className="relative w-full max-w-lg overflow-hidden rounded-2xl"><video ref={video} muted playsInline className="w-full" /><div className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 bg-rose-500/80" /></div><p className="text-sm text-slate-200">Hold the barcode steady across the red line.</p></>}
      <button onClick={onClose} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-4 py-2.5 text-sm font-bold text-slate-100"><X className="h-4 w-4" /> Close</button>
    </div>
  );
}
