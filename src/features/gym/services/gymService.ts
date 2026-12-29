import { supabase } from '@/shared/utils/supabase';
import type { DbMealLog, DbWeeklyReport } from '@/shared/types/supabase';

export type GymErrorCode = 'not_authenticated' | 'not_gym_owner' | 'subscription_required' | 'gym_paused' | 'invalid_code' | 'code_rate_limited' | 'plan_required' | 'already_member' | 'request_pending' | 'request_not_found' | 'request_not_pending' | 'member_not_sharing' | 'member_not_found' | 'invalid_name' | 'invalid_request' | 'invalid_amount' | 'name_taken' | 'name_consent_required' | 'gym_request_limit' | 'cannot_join_own_gym' | 'subscription_exists' | 'gym_not_resumable' | 'rate_limited' | 'gym_create_failed' | 'subscription_attach_failed' | 'razorpay_cancel_failed' | 'gym_setup_required' | 'active_subscription_exists' | 'one_time_period_active' | 'one_time_order_pending' | 'payment_misconfiguration' | 'db_error' | 'server_error' | 'razorpay_create_failed' | 'razorpay_order_invalid' | 'order_register_failed' | 'order_not_found' | 'invalid_signature' | 'payment_not_captured' | 'payment_verification_failed' | 'payment_apply_failed' | 'network' | 'unknown';
export type GymResult<T> = { ok: true; data: T; code?: undefined; message?: undefined } | { ok: false; code: GymErrorCode; message: string; data?: undefined };
export interface GymRow { gym_id: string; gym_name: string; gym_status: string; billing_status: string; current_period_end: string | null; cancel_at_cycle_end: boolean; last_payment_status: string | null; join_code: string | null; member_count: number | null; }
export interface GymMemberRow { user_id: string; display_name: string; joined_at: string; share_name: boolean; share_meals: boolean; share_reports: boolean; share_body_stats: boolean; share_workouts: boolean; plan_active: boolean; }
export interface GymStateRow { gym_id: string; gym_name: string; membership_status: string | null; request_status: string | null; request_id: string | null; joined_at: string | null; share_name: boolean; share_meals: boolean; share_reports: boolean; share_body_stats: boolean; share_workouts: boolean; gym_paused: boolean; requested_at: string | null; }
export interface JoinRequestRow { request_id: string; user_id: string; requester_name: string; requested_at: string; share_name: boolean; share_meals: boolean; share_reports: boolean; share_body_stats: boolean; share_workouts: boolean; }
export interface GymMemberMealContext { joined_at: string; goal_type: 'cut' | 'recomp' | 'bulk' | null; target_kcal: number | null; protein_target: number | null; carbs_target: number | null; fat_target: number | null; first_meal_date: string | null; }
export interface GymMemberDailyMetric { user_id: string; date: string; target_calories: number; actual_calories: number; target_protein: number; actual_protein: number; score: number; goal_type: 'cut' | 'recomp' | 'bulk' | null; }
export interface GymMemberWeightLog { date: string; weight: number; body_fat: number | null; }
export interface GymMemberReportDailyData { date: string; calories: number; protein_g: number; carbs_g: number; fat_g: number; weight: number | null; body_fat: number | null; }
export interface GymOneTimeOrder { gym_id: string; order_id: string; amount: number; currency: 'INR'; duration_days: 30; razorpay_key_id: string; }
export interface GymBillingHistoryRow { payment_type: 'subscription' | 'one_time'; amount_paise: number; currency: 'INR'; razorpay_subscription_id: string | null; razorpay_order_id: string | null; razorpay_payment_id: string; period_start: string; period_end: string; created_at: string; }

export const GYM_WORKOUT_CONSENT_DEFAULT = false;

const messages: Record<GymErrorCode, string> = {
  not_authenticated: 'Please sign in again.', not_gym_owner: 'You do not manage this gym.',
  subscription_required: 'Gym subscription is required.', gym_paused: 'This gym is paused.',
  invalid_code: 'That gym code is invalid or inactive.', code_rate_limited: 'Too many attempts. Try again later.',
  plan_required: 'A paid Discipline or Premium plan is required to join.', already_member: 'You already belong to a gym.',
  request_pending: 'You already have a request waiting for approval.', request_not_found: 'That request could not be found.',
  request_not_pending: 'That request has already been decided.', member_not_sharing: 'This member has not enabled this sharing option.',
  member_not_found: 'That active member could not be found.', invalid_name: 'Enter a gym name between 1 and 120 characters.',
  invalid_request: 'The gym payment request is invalid.',
  invalid_amount: 'The gym payment amount is invalid.',
  name_taken: 'You already have an open gym with this name.',
  name_consent_required: 'Name sharing is required to request approval.', gym_request_limit: 'This gym has reached its pending request limit.',
  cannot_join_own_gym: 'You cannot join a gym you manage.', subscription_exists: 'This gym already has a subscription in progress.',
  gym_not_resumable: 'This gym cannot be resumed right now.', rate_limited: 'Too many billing attempts. Try again shortly.',
  gym_create_failed: 'Could not prepare your gym. Check the name and retry.',
  subscription_attach_failed: 'Razorpay started, but the gym subscription could not be attached. Contact support before retrying.',
  razorpay_cancel_failed: 'Razorpay could not cancel auto-renew. Try again shortly.',
  gym_setup_required: 'Gym services are not available in this Supabase project yet. Apply the latest Gym database migrations, then reload.',
  active_subscription_exists: 'An active gym subscription is already attached. One-month payments are unavailable until it ends.',
  one_time_period_active: 'A one-month payment is already active. Subscription checkout is available after that period ends.',
  one_time_order_pending: 'Finish or retry the pending one-month payment before starting a subscription.',
  payment_misconfiguration: 'Gym payments are temporarily unavailable. Contact support if this continues.',
  db_error: 'The gym database could not complete this request. Try again shortly.',
  server_error: 'The Gym payment service failed unexpectedly.',
  razorpay_create_failed: 'Razorpay could not create the payment. Try again shortly.',
  razorpay_order_invalid: 'Razorpay returned an invalid Gym order. Try again.',
  order_register_failed: 'Razorpay created the order, but the Gym could not save it. Contact support before retrying.',
  order_not_found: 'This payment order is unavailable for your account.',
  invalid_signature: 'Payment verification failed. Please contact support before retrying.',
  payment_not_captured: 'Payment is not confirmed yet. Refresh Gym in a moment.',
  payment_verification_failed: 'Razorpay could not confirm this payment yet. Try again shortly.',
  payment_apply_failed: 'Payment was received but Gym could not be updated. Contact support before paying again.',
  network: 'Check your connection and try again.', unknown: 'Something went wrong. Please try again.',
};

export function gymErrorCode(message: string, backendCode?: string): GymErrorCode {
  if (backendCode === 'PGRST202' || backendCode === '42883') return 'gym_setup_required';
  const normalized = message.toLowerCase();
  if (normalized.includes('could not find the function') || normalized.includes('function') && normalized.includes('not found')) return 'gym_setup_required';
  const code = (Object.keys(messages) as GymErrorCode[]).sort((a, b) => b.length - a.length).find((value) => normalized.includes(value));
  return code ?? (normalized.includes('fetch') || normalized.includes('network') ? 'network' : 'unknown');
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<GymResult<T>> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) { const code = gymErrorCode(error.message, error.code); return { ok: false, code, message: messages[code] }; }
  return { ok: true, data: data as T };
}

async function edgeError(error: { message: string; context?: unknown }): Promise<GymResult<never>> {
  let detail = error.message;
  let backendMessage: string | null = null;
  if (error.context instanceof Response) {
    try {
      const body = await error.context.clone().json() as {
        error_code?: unknown;
        message?: unknown;
        detail?: unknown;
      };
      if (typeof body.error_code === 'string') detail = body.error_code;
      if (typeof body.message === 'string') backendMessage = body.message;
      else if (typeof body.detail === 'string') backendMessage = body.detail;
    } catch { /* retain SDK error */ }
  }
  const code = gymErrorCode(detail);
  if (backendMessage) return { ok: false, code, message: backendMessage };
  return { ok: false, code, message: messages[code] };
}

export function buildGymPaymentRequest(gymId: string | undefined, name: string): { gym_id: string } | { name: string } {
  if (gymId) return { gym_id: gymId };
  return { name: name.trim() };
}

export function buildGymConsentArgs(consents: {
  share_name: boolean;
  share_meals: boolean;
  share_reports: boolean;
  share_body_stats: boolean;
  share_workouts: boolean;
}) {
  return {
    p_share_name: consents.share_name,
    p_share_meals: consents.share_meals,
    p_share_reports: consents.share_reports,
    p_share_body_stats: consents.share_body_stats,
    p_share_workouts: consents.share_workouts,
  };
}

export const gymService = {
  async owned(): Promise<GymResult<GymRow[]>> { return rpc('gym_privacy_list_owned'); },
  async members(gymId: string): Promise<GymResult<GymMemberRow[]>> { return rpc('gym_privacy_list_members', { p_gym_id: gymId }); },
  async state(): Promise<GymResult<GymStateRow[]>> { return rpc('gym_privacy_my_state'); },
  async canJoin(): Promise<GymResult<boolean>> { return rpc('gym_current_user_can_join'); },
  async requests(gymId: string): Promise<GymResult<JoinRequestRow[]>> { return rpc('list_join_requests', { p_gym_id: gymId }); },
  async submit(code: string, consents: { share_name: boolean; share_meals: boolean; share_reports: boolean; share_body_stats: boolean; share_workouts: boolean }): Promise<GymResult<string | null>> {
    const result = await rpc<string | null>('submit_join_request', { p_code: code.trim().toUpperCase(), ...buildGymConsentArgs(consents) });
    if (result.ok && result.data == null) return { ok: false, code: 'invalid_code', message: messages.invalid_code };
    return result;
  },
  async decide(requestId: string, approve: boolean) { return rpc<string>('decide_join_request', { p_request_id: requestId, p_approve: approve }); },
  async cancelRequest(requestId: string) { return rpc<null>('cancel_join_request', { p_request_id: requestId }); },
  async leave() { return rpc<null>('leave_gym'); },
  async updateSharing(c: GymStateRow) { return rpc<null>('update_my_sharing', buildGymConsentArgs(c)); },
  async remove(gymId: string, userId: string) { return rpc<null>('remove_member', { p_gym_id: gymId, p_member_user_id: userId }); },
  async rotate(gymId: string) { return rpc<string>('rotate_join_code', { p_gym_id: gymId }); },
  async createSubscription(name: string, gymId?: string): Promise<GymResult<{ gym_id: string; subscription_id: string; short_url: string | null; razorpay_key_id: string | null }>> {
    const { data, error } = await supabase.functions.invoke('create-gym-subscription', { body: buildGymPaymentRequest(gymId, name) });
    if (error) return edgeError(error);
    if (!data?.gym_id || !data?.subscription_id) return { ok: false, code: 'unknown', message: messages.unknown };
    return { ok: true, data };
  },
  async cancelSubscription(gymId: string): Promise<GymResult<{ current_period_end: string | null }>> {
    const { data, error } = await supabase.functions.invoke('cancel-gym-subscription', { body: { gym_id: gymId } });
    if (error) return edgeError(error);
    return { ok: true, data };
  },
  async createOneTimeOrder(name?: string, gymId?: string): Promise<GymResult<GymOneTimeOrder>> {
    const body = buildGymPaymentRequest(gymId, name ?? '');
    const { data, error } = await supabase.functions.invoke('create-gym-onetime-order', { body });
    if (error) return edgeError(error);
    if (!data?.gym_id || !data?.order_id || data.amount !== 14900 || data.duration_days !== 30 || !data.razorpay_key_id) return { ok: false, code: 'unknown', message: messages.unknown };
    return { ok: true, data: data as GymOneTimeOrder };
  },
  async verifyOneTimePayment(input: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }): Promise<GymResult<{ result: string }>> {
    const { data, error } = await supabase.functions.invoke('verify-gym-onetime-payment', { body: input });
    if (error) return edgeError(error);
    return { ok: true, data: data as { result: string } };
  },
  async billingHistory(gymId: string): Promise<GymResult<GymBillingHistoryRow[]>> { return rpc('gym_owner_billing_history', { p_gym_id: gymId }); },
  async isCreator(gymId: string): Promise<GymResult<boolean>> { return rpc('gym_is_creator', { p_gym_id: gymId }); },
  async memberDetail(gymId: string, memberId: string) { return rpc<Array<Record<string, unknown>>>('gym_privacy_member_detail', { p_gym_id: gymId, p_member_user_id: memberId }); },
  async meals(gymId: string, memberId: string, since: string, until: string) { return rpc<Array<Record<string, unknown>>>('gym_privacy_member_meals', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
  async reports(gymId: string, memberId: string, since: string, until: string) { return rpc<Array<Record<string, unknown>>>('gym_privacy_member_reports', { p_gym_id: gymId, p_member_user_id: memberId, p_since_date: since, p_until_date: until }); },
  async mealContext(gymId: string, memberId: string): Promise<GymResult<GymMemberMealContext[]>> { return rpc('gym_privacy_member_meal_context', { p_gym_id: gymId, p_member_user_id: memberId }); },
  async mealPageItems(gymId: string, memberId: string, since: string, until: string): Promise<GymResult<DbMealLog[]>> { return rpc('gym_privacy_member_meal_page_items', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
  async dailyMetrics(gymId: string, memberId: string, since: string, until: string): Promise<GymResult<GymMemberDailyMetric[]>> { return rpc('gym_privacy_member_daily_metrics', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
  async weightLogs(gymId: string, memberId: string, since: string, until: string): Promise<GymResult<GymMemberWeightLog[]>> { return rpc('gym_privacy_member_weight_logs', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
  async reportContext(gymId: string, memberId: string) { return rpc<Array<{ joined_at: string; target_kcal: number | null; protein_target: number | null; carbs_target: number | null; fat_target: number | null }>>('gym_privacy_member_report_context', { p_gym_id: gymId, p_member_user_id: memberId }); },
  async reportDailyData(gymId: string, memberId: string, since: string, until: string): Promise<GymResult<GymMemberReportDailyData[]>> { return rpc('gym_privacy_member_report_daily_data', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
  async reportRows(gymId: string, memberId: string, since: string, until: string): Promise<GymResult<DbWeeklyReport[]>> { return rpc('gym_privacy_member_report_rows', { p_gym_id: gymId, p_member_user_id: memberId, p_since: since, p_until: until }); },
};
