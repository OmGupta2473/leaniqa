// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { CameraCaptureModal } from '../CameraCaptureModal';

// ---------------------------------------------------------------------------
// jsdom polyfills — jsdom omits several browser APIs the modal relies on.
// Install them once per test so the component runs unmodified against the
// same code path it uses in production. Nothing here changes production
// behavior; it only teaches jsdom the missing pieces.
// ---------------------------------------------------------------------------

function installJsdomPolyfills() {
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    // Motion reads prefers-reduced-motion at mount; jsdom has no matchMedia.
    (window as any).matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }

  if (typeof URL !== 'undefined') {
    if (typeof (URL as any).createObjectURL !== 'function') {
      (URL as any).createObjectURL = vi.fn(() => 'blob:mock');
    }
    if (typeof (URL as any).revokeObjectURL !== 'function') {
      (URL as any).revokeObjectURL = vi.fn();
    }
  }

  if (typeof HTMLMediaElement !== 'undefined') {
    // jsdom doesn't implement media playback; the modal calls play() to
    // attach the stream. Stub to a resolved promise so no unhandled
    // rejection bubbles up.
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
      configurable: true,
      value: vi.fn(),
    });
  }

  if (typeof window !== 'undefined') {
    // jsdom's requestAnimationFrame is present in recent versions, but
    // guard anyway — the focus-trap effect uses it.
    if (typeof window.requestAnimationFrame !== 'function') {
      (window as any).requestAnimationFrame = (cb: FrameRequestCallback) =>
        setTimeout(() => cb(Date.now()), 0) as unknown as number;
    }
    if (typeof window.cancelAnimationFrame !== 'function') {
      (window as any).cancelAnimationFrame = (id: number) => clearTimeout(id as any);
    }
  }
}

function setSecureContext(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', {
    configurable: true,
    value,
  });
}

beforeEach(() => {
  installJsdomPolyfills();
  // Every test that doesn't explicitly exercise the insecure branch must
  // start in a secure context, otherwise startCamera() short-circuits into
  // the "requires secure (HTTPS)" branch before it ever reaches getUserMedia.
  setSecureContext(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFakeStream() {
  const stop = vi.fn();
  const track = { stop, kind: 'video', readyState: 'live' };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
  return { stream, track, stop };
}

function installMediaDevices(getUserMedia: () => Promise<MediaStream>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(getUserMedia) },
  });
}

function installNoMediaDevices() {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: undefined,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CameraCaptureModal', () => {
  it('stops every MediaStream track when the modal closes', async () => {
    const { stream, stop } = makeFakeStream();
    installMediaDevices(() => Promise.resolve(stream));

    const onClose = vi.fn();
    const onCapture = vi.fn();

    render(
      <CameraCaptureModal isOpen={true} onClose={onClose} onCapture={onCapture} />,
    );

    // Wait until the modal reaches the preview phase (video element appears).
    await waitFor(() => {
      expect(screen.getByLabelText('Camera preview')).toBeTruthy();
    });

    // Close via the header X.
    fireEvent.click(screen.getByLabelText('Close camera'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('shows the fallback message when camera permission is denied', async () => {
    const denial = new DOMException('Permission denied', 'NotAllowedError');
    installMediaDevices(() => Promise.reject(denial));

    const onClose = vi.fn();
    const onCapture = vi.fn();

    render(
      <CameraCaptureModal isOpen={true} onClose={onClose} onCapture={onCapture} />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Camera permission was denied/i),
      ).toBeTruthy();
    });

    expect(screen.getByText('Choose from library')).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('shows the fallback message when no camera exists', async () => {
    const notFound = new DOMException('No camera', 'NotFoundError');
    installMediaDevices(() => Promise.reject(notFound));

    render(
      <CameraCaptureModal
        isOpen={true}
        onClose={vi.fn()}
        onCapture={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/No camera found/i)).toBeTruthy();
    });
  });

  it('shows the fallback message when the camera is in use', async () => {
    const inUse = new DOMException('Camera busy', 'NotReadableError');
    installMediaDevices(() => Promise.reject(inUse));

    render(
      <CameraCaptureModal
        isOpen={true}
        onClose={vi.fn()}
        onCapture={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Camera is in use/i)).toBeTruthy();
    });
  });

  it('shows the fallback message in an insecure context (no mediaDevices)', async () => {
    installNoMediaDevices();

    render(
      <CameraCaptureModal
        isOpen={true}
        onClose={vi.fn()}
        onCapture={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Camera requires a secure/i),
      ).toBeTruthy();
    });
  });
});