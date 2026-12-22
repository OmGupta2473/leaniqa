import { describe, expect, it } from 'vitest';
import { gymErrorCode } from './gymService';

describe('gym service error mapping', () => {
  it.each([
    'not_authenticated','not_gym_owner','subscription_required','gym_paused','invalid_code',
    'code_rate_limited','plan_required','already_member','request_pending','request_not_found',
    'request_not_pending','member_not_sharing','member_not_found','invalid_name',
    'name_consent_required','gym_request_limit','cannot_join_own_gym','subscription_exists',
    'gym_not_resumable','rate_limited',
  ] as const)('maps %s', (code) => expect(gymErrorCode(`RPC error: ${code}`)).toBe(code));
  it('maps connection errors and unknown server errors', () => {
    expect(gymErrorCode('Failed to fetch')).toBe('network');
    expect(gymErrorCode('unrecognized backend failure')).toBe('unknown');
  });
});
