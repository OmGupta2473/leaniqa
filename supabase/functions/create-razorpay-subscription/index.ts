import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checkPaymentRateLimit, clientIpFrom } from "../_shared/rateLimit.ts";

const RAZORPAY_API = "https://api.razorpay.com/v1";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) return json({ error: "server_misconfiguration" }, 500);
    const client = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: { user }, error } = await client.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (error || !user) return json({ error: "Unauthorized" }, 401);
    if ((user as { is_anonymous?: boolean }).is_anonymous) return json({ error: "Link Google or email before subscribing" }, 403);

    const body = await req.json().catch(() => null) as { plan_type?: unknown } | null;
    const planType = body?.plan_type;
    const planEnv: Record<string, string> = {
      discipline_monthly: "RAZORPAY_PLAN_LEANIQA_DISCIPLINE_MONTHLY",
      premium_monthly: "RAZORPAY_PLAN_LEANIQA_PREMIUM_MONTHLY",
      quarterly_399: "RAZORPAY_PLAN_LEANIQA_QUARTERLY_399",
      premium_quarterly_799: "RAZORPAY_PLAN_LEANIQA_PREMIUM_QUARTERLY_799",
    };
    if (typeof planType !== "string" || !planEnv[planType]) {
      return json({ error: "invalid_plan_type" }, 400);
    }
    const planId = Deno.env.get(planEnv[planType]);
    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!planId || !keyId || !keySecret) return json({ error: "Razorpay is not configured" }, 500);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const rl = await checkPaymentRateLimit(admin, user.id, clientIpFrom(req), "create-payment", 5, 20, 60);
    if (!rl.allowed) return json({ error: "Too many attempts", error_code: "rate_limited" }, 429);

    const guard = await admin.rpc("resolve_purchase_guard", { p_user_id: user.id });
    if (guard.error) return json({ error: "server_misconfiguration" }, 500);
    const row = Array.isArray(guard.data) ? guard.data[0] : guard.data;
    if (row?.blocked === true) return json({ error: "You already have an active subscription", error_code: "duplicate_subscription" }, 409);

    const totalCount = planType.endsWith("_monthly") ? 120 : 40;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    let response: Response;
    try {
      response = await fetch(`${RAZORPAY_API}/subscriptions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}` },
        body: JSON.stringify({
          plan_id: planId,
          total_count: totalCount,
          customer_notify: 1,
          notes: { user_id: user.id, plan_type: planType, source: "leaniqa" },
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      const recurringDisabled = response.status === 401 || /recurring.*(disabled|not enabled)|not enabled.*recurring/i.test(text);
      if (recurringDisabled) {
        return json({ error: "Recurring payments are not enabled", error_code: "recurring_payment_not_enabled" }, 401);
      }
      console.error("Razorpay subscription creation failed", response.status, text.slice(0, 300));
      return json({ error: "Could not create subscription" }, 502);
    }
    const result = await response.json() as { id: string };
    if (!result.id) return json({ error: "Could not create subscription" }, 502);
    await admin.from("subscriptions").upsert({
      user_id: user.id,
      plan_type: planType,
      razorpay_subscription_id: result.id,
      razorpay_plan_id: planId,
      billing_cycle: planType.endsWith("_monthly") ? "monthly" : "quarterly",
      cancel_at_period_end: false,
    }, { onConflict: "user_id" });
    return json({ subscription_id: result.id, razorpay_key_id: keyId });
  } catch (error) {
    console.error("create-razorpay-subscription", error);
    return json({ error: "Server error" }, 500);
  }
});
