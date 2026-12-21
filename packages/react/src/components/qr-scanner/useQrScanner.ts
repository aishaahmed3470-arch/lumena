import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LumenQrDecoder, LumenQrScannerProps } from './parse.js';
import { defaultDecoder, parseQrPayload } from './parse.js';
import { useCameraStream } from './useCameraStream.js';

export type UseQrScannerOptions = Pick<
  LumenQrScannerProps,
  'onScan' | 'onError' | 'decoder' | 'autoStart' | 'scanIntervalMs'
>;

/**
 * Scanner state machine: camera stream, decode loop, errors and manual entry.
 */
export function useQrScanner({
  onScan,
  onError,
  decoder,
  autoStart = true,
  scanIntervalMs = 250,
}: UseQrScannerOptions) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastScanRef = useRef<number>(0);

  const [error, setError] = useState<Error | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [showManualFallback, setShowManualFallback] = useState(false);

  const effectiveDecoder = useMemo<LumenQrDecoder>(
    () => decoder ?? defaultDecoder,
    [decoder],
  );

  const handleError = useCallback(
    (err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err));
      setError(e);
      if (
        e.name === 'NotAllowedError' ||
        /permission|denied|not supported/i.test(e.message)
      ) {
        setShowManualFallback(true);
      }
      onError?.(e);
    },
    [onError],
  );

  const camera = useCameraStream(handleError);
  const { videoRef, rafRef, mountedRef, active } = camera;

  const startStream = useCallback(
    async (opts?: Parameters<typeof camera.startStream>[0]) => {
      if (await camera.startStream(opts)) setError(null);
    },
    [camera],
  );

  const submitManual = useCallback(() => {
    try {
      const result = parseQrPayload(manualInput);
      setError(null);
      onScan(result);
    } catch (err) {
      handleError(err);
    }
  }, [handleError, manualInput, onScan]);

  // Decode loop.
  useEffect(() => {
    if (!active) return;

    const tick = (time: number) => {
      if (!mountedRef.current) return;
      rafRef.current = requestAnimationFrame(tick);

      if (time - lastScanRef.current < scanIntervalMs) return;
      lastScanRef.current = time;

      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) return;
      if (video.readyState < 2 || video.videoWidth === 0) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      let decoded: string | null = null;
      try {
        decoded = effectiveDecoder(ctx.getImageData(0, 0, canvas.width, canvas.height));
      } catch {
        return;
      }
      if (!decoded) return;

      try {
        onScan(parseQrPayload(decoded));
      } catch (err) {
        handleError(err);
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [active, effectiveDecoder, handleError, onScan, scanIntervalMs, mountedRef, rafRef, videoRef]);

  // Auto-start on mount.
  useEffect(() => {
    if (autoStart) {
      void startStream({ facingMode: camera.facingMode });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    ...camera,
    canvasRef,
    isScanning: active,
    error,
    manualInput,
    setManualInput,
    showManualFallback,
    startStream,
    submitManual,
  };
}

export type UseQrScannerResult = ReturnType<typeof useQrScanner>;
