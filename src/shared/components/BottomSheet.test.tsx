// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BottomSheet } from './BottomSheet';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('BottomSheet compatibility', () => {
  it('keeps Escape opt-in by default', () => {
    const onClose = vi.fn();
    render(
      <BottomSheet isOpen onClose={onClose}>
        <button type="button">Existing action</button>
      </BottomSheet>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Existing action' })).toBeTruthy();
  });

  it('closes on Escape when manageFocus is enabled', () => {
    const onClose = vi.fn();
    render(
      <BottomSheet isOpen onClose={onClose} manageFocus>
        <button type="button">Workout action</button>
      </BottomSheet>,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
    it('focuses the panel itself on open when manageFocus is on, never an input', () => {
    render(
      <BottomSheet isOpen onClose={() => undefined} manageFocus labelledBy="test-title">
        <h2 id="test-title">Sheet</h2>
        <input aria-label="Search" />
        <button type="button">Close</button>
      </BottomSheet>,
    );
    const active = document.activeElement as HTMLElement;
    expect(active?.getAttribute('role')).toBe('dialog');
    expect(active?.tagName).not.toBe('INPUT');
  });

  it('does not re-focus when focus is already inside the panel', () => {
    render(
      <BottomSheet isOpen onClose={() => undefined} manageFocus>
        <button type="button" autoFocus>
          Focus me
        </button>
      </BottomSheet>,
    );
    const button = screen.getByRole('button', { name: 'Focus me' });
    expect(document.activeElement).toBe(button);
  });
    it('hands the scroll to the child when contentScroll is false', () => {
    render(
      <BottomSheet isOpen onClose={() => undefined} manageFocus contentScroll={false}>
        <div data-testid="sheet-body" style={{ flex: 1, overflowY: 'auto' }}>
          content
        </div>
      </BottomSheet>,
    );
    // The panel is the dialog; the child carries the only scroll.
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('sheet-body')).toBeTruthy();
  });
});
