import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkPaymentRateLimit, clientIpFrom } from "../_shared/rateLimit.ts";

const AMOUNT = 14900;
const DURATION_DAYS = 30;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error_code: "method_not_allowed" }, 405);
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error_code: "not_authenticated" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const keyId = Deno.env.get("RAZORPAY_KEY_ID"), secret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!serviceKey || !keyId || !secret) return json({ error_code: "payment_misconfiguration" }, 500);
    const client = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: authError } = await client.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (authError || !user) return json({ error_code: "not_authenticated" }, 401);
    if ((user as { is_anonymous?: boolean }).is_anonymous) return json({ error_code: "account_required" }, 403);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const limit = await checkPaymentRateLimit(admin, user.id, clientIpFrom(req), "create-gym-onetime-order", 5, 20, 60);
    if (!limit.allowed) return json({ error_code: "rate_limited", retry_after: limit.retryAfterSeconds }, 429);
    const body = await req.json().catch(() => null) as { gym_id?: unknown; name?: unknown } | null;
    if (!body || (body.gym_id !== undefined && typeof body.gym_id !== "string") || (body.name !== undefined && typeof body.name !== "string")) return json({ error_code: "invalid_request" }, 400);
    let gymId = typeof body.gym_id === "string" ? body.gym_id : "";
    if (gymId) {
      const { data: gym, error } = await admin.from("gyms").select("id,owner_id").eq("id", gymId).maybeSingle();
      if (error) return json({ error_code: "db_error" }, 500);
      if (!gym || gym.owner_id !== user.id) return json({ error_code: "not_gym_owner" }, 403);
    } else {
      if (typeof body.name !== "string") return json({ error_code: "invalid_name" }, 400);
      const { data, error } = await admin.rpc("create_gym_pending", { p_owner: user.id, p_name: body.name });
      if (error) return json({ error_code: error.message.includes("invalid_name") ? "invalid_name" : error.code === "23505" ? "name_taken" : "gym_create_failed" }, 400);
      gymId = Array.isArray(data) ? data[0]?.gym_id : data?.gym_id;
      if (!gymId) return json({ error_code: "gym_create_failed" }, 500);
    }
    const { data: pending, error: pendingError } = await admin.from("gym_one_time_orders").select("order_id").eq("gym_id", gymId).eq("owner_user_id", user.id).eq("status", "created").maybeSingle();
    if (pendingError) return json({ error_code: "db_error" }, 500);
    if (pending?.order_id) return json({ gym_id: gymId, order_id: pending.order_id, amount: AMOUNT, currency: "INR", duration_days: DURATION_DAYS, razorpay_key_id: keyId });
    const receipt = `gym-${crypto.randomUUID().replaceAll("-", "")}`;
    const response = await fetch("https://api.razorpay.com/v1/orders", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` }, body: JSON.stringify({ amount: AMOUNT, currency: "INR", receipt, notes: { kind: "gym", gym_id: gymId, owner_user_id: user.id } }) });
    if (!response.ok) { console.error("gym order create failed", response.status, (await response.text()).slice(0, 240)); return json({ error_code: "razorpay_create_failed" }, 502); }
    const order = await response.json() as { id?: string; amount?: number; currency?: string };
    if (!order.id || order.amount !== AMOUNT || order.currency !== "INR") return json({ error_code: "razorpay_order_invalid" }, 502);
    const { error: registerError } = await admin.rpc("register_gym_one_time_order", { p_owner_user_id: user.id, p_gym_id: gymId, p_order_id: order.id, p_receipt: receipt, p_amount_paise: AMOUNT });
    if (registerError) {
      const code = registerError.message.includes("active_subscription_exists") ? "active_subscription_exists" : registerError.message.includes("one_time_order_pending") ? "one_time_order_pending" : "order_register_failed";
      return json({ error_code: code }, 409);
    }
    return json({ gym_id: gymId, order_id: order.id, amount: AMOUNT, currency: "INR", duration_days: DURATION_DAYS, razorpay_key_id: keyId });
  } catch (error) { console.error("create-gym-onetime-order", error); return json({ error_code: "server_error" }, 500); }
});
