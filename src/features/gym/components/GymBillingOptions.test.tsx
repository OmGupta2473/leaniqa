// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { GymBillingOptions } from './GymBillingOptions';

describe('GymBillingOptions', () => {
  it('explains recurring and one-time billing and runs the chosen action', () => {
    const subscribe = vi.fn();
    const oneMonth = vi.fn();
    render(<GymBillingOptions onSubscribe={subscribe} onOneMonth={oneMonth} />);
    expect(screen.getByText('Subscribe ₹149/month')).toBeInTheDocument();
    expect(screen.getByText('Renews monthly until you cancel.')).toBeInTheDocument();
    expect(screen.getByText('Pay for one month ₹149')).toBeInTheDocument();
    expect(screen.getByText('One payment. Access for 30 days, with no auto-renewal.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay once' }));
    expect(subscribe).toHaveBeenCalledOnce();
    expect(oneMonth).toHaveBeenCalledOnce();
  });
});
