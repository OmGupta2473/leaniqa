// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useVisualViewport } from './useVisualViewport';

interface MockVisualViewport {
  height: number;
  addEventListener: (event: string, cb: EventListener) => void;
  removeEventListener: (event: string, cb: EventListener) => void;
}

describe('useVisualViewport — CSS variable writes', () => {
  let vvListeners: Record<string, EventListener[]>;

  beforeEach(() => {
    vvListeners = { resize: [], scroll: [] };

    const mock: MockVisualViewport = {
      height: 800,
      addEventListener: (event, cb) => {
        (vvListeners[event] ??= []).push(cb);
      },
      removeEventListener: (event, cb) => {
        vvListeners[event] = (vvListeners[event] ?? []).filter((l) => l !== cb);
      },
    };

    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: mock,
    });
  });

  afterEach(() => {
    document.documentElement.style.removeProperty('--vvh');
    document.documentElement.style.removeProperty('--keyboard-inset');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).visualViewport;
  });

  it('writes --vvh and --keyboard-inset on mount', () => {
    renderHook(() => useVisualViewport());

    const vvh = document.documentElement.style.getPropertyValue('--vvh');
    const inset = document.documentElement.style.getPropertyValue('--keyboard-inset');

    expect(vvh).toBe('800px');
    // jsdom's window.innerHeight defaults to 768; offset = max(0, 768 - 800) = 0.
    expect(inset).toBe('0px');
  });

  it('updates CSS variables when visualViewport shrinks (keyboard opens)', () => {
    const { unmount } = renderHook(() => useVisualViewport());

    // Simulate keyboard: shrink visible height.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window.visualViewport as any).height = 500;
    vvListeners.resize.forEach((l) => l(new Event('resize')));

    expect(document.documentElement.style.getPropertyValue('--vvh')).toBe('500px');
    // window.innerHeight still 768 → offset = 268
    expect(
      document.documentElement.style.getPropertyValue('--keyboard-inset'),
    ).toBe('268px');

    unmount();
  });

  it('removes visualViewport listeners on unmount', () => {
    const before = vvListeners.resize.length;
    const { unmount } = renderHook(() => useVisualViewport());
    expect(vvListeners.resize.length).toBe(before + 1);
    unmount();
    expect(vvListeners.resize.length).toBe(before);
    expect(vvListeners.scroll.length).toBe(0);
  });
});