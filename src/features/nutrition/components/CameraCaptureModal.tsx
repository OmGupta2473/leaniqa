import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, Camera, Loader2, RotateCcw, X } from 'lucide-react';

interface CameraCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}

type Phase =
  | { kind: 'starting' }
  | { kind: 'preview' }
  | { kind: 'captured'; previewUrl: string; file: File }
  | { kind: 'error'; message: string };

function friendlyCameraError(err: unknown): string {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    switch (err.name) {
      case 'NotAllowedError':
        return 'Camera permission was denied. You can choose a photo from your device instead.';
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'No camera found on this device. You can choose a photo from your device instead.';
      case 'NotReadableError':
        return 'Camera is in use by another app. Close it and try again, or choose a photo from your device.';
      case 'SecurityError':
        return 'Camera access is blocked. You can choose a photo from your device instead.';
      case 'AbortError':
        return 'Camera was interrupted. Try again or choose a photo from your device.';
      default:
        return `Could not access camera (${err.name}). You can choose a photo from your device instead.`;
    }
  }
  if (err instanceof Error && err.message) {
    return `Could not access camera: ${err.message}. You can choose a photo from your device instead.`;
  }
  return 'Could not access camera. You can choose a photo from your device instead.';
}

export function CameraCaptureModal({
  isOpen,
  onClose,
  onCapture,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fallbackInputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });
  const [isCapturing, setIsCapturing] = useState(false);

  const stopStream = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    stream.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async () => {
    stopStream();
    setPhase({ kind: 'starting' });

    if (typeof window === 'undefined') return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setPhase({
        kind: 'error',
        message:
          'Camera requires a secure (HTTPS) connection. You can choose a photo from your device instead.',
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setPhase({ kind: 'preview' });
    } catch (err) {
      setPhase({ kind: 'error', message: friendlyCameraError(err) });
    }
  }, [stopStream]);

  const handleClose = useCallback(() => {
    setPhase((cur) => {
      if (cur.kind === 'captured') URL.revokeObjectURL(cur.previewUrl);
      return { kind: 'starting' };
    });
    stopStream();
    onClose();
  }, [onClose, stopStream]);

  // On open: remember focus, start camera. On close / unmount: stop stream
  // and restore focus. stopStream is idempotent so the double call is safe.
  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      (typeof document !== 'undefined'
        ? (document.activeElement as HTMLElement | null)
        : null);
    void startCamera();
    return () => {
      stopStream();
      try {
        previousFocusRef.current?.focus?.();
      } catch {
        /* ignore */
      }
      previousFocusRef.current = null;
    };
  }, [isOpen, startCamera, stopStream]);

  // Attach the stream to the video element once we're in the preview phase.
  useEffect(() => {
    if (phase.kind !== 'preview') return;
    const v = videoRef.current;
    const s = streamRef.current;
    if (!v || !s) return;
    v.srcObject = s;
    try {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* jsdom / some browsers throw synchronously — ignore */
    }
  }, [phase.kind]);

  // Escape closes
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, handleClose]);

  // Focus trap: cycle Tab / Shift+Tab within the dialog.
  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);

    // Move focus into the modal on open.
    requestAnimationFrame(() => {
      const first = focusable()[0];
      if (first) first.focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const firstEl = nodes[0];
      const lastEl = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    dialog.addEventListener('keydown', onKey);
    return () => dialog.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const handleCapture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    setIsCapturing(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9);
      });
      if (!blob) throw new Error('Could not capture frame');
      const file = new File([blob], `camera-${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });
      // Stop the stream now — we have the frame and don't need the camera.
      stopStream();
      const previewUrl = URL.createObjectURL(file);
      setPhase({ kind: 'captured', previewUrl, file });
    } catch (err) {
      setPhase({
        kind: 'error',
        message:
          err instanceof Error && err.message
            ? `Could not capture frame: ${err.message}. You can choose a photo from your device instead.`
            : 'Could not capture frame. You can choose a photo from your device instead.',
      });
    } finally {
      setIsCapturing(false);
    }
  }, [stopStream]);

  const handleRetake = useCallback(() => {
    setPhase((cur) => {
      if (cur.kind === 'captured') URL.revokeObjectURL(cur.previewUrl);
      return { kind: 'starting' };
    });
    void startCamera();
  }, [startCamera]);

  const handleUseCapture = useCallback(() => {
    if (phase.kind !== 'captured') return;
    const file = phase.file;
    URL.revokeObjectURL(phase.previewUrl);
    onCapture(file);
    onClose();
  }, [phase, onCapture, onClose]);

  const handleOpenFallback = useCallback(() => {
    fallbackInputRef.current?.click();
  }, []);

  const handleFallbackChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      onCapture(file);
      onClose();
    },
    [onCapture, onClose],
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            zIndex: 130,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding:
              'env(safe-area-inset-top) 16px env(safe-area-inset-bottom) 16px',
          }}
          onClick={handleClose}
          role="dialog"
          aria-modal="true"
          aria-label="Camera capture"
        >
          <motion.div
            ref={dialogRef}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '480px',
              background: 'rgba(22,22,24,0.98)',
              borderRadius: '24px',
              border: '0.5px solid rgba(255,255,255,0.08)',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              maxHeight: '92vh',
            }}
          >
            <input
              ref={fallbackInputRef}
              type="file"
              accept="image/*"
              onChange={handleFallbackChange}
              style={{ display: 'none' }}
              aria-hidden="true"
            />

            {/* Header */}
            <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-[rgba(255,255,255,0.06)]">
              <div className="text-[16px] font-semibold text-white">
                Take a photo
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close camera"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] active:scale-95 transition-all"
              >
                <X size={16} className="text-white" />
              </button>
            </div>

            {/* Body */}
            <div
              className="flex-1 min-h-0 relative bg-black"
              style={{ minHeight: '260px' }}
            >
              {phase.kind === 'starting' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
                  <Loader2 size={28} className="animate-spin text-[#D4FF00]" />
                  <div className="text-[13px] text-zinc-400">
                    Starting camera…
                  </div>
                </div>
              )}

              {phase.kind === 'preview' && (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  aria-label="Camera preview"
                  className="w-full h-full object-cover"
                  style={{ minHeight: '260px' }}
                />
              )}

              {phase.kind === 'captured' && (
                <img
                  src={phase.previewUrl}
                  alt="Captured preview"
                  className="w-full h-full object-cover"
                  style={{ minHeight: '260px' }}
                />
              )}

              {phase.kind === 'error' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 py-8 gap-3">
                  <div className="w-14 h-14 rounded-full bg-[rgba(255,77,28,0.12)] flex items-center justify-center">
                    <AlertTriangle size={24} className="text-[#FF4D1C]" />
                  </div>
                  <div className="text-[14px] text-white font-medium">
                    Camera unavailable
                  </div>
                  <div className="text-[13px] text-zinc-400 max-w-[280px] leading-relaxed">
                    {phase.message}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-3 border-t border-[rgba(255,255,255,0.06)] flex gap-2">
              {phase.kind === 'starting' && (
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 min-h-[44px] bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors"
                >
                  Cancel
                </button>
              )}

              {phase.kind === 'preview' && (
                <>
                  <button
                    type="button"
                    onClick={handleCapture}
                    disabled={isCapturing}
                    aria-label="Capture photo"
                    className="flex-1 min-h-[44px] bg-[#D4FF00] text-black font-bold rounded-2xl text-[14px] active:scale-[0.99] transition-transform flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <Camera size={16} strokeWidth={2.5} />
                    {isCapturing ? 'Capturing…' : 'Capture'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="min-h-[44px] px-4 bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors"
                  >
                    Cancel
                  </button>
                </>
              )}

              {phase.kind === 'captured' && (
                <>
                  <button
                    type="button"
                    onClick={handleRetake}
                    className="min-h-[44px] px-4 bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw size={14} />
                    Retake
                  </button>
                  <button
                    type="button"
                    onClick={handleUseCapture}
                    className="flex-1 min-h-[44px] bg-[#D4FF00] text-black font-bold rounded-2xl text-[14px] active:scale-[0.99] transition-transform"
                  >
                    Use this photo
                  </button>
                </>
              )}

              {phase.kind === 'error' && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenFallback}
                    className="flex-1 min-h-[44px] bg-[#D4FF00] text-black font-bold rounded-2xl text-[14px] active:scale-[0.99] transition-transform"
                  >
                    Choose from library
                  </button>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="min-h-[44px] px-4 bg-[rgba(255,255,255,0.05)] hover:bg-[rgba(255,255,255,0.1)] text-white font-semibold rounded-2xl text-[13px] transition-colors"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}