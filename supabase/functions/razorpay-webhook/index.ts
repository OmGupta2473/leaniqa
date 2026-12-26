import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { routeSubscriptionWebhook } from "../_shared/gymWebhookRoute.ts";
import { routeGymOneTimeOrder } from "../_shared/gymOneTimeWebhookRoute.ts";

const CORS = { "Content-Type": "application/json" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: CORS });

async function verifyWebhook(rawBody: string, signature: string, secret: string): Promise<boolean> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const computed = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  if (computed.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

async function verifyCapturedPayment(paymentId: string, orderId: string, amount: number): Promise<boolean> {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const secret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!keyId || !secret) return false;
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` },
  });
  if (!response.ok) return false;
  const payment = await response.json() as { status?: string; captured?: boolean; order_id?: string; amount?: number };
  return payment.status === "captured" && payment.captured === true &&
    payment.order_id === orderId && payment.amount === amount;
}

const unix = (value: number | null | undefined) => value ? new Date(value * 1000).toISOString() : null;

serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const eventId = req.headers.get("x-razorpay-event-id") ?? "";
  if (!signature) return json({ error: "missing_signature" }, 400);
  if (!eventId) return json({ error: "missing_event_id" }, 400);
  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!webhookSecret) return json({ error: "server_misconfiguration" }, 500);
  if (!await verifyWebhook(rawBody, signature, webhookSecret)) return json({ error: "invalid_signature" }, 401);

  let payload: any;
  try { payload = JSON.parse(rawBody); } catch { return json({ error: "invalid_json" }, 400); }
  const eventType = payload.event as string;
  const subscription = payload.payload?.subscription?.entity;
  const payment = payload.payload?.payment?.entity;
  const order = payload.payload?.order?.entity;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Gym subscription events.
  if (subscription?.id) {
    const gym = await routeSubscriptionWebhook(subscription.notes, async () => true, async () => false);
    if (gym) {
      const periodEnd = unix(subscription.current_end);
      const { data, error } = await admin.rpc("apply_gym_billing_event", {
        p_event_id: eventId,
        p_subscription_id: subscription.id,
        p_event_type: eventType,
        p_period_end: periodEnd,
        p_plan_id: subscription.plan_id,
        p_event_at: unix(payload.created_at) ?? new Date().toISOString(),
      });
      if (error) return json({ error: "db_update_failed" }, 500);
      if (eventType === "subscription.charged" && payment?.id) {
        const history = await admin.rpc("record_gym_subscription_payment", {
          p_subscription_id: subscription.id,
          p_payment_id: payment.id,
          p_amount_paise: payment.amount,
          p_period_start: unix(subscription.current_start),
          p_period_end: periodEnd,
          p_event_id: eventId,
        });
        if (history.error) return json({ error: "db_update_failed" }, 500);
      }
      return json({ ok: true, gym_billing: data });
    }
  }

  // Gym one-time orders.
  if (eventType === "order.paid" || eventType === "payment.captured") {
    const orderId = order?.id ?? payment?.order_id;
    if (orderId && payment?.id) {
      let lookupFailed = false;
      const routed = await routeGymOneTimeOrder(
        orderId,
        async (candidate) => {
          const result = await admin.from("gym_one_time_orders").select("order_id").eq("order_id", candidate).maybeSingle();
          if (result.error) { lookupFailed = true; return false; }
          return !!result.data;
        },
        async () => {
          if (!await verifyCapturedPayment(payment.id, orderId, 14900)) {
            return json({ ok: true, ignored: true, reason: "gym_payment_verification_failed" });
          }
          const applied = await admin.rpc("apply_gym_one_time_payment", {
            p_order_id: orderId,
            p_payment_id: payment.id,
            p_amount_paise: payment.amount,
            p_event_id: eventId,
          });
          if (applied.error) return json({ error: "db_update_failed" }, 500);
          return json({ ok: true, gym_payment: applied.data });
        },
        async () => null,
      );
      if (lookupFailed) return json({ error: "db_lookup_failed" }, 500);
      if (routed) return routed;
    }
  }

  // Idempotent personal webhook event log.
  const logged = await admin.from("razorpay_webhook_events").insert({
    event_id: eventId,
    event_type: eventType,
    payload,
  });
  if (logged.error) {
    if (logged.error.code === "23505") return json({ ok: true, duplicate: true });
    return json({ error: "db_error" }, 500);
  }

  // Personal subscriptions.
  if (subscription?.id) {
    const notes = subscription.notes ?? {};
    const userId = notes.user_id ?? notes.lean_iqa_user_id;
    const planType = notes.plan_type ?? notes.lean_iqa_plan;
    if (!userId) return json({ ok: true, ignored: true, reason: "no_user_id" });

    if (eventType === "subscription.cancelled") {
      const update = await admin.from("subscriptions").update({
        status: "cancelled",
        cancel_at_period_end: true,
      }).eq("user_id", userId).eq("razorpay_subscription_id", subscription.id);
      if (update.error) return json({ error: "db_update_failed" }, 500);
      return json({ ok: true, subscription: "cancelled" });
    }

    if (eventType === "subscription.activated" || eventType === "subscription.charged") {
      const planTypeSet = new Set(["discipline_monthly", "premium_monthly", "quarterly_399", "premium_quarterly_799"]);
      if (!planTypeSet.has(planType)) return json({ ok: true, ignored: true, reason: "unknown_plan_type" });
      const plan = planType === "premium_monthly" || planType === "premium_quarterly_799" ? "premium" : "discipline";
      const monthly = planType === "discipline_monthly" || planType === "premium_monthly";
      const periodEnd = unix(subscription.current_end) ??
        new Date(Date.now() + (monthly ? 30 : 90) * 86400000).toISOString();
      const provision = await admin.rpc("provision_subscription", {
        p_user_id: userId,
        p_source: "razorpay",
        p_plan: plan,
        p_status: "active",
        p_access_type: "subscription",
        p_current_period_end: periodEnd,
        p_razorpay_subscription_id: subscription.id,
        p_razorpay_plan_id: subscription.plan_id,
        p_billing_cycle: monthly ? "monthly" : "quarterly",
        p_beta_expires_at: null,
      });
      if (provision.error) return json({ error: "db_update_failed" }, 500);
      await admin.from("subscriptions").update({ plan_type: planType, cancel_at_period_end: false }).eq("user_id", userId);
      return json({ ok: true, subscription: "active" });
    }
  }

  // Personal one-time order paid and payment captured backup.
  if ((eventType === "order.paid" || eventType === "payment.captured") && payment?.id) {
    const notes = payment.notes ?? order?.notes ?? {};
    if (notes.source !== "leaniqa_onetime" || !notes.user_id) {
      return json({ ok: true, ignored: true, reason: "not_leaniqa_onetime" });
    }
    const orderId = order?.id ?? payment.order_id;
    const amount = payment.amount;
    if (!orderId || ![14900, 29900, 39900, 79900].includes(amount)) {
      return json({ ok: true, ignored: true, reason: "invalid_amount" });
    }
    if (!await verifyCapturedPayment(payment.id, orderId, amount)) {
      return json({ ok: true, verified: false, reason: "payment_verification_failed" });
    }
    const accessDays = Number(notes.access_days ?? (amount === 14900 || amount === 29900 ? 30 : 90));
    const planType = notes.plan_type ??
      (amount === 14900 ? "discipline_monthly" : amount === 29900 ? "premium_monthly" :
       amount === 39900 ? "quarterly_399" : "premium_quarterly_799");
    const plan = planType === "premium_monthly" || planType === "premium_quarterly_799" ? "premium" : "discipline";
    const expiresAt = new Date(Date.now() + accessDays * 86400000).toISOString();

    const { error: accessError } = await admin.from("one_time_access").upsert({
      user_id: notes.user_id,
      order_id: orderId,
      amount_paise: amount,
      plan_type: planType,
      expires_at: expiresAt,
    }, { onConflict: "order_id" });
    if (accessError) return json({ error: "db_update_failed" }, 500);

    const provision = await admin.rpc("provision_subscription", {
      p_user_id: notes.user_id,
      p_source: "razorpay",
      p_plan: plan,
      p_status: "active",
      p_access_type: "one_time",
      p_current_period_end: expiresAt,
      p_razorpay_subscription_id: null,
      p_razorpay_plan_id: null,
      p_billing_cycle: null,
      p_beta_expires_at: null,
    });
    if (provision.error) return json({ error: "db_update_failed" }, 500);
    await admin.from("subscriptions").update({ plan_type: planType, cancel_at_period_end: true }).eq("user_id", notes.user_id);
    return json({ ok: true, one_time_access: expiresAt });
  }

  return json({ ok: true, ignored: true });
});
