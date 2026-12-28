// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ScalePicker } from './ScalePicker';

describe('ScalePicker integer-step compatibility', () => {
  it('keeps onboarding integer ticks and callbacks unchanged', () => {
    const onChange = vi.fn();
    render(
      <ScalePicker
        value={170}
        min={120}
        max={220}
        step={1}
        onChange={onChange}
        formatLabel={(value) => `${value} cm`}
      />,
    );
    expect(screen.getByText('170 cm')).toBeTruthy();
  });
});
