import { useCallback, useEffect, useRef, useState } from 'react';
import type { FacingMode, VideoDeviceInfo } from './parse.js';

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // ignore
    }
  });
}

/**
 * Camera stream management for the QR scanner: acquisition, device switching,
 * torch control and release on unmount.
 */
export function useCameraStream(handleError: (err: unknown) => void) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  const [facingMode, setFacingMode] = useState<FacingMode>('environment');
  const [devices, setDevices] = useState<VideoDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined);
  const [flashOn, setFlashOn] = useState<boolean>(false);
  const [flashSupported, setFlashSupported] = useState<boolean>(false);
  const [active, setActive] = useState<boolean>(false);

  const cancelLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const release = useCallback(() => {
    cancelLoop();
    if (streamRef.current) {
      stopTracks(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActive(false);
    setFlashOn(false);
    setFlashSupported(false);
  }, [cancelLoop]);

  const enumerateDevices = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return;
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${i + 1}`,
        }));
      if (mountedRef.current) {
        setDevices(videoInputs);
      }
    } catch {
      // ignore enumeration errors
    }
  }, []);

  const startStream = useCallback(
    async (opts?: { facingMode?: FacingMode; deviceId?: string }): Promise<boolean> => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        handleError(new Error('Camera access is not supported in this browser'));
        return false;
      }

      // Stop any existing stream before starting a new one.
      release();

      const constraints: MediaStreamConstraints = {
        video: opts?.deviceId
          ? { deviceId: { exact: opts.deviceId } }
          : { facingMode: opts?.facingMode ?? facingMode },
        audio: false,
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (!mountedRef.current) {
          // Unmounted before the promise resolved: release the camera now.
          stopTracks(stream);
          return false;
        }
        streamRef.current = stream;

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          try {
            await video.play();
          } catch {
            // Autoplay may be blocked; ignore.
          }
        }

        // Detect torch support.
        const track = stream.getVideoTracks()[0];
        const capabilities = (
          track?.getCapabilities as
            | (() => MediaTrackCapabilities & { torch?: boolean })
            | undefined
        )?.call(track);
        if (mountedRef.current) {
          setFlashSupported(Boolean(capabilities && capabilities.torch));
          setFlashOn(false);
          setActive(true);
        }

        // Enumerate devices after permission granted (labels available).
        void enumerateDevices();
        return true;
      } catch (err) {
        if (mountedRef.current) {
          handleError(err);
        }
        return false;
      }
    },
    [enumerateDevices, facingMode, handleError, release],
  );

  const switchCamera = useCallback(async () => {
    const next: FacingMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    setDeviceId(undefined);
    return startStream({ facingMode: next });
  }, [facingMode, startStream]);

  const selectDevice = useCallback(
    async (id: string) => {
      setDeviceId(id);
      return startStream({ deviceId: id });
    },
    [startStream],
  );

  const toggleFlash = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') {
      return;
    }
    const next = !flashOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      if (mountedRef.current) {
        setFlashOn(next);
      }
    } catch (err) {
      handleError(err);
    }
  }, [flashOn, handleError]);

  // Release the camera on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    videoRef,
    rafRef,
    mountedRef,
    facingMode,
    devices,
    deviceId,
    flashOn,
    flashSupported,
    active,
    startStream,
    switchCamera,
    selectDevice,
    toggleFlash,
  };
}
