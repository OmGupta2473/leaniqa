import { describe, expect, it } from 'vitest';
import { gymErrorCode, buildGymPaymentRequest } from './gymService';

describe('Gym payment request building', () => {
  it('uses gym_id for existing gyms', () => {
    expect(buildGymPaymentRequest('gym-123', 'ignored')).toEqual({ gym_id: 'gym-123' });
  });
  it('trims the name and sends name for new-gym checkout', () => {
    expect(buildGymPaymentRequest(undefined, '  Unique Gym 342  ')).toEqual({ name: 'Unique Gym 342' });
  });
});

describe('gym service error mapping', () => {
  it.each([
    'not_authenticated','not_gym_owner','subscription_required','gym_paused','invalid_code',
    'code_rate_limited','plan_required','already_member','request_pending','request_not_found',
    'request_not_pending','member_not_sharing','member_not_found','invalid_name',
    'name_consent_required','gym_request_limit','cannot_join_own_gym','subscription_exists',
    'gym_not_resumable','rate_limited','active_subscription_exists','one_time_period_active',
    'one_time_order_pending','payment_misconfiguration','razorpay_create_failed','order_not_found',
    'invalid_signature','payment_not_captured','payment_verification_failed','payment_apply_failed',
  ] as const)('maps %s', (code) => expect(gymErrorCode(`RPC error: ${code}`)).toBe(code));
  it('maps connection errors and unknown server errors', () => {
    expect(gymErrorCode('Failed to fetch')).toBe('network');
    expect(gymErrorCode('unrecognized backend failure')).toBe('unknown');
  });
  it('shows a migration setup error when PostgREST cannot find a Gym RPC', () => {
    expect(gymErrorCode('Could not find the function public.gym_privacy_list_owned', 'PGRST202')).toBe('gym_setup_required');
    expect(gymErrorCode('function public.gym_privacy_list_owned does not exist', '42883')).toBe('gym_setup_required');
  });
});
