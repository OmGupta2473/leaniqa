import { supabase } from '@/shared/utils/supabase';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface OwnedGym {
  id: string;
  name: string;
  createdAt: string;
  /** 'creator' for the user who created the gym, 'co_owner' for added owners. */
  role: 'creator' | 'co_owner';
  /** Current member cap (gyms.max_members); null means unlimited. */
  maxMembers: number | null;
  /** True when no owner of this gym has an active paid plan. */
  paused: boolean;
}

export interface PromoCodeRow {
  id: string;
  gymId: string;
  code: string;
  durationDays: number;
  maxRedemptions: number | null;
  currentRedemptions: number;
  active: boolean;
  createdAt: string;
}

export interface GymMember {
  userId: string;
  /** null when the member's profile row is missing or name is unset. */
  name: string | null;
  redeemedAt: string;
  /**
   * Promo membership end (promo_redemptions.membership_until; falls back to
   * the legacy premium_until column during rollout).
   */
  membershipUntil: string;
  shareMealData: boolean;
  shareWorkouts: boolean;
  /** True when the member consented to share their name. Optional so existing
   *  callers that never read it do not have to set it. */
  shareName?: boolean;
  consentGrantedAt: string | null;
  consentRevokedAt: string | null;
  /** computed at read time: membershipUntil > now */
  isActive: boolean;
  /** computed at read time: shareMealData && isActive — the R1 gate */
  hasMealAccess: boolean;
}

export interface MemberActivityRow {
  memberUserId: string;
  mealId: string;
  mealTime: string;
  mealText: string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  mealSlot: string | null;
  targetKcal: number | null;
  proteinTarget: number | null;
  carbsTarget: number | null;
  fatTarget: number | null;
}

export interface MemberWeeklyReportRow {
  memberUserId: string;
  weekStart: string;
  weekEnd: string;
  daysWithMeals: number;
  totalCalories: number;
  avgCalories: number;
  totalProteinG: number;
  avgProteinG: number;
  totalCarbsG: number;
  avgCarbsG: number;
  totalFatG: number;
  avgFatG: number;
  weeklyScore: number;
  confidence: string;
}

export interface GymTeamMember {
  userId: string;
  name: string;
  role: 'owner' | 'coowner';
}
export interface CoOwnerCode { id: string; code: string | null; status: 'unused' | 'used' | 'revoked'; redeemedByName: string | null; redeemedByUserId: string | null; createdAt: string }

export interface GymInAppNotification {
  id: string;
  gymId: string;
  title: string;
  body: string;
  kind: '7_days' | '3_days' | '1_day' | 'expiry';
  readAt: string | null;
  createdAt: string;
}

export type GymOwnerErrorCode =
  | 'not_authenticated'
  | 'not_gym_owner'
  | 'not_gym_admin'
  | 'not_coowner'
  | 'coowner_exists'
  | 'invalid_or_expired'
  | 'cannot_be_owner'
  | 'already_member'
  | 'already_coowner'
  | 'invalid_range'
  | 'member_not_shareable'
  | 'member_not_found'
  | 'invalid_duration_v1'
  | 'invalid_max_redemptions_v1'
  | 'custom_code_not_allowed_v1'
  | 'code_generation_failed'
  | 'not_subscribed'
  | 'already_owner'
  | 'invalid_gym_name'
  | 'email_required'
  | 'invalid_name'
  | 'invalid_capacity'
  | 'capacity_below_current'
  | 'max_active_codes'
  | 'subscription_required'
  | 'coowner_code_limit'
  | 'coowner_code_not_found'
  | 'code_rate_limited'
  | 'invalid_code'
  | 'gym_paused'
  | 'network'
  | 'unknown';

export interface GymOwnerResult<T> {
  ok: boolean;
  data?: T;
  errorCode?: GymOwnerErrorCode;
  error?: string;
}

// ─── Implementation ────────────────────────────────────────────────────────

export const gymOwnerService = {
  async listInAppNotifications(): Promise<GymInAppNotification[]> {
    const { data, error } = await supabase.rpc('list_gym_in_app_notifications');
    if (error) {
      console.error('[gymOwnerService] listInAppNotifications', error.code, error.message);
      return [];
    }
    return ((data ?? []) as Array<{
      id: string; gym_id: string; title: string; body: string; kind: GymInAppNotification['kind'];
      read_at: string | null; created_at: string;
    }>).map((row) => ({
      id: row.id,
      gymId: row.gym_id,
      title: row.title,
      body: row.body,
      kind: row.kind,
      readAt: row.read_at,
      createdAt: row.created_at,
    }));
  },
  /** Gym list for the current owner. RPC-enforced (list_my_gyms). */
async listOwnedGyms(): Promise<OwnedGym[]> {
  const { data, error } = await supabase.rpc('list_my_gyms');
  if (error) {
    console.error('[gymOwnerService] listOwnedGyms', error.code, error.message);
    return [];
  }
  const rows = (data ?? []) as Array<{
    id: string;
    name: string;
    created_at: string;
    role: 'creator' | 'co_owner';
    max_members: number | null;
    paused: boolean;
  }>;
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      role: r.role === 'creator' ? ('creator' as const) : ('co_owner' as const),
      maxMembers: r.max_members,
      paused: r.paused,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  /**
   * Self-serve gym creation. Gated server-side on
   * current_user_has_paid_tier() — grandfathered promo_active users and free
   * users receive 'not_subscribed'. On success the caller should invalidate
   * the owned-gyms query and navigate to /gym.
   */
  async createGym(name: string): Promise<GymOwnerResult<{ id: string; name: string }>> {
    const { data, error } = await supabase.rpc('create_gym', { p_name: name });
    if (error) return mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: false, errorCode: 'unknown', error: 'Empty response.' };
    return { ok: true, data: { id: row.gym_id, name: row.gym_name } };
  },

  /**
   * Owner-only settings update. Server enforces owner via is_gym_owner and
   * rejects capacity < current active members. Caller should optimistically
   * update ['gymOwned'] and roll back on !ok.
   */
  async updateGym(
    gymId: string,
    name: string,
    maxMembers: number | null,
  ): Promise<GymOwnerResult<{ id: string; name: string; maxMembers: number | null }>> {
    const { data, error } = await supabase.rpc('update_gym_settings', {
      p_gym_id: gymId,
      p_name: name,
      p_max_members: maxMembers,
    });
    if (error) return mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: false, errorCode: 'unknown', error: 'Empty response.' };
    return {
      ok: true,
      data: { id: row.id, name: row.name, maxMembers: row.max_members },
    };
  },

  /** Codes for one owned gym. Owner RLS on promo_codes enforces the gate. */
  async listPromoCodes(gymId: string): Promise<PromoCodeRow[]> {
    const { data, error } = await supabase
      .from('promo_codes')
      .select('id, gym_id, code, duration_days, max_redemptions, current_redemptions, active, created_at')
      .eq('gym_id', gymId)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[gymOwnerService] listPromoCodes', error.code, error.message);
      return [];
    }
    return (data ?? []).map((r) => ({
      id: r.id,
      gymId: r.gym_id,
      code: r.code,
      durationDays: r.duration_days,
      maxRedemptions: r.max_redemptions,
      currentRedemptions: r.current_redemptions,
      active: r.active,
      createdAt: r.created_at,
    }));
  },

  /**
   * v1 policy: server-side generation only. The RPC enforces 30-day duration,
   * 5-redemption cap, and no custom code. The client has no params to pass —
   * this is intentional so the sheet has one button and no configurable input.
   */
  async generatePromoCode(gymId: string): Promise<GymOwnerResult<{ id: string; code: string }>> {
    const { data, error } = await supabase.rpc('generate_promo_code', {
      p_gym_id: gymId,
    });
    if (error) return mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: false, errorCode: 'unknown', error: 'Empty response.' };
    return { ok: true, data: { id: row.promo_code_id, code: row.code } };
  },

  /**
   * Owner-only active toggle. Server enforces owner via is_gym_owner on the
   * code's gym. Caller should optimistically flip ['gymCodes', gymId] and
   * roll back on !ok.
   */
  async togglePromoCode(
    codeId: string,
    active: boolean,
  ): Promise<GymOwnerResult<{ id: string; active: boolean }>> {
    const { data, error } = await supabase.rpc('toggle_promo_code', {
      p_code_id: codeId,
      p_active: active,
    });
    if (error) return mapRpcError(error);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { ok: false, errorCode: 'unknown', error: 'Empty response.' };
    return { ok: true, data: { id: row.id, active: row.active } };
  },

  /**
   * Member list for one owned gym, with display names from profiles.
   * Owner gate + profiles join happen server-side inside the RPC; no
   * profiles SELECT policy is opened to gym owners.
   */
  async listGymMembers(gymId: string): Promise<GymMember[]> {
    const { data, error } = await supabase.rpc('list_gym_members', {
      p_gym_id: gymId,
    });
    if (error) {
      console.error('[gymOwnerService] listGymMembers', error.code, error.message);
      return [];
    }
    const now = Date.now();
    const rows = (data ?? []) as Array<{
      user_id: string;
      name: string | null;
      redeemed_at: string;
      membership_until?: string;
      premium_until?: string;
      share_meal_data: boolean;
      share_workouts?: boolean;
      consent_granted_at: string | null;
      consent_revoked_at: string | null;
    }>;
    return rows.map((r) => {
      const end = r.membership_until ?? r.premium_until ?? '';
      const isActive = new Date(end).getTime() > now;
      return {
        userId: r.user_id,
        name: r.name,
        redeemedAt: r.redeemed_at,
        membershipUntil: end,
        shareMealData: r.share_meal_data,
        shareWorkouts: r.share_workouts === true,
        consentGrantedAt: r.consent_granted_at,
        consentRevokedAt: r.consent_revoked_at,
        isActive,
        hasMealAccess: r.share_meal_data && isActive,
      };
    });
  },

  /** Meal activity for one gym, filtered server-side by R1. Audited. */
  async getMemberActivity(
    gymId: string,
    memberId: string,
    sinceIso: string,
    untilIso: string,
  ): Promise<GymOwnerResult<MemberActivityRow[]>> {
    const { data, error } = await supabase.rpc('get_gym_member_activity', {
      p_gym_id: gymId,
      p_member_user_id: memberId,
      p_since: sinceIso,
      p_until: untilIso,
    });
    if (error) return mapRpcError(error);
    const rows = (data ?? []) as Array<{
      member_user_id: string;
      meal_id: string;
      meal_time: string;
      meal_text: string;
      calories: number | string;
      protein: number | string;
      fat: number | string;
      carbs: number | string;
      fiber: number | string;
      meal_slot: string | null;
      target_kcal: number | string | null;
      protein_target: number | string | null;
      carbs_target: number | string | null;
      fat_target: number | string | null;
    }>;
    const toNum = (v: number | string | null): number | null =>
      v == null ? null : Number(v);
    return {
      ok: true,
      data: rows.map((r) => ({
        memberUserId: r.member_user_id,
        mealId: r.meal_id,
        mealTime: r.meal_time,
        mealText: r.meal_text,
        calories: Number(r.calories),
        protein: Number(r.protein),
        fat: Number(r.fat),
        carbs: Number(r.carbs),
        fiber: Number(r.fiber),
        mealSlot: r.meal_slot,
        targetKcal: toNum(r.target_kcal),
        proteinTarget: toNum(r.protein_target),
        carbsTarget: toNum(r.carbs_target),
        fatTarget: toNum(r.fat_target),
      })),
    };
  },

  /** Weekly reports for one gym, filtered server-side by R1. Audited. */
  async getMemberWeeklyReports(
    gymId: string,
    memberId: string,
    sinceDate: string,
    untilDate: string,
  ): Promise<GymOwnerResult<MemberWeeklyReportRow[]>> {
    const { data, error } = await supabase.rpc('get_gym_member_weekly_reports', {
      p_gym_id: gymId,
      p_member_user_id: memberId,
      p_since_date: sinceDate,
      p_until_date: untilDate,
    });
    if (error) return mapRpcError(error);
    const rows = (data ?? []) as Array<{
      member_user_id: string;
      week_start: string;
      week_end: string;
      days_with_meals: number;
      total_calories: number | string;
      avg_calories: number | string;
      total_protein_g: number | string;
      avg_protein_g: number | string;
      total_carbs_g?: number | string | null;
      avg_carbs_g?: number | string | null;
      total_fat_g?: number | string | null;
      avg_fat_g?: number | string | null;
      weekly_score: number;
      confidence: string;
    }>;
    const num = (v: number | string | null | undefined): number =>
      v == null ? 0 : Number(v);
    return {
      ok: true,
      data: rows.map((r) => ({
        memberUserId: r.member_user_id,
        weekStart: r.week_start,
        weekEnd: r.week_end,
        daysWithMeals: r.days_with_meals,
        totalCalories: Number(r.total_calories),
        avgCalories: Number(r.avg_calories),
        totalProteinG: Number(r.total_protein_g),
        avgProteinG: Number(r.avg_protein_g),
        totalCarbsG: num(r.total_carbs_g),
        avgCarbsG: num(r.avg_carbs_g),
        totalFatG: num(r.total_fat_g),
        avgFatG: num(r.avg_fat_g),
        weeklyScore: r.weekly_score,
        confidence: r.confidence,
      })),
    };
    
  },
    /**
   * Single-member fetch for the owner detail page. Replaces the previous
   * "fetch all members + find()" pattern so the detail page does not depend
   * on the full member list being loaded or paginated. Writes a
   * 'member_viewed' audit row server-side.
   *
   * Returns { ok: true, data: null } when the member is not found (a
   * well-defined state, not an error). RPC errors are mapped like the rest
   * of this service.
   */
  async getGymTeam(gymId: string): Promise<GymTeamMember[]> {
    const { data, error } = await supabase.rpc('get_gym_team', { p_gym_id: gymId });
    if (error) {
      console.error('[gymOwnerService] getGymTeam', error.code, error.message);
      return [];
    }
    const rows = (data ?? []) as Array<{ user_id: string; name: string; role: string }>;
    return rows.map((r) => ({
      userId: r.user_id,
      name: r.name,
      role: r.role as 'owner' | 'coowner',
    }));
  },

  async createCoOwnerInvite(gymId: string): Promise<GymOwnerResult<{ code: string }>> {
    const { data, error } = await supabase.rpc('create_coowner_code', { p_gym_id: gymId });
    if (error) return mapRpcError(error);
    return { ok: true, data: { code: data as string } };
  },

  async listCoOwnerCodes(gymId: string): Promise<CoOwnerCode[]> {
    const { data, error } = await supabase.rpc('list_coowner_codes', { p_gym_id: gymId });
    if (error) { console.error('[gymOwnerService] listCoOwnerCodes', error); return []; }
    return ((data ?? []) as Array<{code_id:string;code:string|null;status:string;redeemed_by_name:string|null;redeemed_by_user_id:string|null;created_at:string}>).map((row) => ({ id: row.code_id, code: row.code, status: row.status as CoOwnerCode['status'], redeemedByName: row.redeemed_by_name, redeemedByUserId: row.redeemed_by_user_id, createdAt: row.created_at }));
  },

  async revokeCoOwnerCode(codeId: string): Promise<GymOwnerResult<void>> {
    const { error } = await supabase.rpc('revoke_coowner_code', { p_code_id: codeId });
    if (error) return mapRpcError(error);
    return { ok: true };
  },

  async removeCoOwnerMember(gymId: string, userId: string): Promise<GymOwnerResult<void>> {
    const { error } = await supabase.rpc('remove_coowner', { p_gym_id: gymId, p_user_id: userId });
    if (error) return mapRpcError(error);
    return { ok: true };
  },

  async revokeCoOwnerInvite(gymId: string): Promise<GymOwnerResult<void>> {
    const { error } = await supabase.rpc('revoke_coowner_invite', { p_gym_id: gymId });
    if (error) return mapRpcError(error);
    return { ok: true };
  },

  async removeCoOwner(gymId: string): Promise<GymOwnerResult<void>> {
    const { error } = await supabase.rpc('remove_coowner', { p_gym_id: gymId });
    if (error) return mapRpcError(error);
    return { ok: true };
  },

  async leaveAsCoOwner(gymId: string): Promise<GymOwnerResult<void>> {
    const { error } = await supabase.rpc('leave_as_coowner', { p_gym_id: gymId });
    if (error) return mapRpcError(error);
    return { ok: true };
  },

  async redeemCoOwnerInvite(code: string): Promise<GymOwnerResult<void>> {
    const { data, error } = await supabase.rpc('redeem_coowner_code', { p_code: code.trim().toUpperCase() });
    if (error) return mapRpcError(error);
    if (data === 'invalid_code') return { ok: false, errorCode: 'invalid_code', error: friendly('invalid_code') };
    if (data === 'code_rate_limited') return { ok: false, errorCode: 'code_rate_limited', error: friendly('code_rate_limited') };
    if (data === 'cannot_be_owner') return { ok: false, errorCode: 'cannot_be_owner', error: friendly('cannot_be_owner') };
    if (data === 'already_member') return { ok: false, errorCode: 'already_member', error: friendly('already_member') };
    if (data === 'already_coowner') return { ok: false, errorCode: 'already_coowner', error: friendly('already_coowner') };
    if (data === 'gym_paused') return { ok: false, errorCode: 'gym_paused', error: friendly('gym_paused') };
    if (data === 'not_authenticated') return { ok: false, errorCode: 'not_authenticated', error: friendly('not_authenticated') };
    return { ok: true };
  },

  async getMemberDetail(
    gymId: string,
    memberId: string,
  ): Promise<GymOwnerResult<GymMember | null>> {
    const { data, error } = await supabase.rpc('get_gym_member_detail', {
      p_gym_id: gymId,
      p_member_user_id: memberId,
    });
    if (error) {
      const msg = (error.message ?? '').toLowerCase();
      if (msg.includes('member_not_found')) {
        return { ok: true, data: null };
      }
      return mapRpcError(error);
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | {
          user_id: string;
          name: string | null;
          redeemed_at: string;
          membership_until?: string;
          premium_until?: string;
          share_meal_data: boolean;
          share_workouts?: boolean;
          share_name: boolean;
          consent_granted_at: string | null;
          consent_revoked_at: string | null;
          is_active: boolean;
          has_meal_access: boolean;
        }
      | null
      | undefined;
    if (!row) return { ok: true, data: null };
    const end = row.membership_until ?? row.premium_until ?? '';
    return {
      ok: true,
      data: {
        userId: row.user_id,
        name: row.name,
        redeemedAt: row.redeemed_at,
        membershipUntil: end,
        shareMealData: row.share_meal_data,
        shareWorkouts: row.share_workouts === true,
        shareName: row.share_name === true,
        consentGrantedAt: row.consent_granted_at,
        consentRevokedAt: row.consent_revoked_at,
        isActive: row.is_active,
        hasMealAccess: row.has_meal_access,
      },
    };
  },
};

// ─── Error mapping ─────────────────────────────────────────────────────────
function mapRpcError(error: { message?: string; code?: string }): GymOwnerResult<never> {
  const msg = (error.message ?? '').toLowerCase();
  const known: GymOwnerErrorCode[] = [
    'not_authenticated',
    'not_gym_owner',
    'not_gym_admin',
    'not_coowner',
    'coowner_exists',
    'invalid_or_expired',
    'cannot_be_owner',
    'already_member',
    'already_coowner',
    'invalid_range',
    'member_not_shareable',
    'member_not_found',
    'invalid_duration_v1',
    'invalid_max_redemptions_v1',
    'custom_code_not_allowed_v1',
    'code_generation_failed',
    'not_subscribed',
    'already_owner',
    'invalid_gym_name',
    'email_required',
    'invalid_name',
    'invalid_capacity',
    'capacity_below_current',
    'max_active_codes',
    'subscription_required',
    'coowner_code_limit','coowner_code_not_found','code_rate_limited','invalid_code','gym_paused',
  ];
  for (const code of known) {
    if (msg.includes(code)) return { ok: false, errorCode: code, error: friendly(code) };
  }
  console.error('[gymOwnerService] unmapped RPC error', error.code, error.message);
  return { ok: false, errorCode: 'unknown', error: 'Something went wrong. Please try again.' };
}

function friendly(code: GymOwnerErrorCode): string {
  switch (code) {
    case 'not_authenticated': return 'Please sign in again.';
    case 'not_gym_owner': return 'You do not own this gym.';
    case 'invalid_range': return 'The selected date range is invalid.';
    case 'invalid_duration_v1': return 'Duration is fixed to 30 days in this version.';
    case 'invalid_max_redemptions_v1': return 'Redemption limit is fixed to 5 in this version.';
    case 'custom_code_not_allowed_v1': return 'Custom codes are not available in this version.';
    case 'code_generation_failed': return 'Could not generate a unique code. Try again.';
    case 'not_subscribed': return 'Subscribe to create a gym.';
    case 'already_owner': return 'You already own a gym.';
    case 'invalid_gym_name': return 'Gym name must be between 1 and 120 characters.';
    case 'email_required': return 'Link an email to your account to create a gym.';
    case 'invalid_name': return 'Gym name cannot be empty.';
    case 'invalid_capacity': return 'Capacity must be at least 1.';
    case 'capacity_below_current': return 'Capacity cannot be lower than your current active member count.';
    case 'max_active_codes': return 'You already have 2 active codes. One must fill up or be turned off before generating another.';
    case 'subscription_required': return 'Your plan has ended. Upgrade to Discipline or above to manage your gym.';
    case 'not_gym_admin': return 'You are not an admin of this gym.';
    case 'not_coowner': return 'You are not the co-owner of this gym.';
    case 'coowner_exists': return 'This gym already has a co-owner.';
    case 'coowner_code_limit': return 'This gym already has five unused co-owner codes.';
    case 'coowner_code_not_found': return 'That unused co-owner code is no longer available.';
    case 'code_rate_limited': return 'Too many attempts. Wait before trying another code.';
    case 'invalid_code': return 'That co-owner code is invalid or no longer available.';
    case 'gym_paused': return 'This gym is paused. Ask the owner to restore it.';
    case 'invalid_or_expired': return 'This invite code is invalid or has expired.';
    case 'cannot_be_owner': return 'You cannot join your own gym as a co-owner.';
    case 'already_member': return 'You are already a member of this gym.';
    case 'already_coowner': return 'You are already a co-owner of this gym.';
    case 'network': return 'Check your connection and try again.';
        case 'member_not_shareable': return 'This member has not consented to share data, or their access has ended.';
    case 'member_not_found': return 'This member is not part of your gym.';
    default: return 'Something went wrong.';
  }
}
