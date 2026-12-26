import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { checkPaymentRateLimit, clientIpFrom } from "../_shared/rateLimit.ts";

const RAZORPAY_API = "https://api.razorpay.com/v1";
const ALLOWED = new Set([14900, 29900, 39900, 79900]);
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
    if (!auth) return json({ error: "missing_auth" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) return json({ error: "server_misconfiguration" }, 500);
    const client = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: { user }, error } = await client.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (error || !user) return json({ error: "invalid_token" }, 401);
    if ((user as { is_anonymous?: boolean }).is_anonymous) return json({ error: "Guest accounts cannot purchase" }, 403);

    const body = await req.json().catch(() => null) as { amount?: unknown; fallback?: unknown } | null;
    const amount = body?.amount;
    if (typeof amount !== "number" || !ALLOWED.has(amount)) return json({ error: "invalid_amount" }, 400);
    const accessDays = amount === 14900 || amount === 29900 ? 30 : 90;
    const planType = amount === 14900 ? "discipline_monthly"
      : amount === 29900 ? "premium_monthly"
      : amount === 39900 ? "quarterly_399"
      : "premium_quarterly_799";

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const rl = await checkPaymentRateLimit(admin, user.id, clientIpFrom(req), "create-payment", 5, 20, 60);
    if (!rl.allowed) return json({ error: "Too many attempts", error_code: "rate_limited" }, 429);

    if (body?.fallback === true) {
      await admin.from("subscriptions").update({
        cancel_at_period_end: true,
      }).eq("user_id", user.id);
    }

    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) return json({ error: "server_misconfiguration" }, 500);

    const receipt = `liq_${user.id.slice(0, 8)}_${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const response = await fetch(`${RAZORPAY_API}/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}` },
      body: JSON.stringify({
        amount,
        currency: "INR",
        receipt,
        notes: {
          user_id: user.id,
          source: "leaniqa_onetime",
          access_days: accessDays,
          plan_type: planType,
        },
      }),
    });
    if (!response.ok) {
      console.error("Razorpay order creation failed", response.status, (await response.text()).slice(0, 300));
      return json({ error: "Could not start checkout" }, 502);
    }
    const order = await response.json() as { id: string; amount: number };
    if (!order.id) return json({ error: "Could not start checkout" }, 502);
    return json({ order_id: order.id, amount: order.amount ?? amount, razorpay_key_id: keyId });
  } catch (error) {
    console.error("create-razorpay-order", error);
    return json({ error: "Server error" }, 500);
  }
});
