import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));

vi.mock('@/shared/utils/supabase', () => ({
  supabase: { rpc: m.rpc, from: m.from },
}));

import { gymOwnerService } from './gymOwnerService';

beforeEach(() => {
  m.rpc.mockReset();
  m.from.mockReset();
});

describe('gymOwnerService.getMemberDetail', () => {
  it('T-MD-1: maps RPC row to GymMember, preserves has_meal_access', async () => {
    m.rpc.mockResolvedValue({
      data: [
        {
          user_id: 'user-1',
          name: 'Alice',
          redeemed_at: '2026-11-01T00:00:00Z',
          premium_until: '2026-12-01T00:00:00Z',
          share_meal_data: true,
          share_workouts: true,
          share_name: true,
          consent_granted_at: '2026-11-01T00:00:00Z',
          consent_revoked_at: null,
          is_active: true,
          has_meal_access: true,
        },
      ],
      error: null,
    });

    const result = await gymOwnerService.getMemberDetail('gym-1', 'user-1');

    expect(m.rpc).toHaveBeenCalledWith('get_gym_member_detail', {
      p_gym_id: 'gym-1',
      p_member_user_id: 'user-1',
    });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      userId: 'user-1',
      name: 'Alice',
      hasMealAccess: true,
      isActive: true,
      shareWorkouts: true,
    });
  });

  it('T-MD-2: empty row → data: null (member not found, ok=true)', async () => {
    m.rpc.mockResolvedValue({ data: [], error: null });
    const result = await gymOwnerService.getMemberDetail('gym-1', 'missing');
    expect(result.ok).toBe(true);
    expect(result.data).toBeNull();
  });

  it('T-MD-3: not_gym_owner RPC error → mapped error', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'not_gym_owner', code: 'P0001' },
    });
    const result = await gymOwnerService.getMemberDetail('gym-1', 'user-1');
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('not_gym_owner');
  });

  it('T-MD-4: member_not_found RPC error → ok=true, data=null', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'member_not_found', code: 'P0001' },
    });
    const result = await gymOwnerService.getMemberDetail('gym-1', 'ghost');
    expect(result.ok).toBe(true);
    expect(result.data).toBeNull();
  });

  // Regression guard for the "owner mirror always locked" bug.
  //
  // Root cause: get_gym_member_detail (pre-20261229000001) was a legacy RPC
  // that read consent from promo_redemptions and did NOT return share_workouts
  // at all. gymOwnerService mapped the missing field to false via
  // `row.share_workouts === true`, so GymOwnerWorkoutMirrorPage saw
  // shareWorkouts=false and rendered "not shared" even when the member had
  // toggled gym_members.share_workouts = true.
  //
  // This test pins the coercion: an RPC row without the share_workouts key
  // MUST map to a boolean false (never undefined), because the page gate is
  // `member.shareWorkouts === true`.
  it('T-MD-5: RPC row without share_workouts → shareWorkouts coerced to false (regression)', async () => {
    m.rpc.mockResolvedValue({
      data: [
        {
          user_id: 'user-1',
          name: 'Om Gupta',
          redeemed_at: '2026-12-24T11:19:36Z',
          premium_until: null,
          membership_until: '2126-12-24T00:00:00Z',
          share_meal_data: true,
          share_name: true,
          // share_workouts intentionally absent — pre-migration shape
          consent_granted_at: '2026-12-29T07:57:25Z',
          consent_revoked_at: null,
          is_active: true,
          has_meal_access: true,
        },
      ],
      error: null,
    });

    const result = await gymOwnerService.getMemberDetail('gym-1', 'user-1');

    expect(result.ok).toBe(true);
    expect(result.data?.shareWorkouts).toBe(false);
    expect(typeof result.data?.shareWorkouts).toBe('boolean');
  });

  // Positive twin of T-MD-5: after the migration, get_gym_member_detail
  // returns share_workouts sourced from gym_members. Asserts the service
  // preserves `true` through to the page-facing GymMember, so
  // GymOwnerWorkoutMirrorPage.canFetchWorkouts becomes true and
  // useMemberWorkouts actually fires.
  it('T-MD-6: RPC row with share_workouts:true → shareWorkouts:true (post-migration)', async () => {
    m.rpc.mockResolvedValue({
      data: [
        {
          user_id: 'b1d69045-15b6-4617-9334-d1e558b2f418',
          name: 'Om Gupta',
          redeemed_at: '2026-12-24T11:19:36Z',
          premium_until: null,
          membership_until: '2126-12-24T00:00:00Z',
          share_meal_data: true,
          share_name: true,
          share_workouts: true,
          share_reports: true,
          share_body_stats: true,
          consent_granted_at: '2026-12-29T07:57:25Z',
          consent_revoked_at: null,
          is_active: true,
          has_meal_access: true,
        },
      ],
      error: null,
    });

    const result = await gymOwnerService.getMemberDetail(
      '5c3c93f9-e547-4d8d-8c98-7193527d1fa5',
      'b1d69045-15b6-4617-9334-d1e558b2f418',
    );

    expect(result.ok).toBe(true);
    expect(result.data?.shareWorkouts).toBe(true);
    expect(result.data?.isActive).toBe(true);
    expect(result.data?.hasMealAccess).toBe(true);
  });
});

describe('gymOwnerService.updateGym', () => {
  it('T-UG-1: happy path returns id/name/maxMembers', async () => {
    m.rpc.mockResolvedValue({
      data: [{ id: 'gym-1', name: 'Iron Temple', max_members: 10 }],
      error: null,
    });
    const result = await gymOwnerService.updateGym('gym-1', 'Iron Temple', 10);
    expect(m.rpc).toHaveBeenCalledWith('update_gym_settings', {
      p_gym_id: 'gym-1',
      p_name: 'Iron Temple',
      p_max_members: 10,
    });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ id: 'gym-1', name: 'Iron Temple', maxMembers: 10 });
  });

  it('T-UG-2: not_gym_owner error → mapped', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'not_gym_owner', code: '42501' },
    });
    const result = await gymOwnerService.updateGym('gym-1', 'X', 5);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('not_gym_owner');
  });

  it('T-UG-3: capacity_below_current error → mapped', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'capacity_below_current', code: 'P0001' },
    });
    const result = await gymOwnerService.updateGym('gym-1', 'X', 2);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('capacity_below_current');
  });

  it('T-UG-4: invalid_name error → mapped', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'invalid_name', code: 'P0001' },
    });
    const result = await gymOwnerService.updateGym('gym-1', '', 5);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('invalid_name');
  });
});

describe('gymOwnerService.generatePromoCode — max_active_codes', () => {
  it('T-GC-1: max_active_codes error → mapped', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'max_active_codes', code: 'P0001' },
    });
    const result = await gymOwnerService.generatePromoCode('gym-1');
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('max_active_codes');
    expect(result.error).toMatch(/2 active codes/);
  });
});

describe('gymOwnerService.togglePromoCode', () => {
  it('T-TC-1: happy path returns id/active', async () => {
    m.rpc.mockResolvedValue({
      data: [{ id: 'code-1', active: false }],
      error: null,
    });
    const result = await gymOwnerService.togglePromoCode('code-1', false);
    expect(m.rpc).toHaveBeenCalledWith('toggle_promo_code', {
      p_code_id: 'code-1',
      p_active: false,
    });
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ id: 'code-1', active: false });
  });

  it('T-TC-2: not_gym_owner error → mapped', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'not_gym_owner', code: '42501' },
    });
    const result = await gymOwnerService.togglePromoCode('code-1', false);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('not_gym_owner');
  });
});

describe('gymOwnerService — subscription_required', () => {
  it('T-SR-1: generatePromoCode maps subscription_required', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'subscription_required', code: 'P0001' },
    });
    const result = await gymOwnerService.generatePromoCode('gym-1');
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('subscription_required');
    expect(result.error).toMatch(/Your plan has ended/i);
  });

  it('T-SR-2: togglePromoCode maps subscription_required', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'subscription_required', code: 'P0001' },
    });
    const result = await gymOwnerService.togglePromoCode('code-1', false);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('subscription_required');
  });

  it('T-SR-3: updateGym maps subscription_required', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: 'subscription_required', code: 'P0001' },
    });
    const result = await gymOwnerService.updateGym('gym-1', 'X', 5);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('subscription_required');
  });

  });

describe('gymOwnerService — co-owner invite errors', () => {
  it.each([
    ['coowner_code_limit'],
    ['coowner_exists'],
    ['not_gym_owner'],
    ['subscription_required'],
  ])('createCoOwnerInvite maps %s', async (code) => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { message: code, code: 'P0001' },
    });
    const res = await gymOwnerService.createCoOwnerInvite('gym-1');
    expect(m.rpc).toHaveBeenCalledWith('create_coowner_code', { p_gym_id: 'gym-1'});
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe(code);
    expect(res.error).toBeTruthy();
  });
});

describe('co-owner code flow', () => {
  it('sends a normalized, trimmed code to the dedicated redemption RPC', async () => {
    m.rpc.mockResolvedValue({ data: 'redeemed', error: null });
    const result = await gymOwnerService.redeemCoOwnerInvite('  c-abcd  ');
    expect(m.rpc).toHaveBeenCalledWith('redeem_coowner_code', { p_code: 'C-ABCD' });
    expect(result.ok).toBe(true);
  });

  it.each([
    ['invalid_code', 'That co-owner code is invalid or no longer available.'],
    ['code_rate_limited', 'Too many attempts. Wait before trying another code.'],
    ['cannot_be_owner', 'You cannot join your own gym as a co-owner.'],
    ['already_member', 'You are already a member of this gym.'],
    ['already_coowner', 'You are already a co-owner of this gym.'],
    ['gym_paused', 'This gym is paused. Ask the owner to restore it.'],
  ])('shows the safe %s response', async (code, message) => {
    m.rpc.mockResolvedValue({ data: code, error: null });
    const result = await gymOwnerService.redeemCoOwnerInvite('wrong');
    expect(result.ok).toBe(false);
    expect(result.error).toBe(message);
  });
});

describe('gymOwnerService — co-owner management', () => {
  it('creates and revokes codes through dedicated RPCs', async () => {
    m.rpc.mockResolvedValueOnce({ data: 'C-NEWCODE', error: null });
    const created = await gymOwnerService.createCoOwnerInvite('gym-1');
    expect(m.rpc).toHaveBeenCalledWith('create_coowner_code', { p_gym_id: 'gym-1' });
    expect(created).toEqual({ ok: true, data: { code: 'C-NEWCODE' } });

    m.rpc.mockResolvedValueOnce({ data: null, error: null });
    const revoked = await gymOwnerService.revokeCoOwnerCode('code-1');
    expect(m.rpc).toHaveBeenCalledWith('revoke_coowner_code', { p_code_id: 'code-1' });
    expect(revoked).toEqual({ ok: true });
  });

  it('removes a specified co-owner and maps owner-only rejection', async () => {
    m.rpc.mockResolvedValueOnce({ data: null, error: null });
    const removed = await gymOwnerService.removeCoOwnerMember('gym-1', 'user-2');
    expect(m.rpc).toHaveBeenCalledWith('remove_coowner', { p_gym_id: 'gym-1', p_user_id: 'user-2' });
    expect(removed).toEqual({ ok: true });

    m.rpc.mockResolvedValueOnce({ data: null, error: { message: 'not_gym_owner', code: '42501' } });
    const rejected = await gymOwnerService.removeCoOwnerMember('gym-1', 'user-2');
    expect(rejected.ok).toBe(false);
    expect(rejected.errorCode).toBe('not_gym_owner');
  });

  it('leaves a co-owner role through the co-owner RPC', async () => {
    m.rpc.mockResolvedValue({ data: null, error: null });
    const left = await gymOwnerService.leaveAsCoOwner('gym-1');
    expect(m.rpc).toHaveBeenCalledWith('leave_as_coowner', { p_gym_id: 'gym-1' });
    expect(left).toEqual({ ok: true });
  });
});

describe('gymOwnerService — renewal notifications', () => {
  it('maps owner in-app renewal notifications', async () => {
    m.rpc.mockResolvedValue({
      data: [{
        id: 'notification-1',
        gym_id: 'gym-1',
        title: 'Gym renewal in 7 days',
        body: 'Renew soon.',
        kind: '7_days',
        read_at: null,
        created_at: '2026-12-24T00:00:00Z',
      }],
      error: null,
    });
    const result = await gymOwnerService.listInAppNotifications();
    expect(m.rpc).toHaveBeenCalledWith('list_gym_in_app_notifications');
    expect(result).toEqual([{
      id: 'notification-1',
      gymId: 'gym-1',
      title: 'Gym renewal in 7 days',
      body: 'Renew soon.',
      kind: '7_days',
      readAt: null,
      createdAt: '2026-12-24T00:00:00Z',
    }]);
  });
});
