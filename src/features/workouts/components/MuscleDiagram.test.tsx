// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MUSCLE_REGIONS, MuscleDiagram } from './MuscleDiagram';
import { WORKOUT_MUSCLES } from '../constants/taxonomy';

describe('MuscleDiagram', () => {
  it('defines exactly one region path for each of the 23 muscles', () => {
    expect(MUSCLE_REGIONS).toHaveLength(23);
    expect(new Set(MUSCLE_REGIONS.map((region) => region.id)).size).toBe(23);
    for (const muscle of WORKOUT_MUSCLES) {
      expect(MUSCLE_REGIONS.some((region) => region.id === muscle)).toBe(true);
    }
  });

  it('renders the front view and marks primary and secondary regions', () => {
    const { container } = render(
      <MuscleDiagram
        muscle="mid_chest"
        secondary={['upper_chest', 'front_delts']}
        size={96}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('data-view')).toBe('front');
    expect(svg?.getAttribute('width')).toBe('96');

    const primary = svg?.querySelector('#mid_chest');
    expect(primary?.getAttribute('fill')).toBe('#FF453A');
    expect(primary?.getAttribute('fill-opacity')).toBe('1');

    const secondary = svg?.querySelector('#upper_chest');
    expect(secondary?.getAttribute('fill')).toBe('#FF453A');
    expect(secondary?.getAttribute('fill-opacity')).toBe('0.45');
  });

  it('renders posterior muscles from the back view', () => {
    const { container } = render(
      <MuscleDiagram muscle="lats" secondary={['mid_back']} />,
    );
    expect(container.querySelector('svg')?.getAttribute('data-view')).toBe('back');
    expect(container.querySelector('#lats')?.getAttribute('fill')).toBe('#FF453A');
    expect(container.querySelector('#mid_back')?.getAttribute('fill-opacity')).toBe('0.45');
  });

  it('uses no third-party SVG asset', () => {
    const { container } = render(<MuscleDiagram muscle="core" />);
    expect(container.querySelector('svg')?.querySelector('use')).toBeNull();
    expect(container.querySelector('svg')?.querySelector('image')).toBeNull();
  });
});
