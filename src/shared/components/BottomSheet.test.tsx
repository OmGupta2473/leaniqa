// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BottomSheet } from './BottomSheet';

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
});
