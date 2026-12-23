import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifyGymOrderSignature } from "../_shared/verifyGymOrderSignature.ts";

const AMOUNT = 14900;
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
    const body = await req.json().catch(() => null) as { razorpay_order_id?: unknown; razorpay_payment_id?: unknown; razorpay_signature?: unknown } | null;
    if (!body || typeof body.razorpay_order_id !== "string" || typeof body.razorpay_payment_id !== "string" || typeof body.razorpay_signature !== "string") return json({ error_code: "invalid_request" }, 400);
    const orderId = body.razorpay_order_id, paymentId = body.razorpay_payment_id, signature = body.razorpay_signature;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: localOrder, error: orderError } = await admin.from("gym_one_time_orders").select("order_id,status,owner_user_id,amount_paise").eq("order_id", orderId).maybeSingle();
    if (orderError) return json({ error_code: "db_error" }, 500);
    if (!localOrder || localOrder.owner_user_id !== user.id) return json({ error_code: "order_not_found" }, 404);
    if (!await verifyGymOrderSignature(orderId, paymentId, signature, secret)) return json({ error_code: "invalid_signature" }, 401);
    const paymentResponse = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` } });
    if (!paymentResponse.ok) return json({ error_code: "payment_verification_failed" }, 502);
    const payment = await paymentResponse.json() as { id?: string; order_id?: string; amount?: number; currency?: string; status?: string; captured?: boolean };
    if (payment.id !== paymentId || payment.order_id !== orderId || payment.amount !== AMOUNT || payment.currency !== "INR" || payment.status !== "captured" || payment.captured !== true) return json({ error_code: "payment_not_captured" }, 409);
    const { data, error } = await admin.rpc("apply_gym_one_time_payment", { p_order_id: orderId, p_payment_id: paymentId, p_amount_paise: AMOUNT, p_event_id: null });
    if (error) {
      const code = error.message.includes("active_subscription_exists") ? "active_subscription_exists" : "payment_apply_failed";
      return json({ error_code: code }, code === "payment_apply_failed" ? 500 : 409);
    }
    return json({ ok: true, result: data });
  } catch (error) { console.error("verify-gym-onetime-payment", error); return json({ error_code: "server_error" }, 500); }
});
