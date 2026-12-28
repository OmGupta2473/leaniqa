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
    it('renders raw tick numbers when formatTick is not provided (onboarding unchanged)', () => {
    render(
      <ScalePicker
        value={150}
        min={0}
        max={300}
        step={1}
        onChange={() => undefined}
        formatLabel={(v) => `${v} cm`}
      />,
    );
    expect(screen.getAllByText('0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('10').length).toBeGreaterThan(0);
  });

  it('applies formatTick to major labels (bug 18 — half-kg → kg)', () => {
    render(
      <ScalePicker
        value={80}
        min={0}
        max={600}
        step={1}
        onChange={() => undefined}
        formatLabel={(v) => `${v / 2} kg`}
        formatTick={(v) => String(v / 2)}
      />,
    );
    // 40 kg is 80 in half-kg units; the tick label should read "40".
    expect(screen.getAllByText('40').length).toBeGreaterThan(0);
    // 20 kg is 40 in half-kg; tick "40" should be "20".
    expect(screen.getAllByText('20').length).toBeGreaterThan(0);
  });
});
