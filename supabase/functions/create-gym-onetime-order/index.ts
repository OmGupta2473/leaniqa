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
    const body = await req.json().catch(() => null) as { gym_id?: unknown; name?: unknown; gym_name?: unknown; amount?: unknown } | null;
    if (!body || (body.gym_id !== undefined && typeof body.gym_id !== "string") || (body.name !== undefined && typeof body.name !== "string") || (body.gym_name !== undefined && typeof body.gym_name !== "string") || (body.amount !== undefined && body.amount !== AMOUNT)) {
      return json({ error_code: "invalid_request", message: "Request must contain gym_id or gym_name/name, and amount must be 14900" }, 400);
    }
    let gymId = typeof body.gym_id === "string" ? body.gym_id : "";
    if (gymId) {
      const { data: gym, error } = await admin.from("gyms").select("id,owner_id").eq("id", gymId).maybeSingle();
      if (error) { console.error("create-gym-onetime-order: gym lookup failed", { gymId, code: error.code, message: error.message, details: error.details }); return json({ error_code: "db_error", message: error.message, detail: error.details }, 500); }
      if (!gym || gym.owner_id !== user.id) return json({ error_code: "not_gym_owner" }, 403);
    } else {
      const gymName = typeof body.name === "string" ? body.name : typeof body.gym_name === "string" ? body.gym_name : "";
      if (!gymName.trim()) return json({ error_code: "invalid_name", message: "Enter a gym name between 1 and 120 characters" }, 400);
      const { data, error } = await admin.rpc("create_gym_pending", { p_owner: user.id, p_name: gymName.trim() });
      if (error) {
        console.error("create-gym-onetime-order: create_gym_pending failed", { userId: user.id, gymName: gymName.trim(), code: error.code, message: error.message, details: error.details, hint: error.hint });
        const code = error.message.includes("invalid_name") ? "invalid_name" : error.code === "23505" ? "name_taken" : "gym_create_failed";
        return json({ error_code: code, message: error.message, detail: error.details, hint: error.hint }, 400);
      }
      gymId = Array.isArray(data) ? data[0]?.gym_id : data?.gym_id;
      if (!gymId) return json({ error_code: "gym_create_failed" }, 500);
    }
    const { data: pending, error: pendingError } = await admin.from("gym_one_time_orders").select("order_id").eq("gym_id", gymId).eq("owner_user_id", user.id).eq("status", "created").maybeSingle();
    if (pendingError) { console.error("create-gym-onetime-order: pending order lookup failed", pendingError); return json({ error_code: "db_error", message: pendingError.message, detail: pendingError.details }, 500); }
    if (pending?.order_id) return json({ gym_id: gymId, order_id: pending.order_id, amount: AMOUNT, currency: "INR", duration_days: DURATION_DAYS, razorpay_key_id: keyId });
    const receipt = `gym-${crypto.randomUUID().replaceAll("-", "")}`;
    const response = await fetch("https://api.razorpay.com/v1/orders", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` }, body: JSON.stringify({ amount: AMOUNT, currency: "INR", receipt, notes: { type: "gym_onetime", gym_id: gymId, owner_id: user.id, access_days: DURATION_DAYS } }) });
    if (!response.ok) {
      const responseBody = await response.text().catch(() => "");
      console.error("gym order create failed", { status: response.status, body: responseBody.slice(0, 1000), gymId, userId: user.id, amount: AMOUNT, notes: { type: "gym_onetime", gym_id: gymId, owner_id: user.id, access_days: DURATION_DAYS } });
      return json({ error_code: "razorpay_create_failed", message: "Razorpay could not create the gym one-time order", detail: responseBody, status: response.status }, 502);
    }
    const order = await response.json() as { id?: string; amount?: number; currency?: string };
    if (!order.id || order.amount !== AMOUNT || order.currency !== "INR") return json({ error_code: "razorpay_order_invalid" }, 502);
    const { error: registerError } = await admin.rpc("register_gym_one_time_order", { p_owner_user_id: user.id, p_gym_id: gymId, p_order_id: order.id, p_receipt: receipt, p_amount_paise: AMOUNT });
    if (registerError) {
      console.error("create-gym-onetime-order: order registration failed", { gymId, orderId: order.id, code: registerError.code, message: registerError.message, details: registerError.details, hint: registerError.hint });
      const code = registerError.message.includes("active_subscription_exists") ? "active_subscription_exists" : registerError.message.includes("one_time_order_pending") ? "one_time_order_pending" : "order_register_failed";
      return json({ error_code: code, message: registerError.message, detail: registerError.details, hint: registerError.hint }, code === "order_register_failed" ? 500 : 409);
    }
    return json({ gym_id: gymId, order_id: order.id, amount: AMOUNT, currency: "INR", duration_days: DURATION_DAYS, razorpay_key_id: keyId });
  } catch (error) { console.error("create-gym-onetime-order unhandled", { message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined }); return json({ error_code: "server_error", message: error instanceof Error ? error.message : "Unexpected Gym one-time order error" }, 500); }
});
