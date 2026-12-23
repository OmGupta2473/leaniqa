import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { routeSubscriptionWebhook } from "../_shared/gymWebhookRoute.ts";
import { routeGymOneTimeOrder } from "../_shared/gymOneTimeWebhookRoute.ts";

// Razorpay calls this endpoint from their servers, without a Supabase JWT.
// This function MUST be deployed with --no-verify-jwt.

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
async function verifyPaymentWithRazorpay(
  paymentId: string,
  expectedOrderId: string,
  expectedAmountPaise: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!keyId || !keySecret) return { ok: false, reason: "missing_credentials" };

  const basicAuth = btoa(`${keyId}:${keySecret}`);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5_000);

  try {
    const res = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}`, {
      headers: { Authorization: `Basic ${basicAuth}` },
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, reason: `http_${res.status}` };

    const p = await res.json() as {
      status: string;
      order_id: string;
      amount: number;
      captured: boolean;
    };
    if (p.status !== "captured" || !p.captured) {
      return { ok: false, reason: `status_${p.status}` };
    }
    if (p.order_id !== expectedOrderId) {
      return { ok: false, reason: "order_mismatch" };
    }
    if (p.amount !== expectedAmountPaise) {
      return { ok: false, reason: "amount_mismatch" };
    }
    return { ok: true };
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === "AbortError";
    return { ok: false, reason: aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timeoutId);
  }
}
async function verifySignature(
  rawBody: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );
  const computed = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // Constant-time comparison is overkill here since we're comparing hex of a
  // server-to-server signature, but we won't leak via early return on length.
  if (computed.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i += 1) {
    diff |= computed.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return diff === 0;
}

interface RazorpaySubscriptionEntity {
  id: string;
  plan_id: string;
  status: string;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  notes?: Record<string, string> | null;
}

interface RazorpayPaymentEntity {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: string;
  captured?: boolean;
  notes?: Record<string, string> | null;
  subscription_id?: string | null;
}

interface RazorpayWebhookPayload {
  event?: string;
  created_at?: number;
  payload?: {
    subscription?: {
      entity?: RazorpaySubscriptionEntity;
    };
    payment?: {
      entity?: RazorpayPaymentEntity;
    };
    order?: {
      entity?: { id: string; notes?: Record<string, string> | null };
    };
  };
}

/** Convert a Unix seconds timestamp to ISO, or null. */
function unixToIso(seconds: number | null | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  // Read raw body once. Signature verification needs the exact bytes.
  const rawBody = await req.text();

  const signature = req.headers.get("x-razorpay-signature") ?? "";
  const eventId = req.headers.get("x-razorpay-event-id") ?? "";

  if (!signature) {
    return json({ error: "missing_signature" }, 400);
  }
  if (!eventId) {
    return json({ error: "missing_event_id" }, 400);
  }

  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!webhookSecret) {
    console.error("RAZORPAY_WEBHOOK_SECRET not configured");
    return json({ error: "server_misconfiguration" }, 500);
  }

  const valid = await verifySignature(rawBody, signature, webhookSecret);
  if (!valid) {
    console.error("Invalid Razorpay webhook signature", { eventId });
    return json({ error: "invalid_signature" }, 401);
  }

  let payload: RazorpayWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const eventType = payload.event ?? "unknown";

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const subscription = payload.payload?.subscription?.entity;
  // Gym events use the transactionally deduplicated gym billing event table.
  // Route them before the personal webhook log: if processing fails, no event
  // ID is recorded and Razorpay can retry without being pre-empted by a 200.
  const gymSubscription = await routeSubscriptionWebhook(
    subscription?.notes,
    async () => true,
    async () => false,
  );
  if (gymSubscription) {
    const { data, error } = await admin.rpc("apply_gym_billing_event", {
      p_event_id: eventId,
      p_subscription_id: subscription.id,
      p_event_type: eventType,
      p_period_end: unixToIso(subscription.current_end),
      p_plan_id: subscription.plan_id,
      p_event_at: unixToIso(payload.created_at) ?? new Date().toISOString(),
    });
    if (error) {
      console.error("Gym billing webhook update failed", { eventId, code: error.code, message: error.message });
      return json({ error: "db_update_failed" }, 500);
    }
    const gymPayment = payload.payload?.payment?.entity;
    if (eventType === "subscription.charged" && gymPayment?.id) {
      const { error: historyError } = await admin.rpc("record_gym_subscription_payment", {
        p_subscription_id: subscription.id,
        p_payment_id: gymPayment.id,
        p_amount_paise: gymPayment.amount,
        p_period_start: unixToIso(subscription.current_start),
        p_period_end: unixToIso(subscription.current_end),
        p_event_id: eventId,
      });
      if (historyError) {
        console.error("Gym subscription payment history failed", { eventId, code: historyError.code, message: historyError.message });
        return json({ error: "db_update_failed" }, 500);
      }
    }
    return json({ ok: true, gym_billing: data });
  }

  // Route one-time Gym orders before the personal-plan webhook event log.
  // The local order record is authoritative; notes are additional verification.
  if (eventType === "payment.captured" || eventType === "order.paid") {
    const payment = payload.payload?.payment?.entity;
    const orderId = payload.payload?.order?.entity?.id ?? payment?.order_id ?? undefined;
    if (orderId && payment?.id) {
      let lookupFailed = false;
      const routed = await routeGymOneTimeOrder(
        orderId,
        async (candidateOrderId) => {
          const { data: gymOrder, error: lookupError } = await admin.from("gym_one_time_orders").select("order_id").eq("order_id", candidateOrderId).maybeSingle();
          if (lookupError) { lookupFailed = true; console.error("Gym order lookup failed", { eventId, code: lookupError.code }); return false; }
          return !!gymOrder;
        },
        async () => {
        const verification = await verifyPaymentWithRazorpay(payment.id, orderId, 14900);
        if (!verification.ok) {
          const retryable = ["missing_credentials", "timeout", "network"].includes(verification.reason) || verification.reason.startsWith("http_");
          if (retryable) return json({ error: "payment_verification_failed" }, 500);
          return json({ ok: true, ignored: true, reason: verification.reason });
        }
        if (payment.currency !== "INR") return json({ ok: true, ignored: true, reason: "currency_mismatch" });
        const { data: applied, error: applyError } = await admin.rpc("apply_gym_one_time_payment", {
          p_order_id: orderId,
          p_payment_id: payment.id,
          p_amount_paise: payment.amount,
          p_event_id: eventId,
        });
        if (applyError) {
          console.error("Gym one-time payment application failed", { eventId, code: applyError.code, message: applyError.message });
          return json({ error: "db_update_failed" }, 500);
        }
        return json({ ok: true, gym_payment: applied });
        },
        async () => null,
      );
      if (lookupFailed) return json({ error: "db_lookup_failed" }, 500);
      if (routed) return routed;
    }
  }

  // Idempotency: insert first. If the row already exists, we've seen this
  // event before — return 200 without reprocessing.
  const { error: insertError } = await admin
    .from("razorpay_webhook_events")
    .insert({
      event_id: eventId,
      event_type: eventType,
      payload,
    });

  if (insertError) {
    if (insertError.code === "23505") {
      // Duplicate event — already processed.
      return json({ ok: true, duplicate: true });
    }
    console.error("Failed to record webhook event", {
      eventId,
      code: insertError.code,
      message: insertError.message,
    });
    return json({ error: "db_error" }, 500);
  }

  // payment.captured events have no subscription entity. Handle them here,
  // BEFORE the subscription-entity guard below.
  if (eventType === "payment.captured") {
    const payment = payload.payload?.payment?.entity;
    if (!payment) {
      console.log("payment.captured without payment entity", { eventId });
      return json({ ok: true, ignored: true });
    }

    const paymentNotes = payment.notes ?? {};
    const paymentUserId = paymentNotes.lean_iqa_user_id;
    const accessType = paymentNotes.lean_iqa_access_type;
    const paymentPlan = paymentNotes.lean_iqa_plan;

    // Only one-time purchases are handled here. Subscription charges
    // fire subscription.charged separately.
    if (accessType !== "one_time") {
      console.log("Ignoring non-one-time payment on payment.captured", {
        eventId,
        accessType,
      });
      return json({ ok: true, ignored: true });
    }

    if (!paymentUserId) {
      console.error("payment.captured missing lean_iqa_user_id", {
        eventId,
        paymentId: payment.id,
      });
      return json({ ok: true, ignored: true });
    }

    if (paymentPlan !== "discipline" && paymentPlan !== "premium") {
      console.error("payment.captured unknown plan", {
        eventId,
        plan: paymentPlan,
      });
      return json({ ok: true, ignored: true });
    }

    // Server-side verification: confirm with Razorpay that this payment was
    // actually captured and matches the expected order and amount. The
    // webhook signature proves authenticity; this proves integrity.
    const expectedAmount = paymentPlan === "premium" ? 29900 : 14900;
    const verification = await verifyPaymentWithRazorpay(
      payment.id,
      payment.order_id ?? "",
      expectedAmount,
    );

    if (!verification.ok) {
      console.error("payment_verification_failed", {
        eventId,
        paymentId: payment.id,
        orderId: payment.order_id,
        userId: paymentUserId,
        plan: paymentPlan,
        reason: verification.reason,
      });
      // Do NOT grant access. Return 200 so Razorpay stops retrying —
      // a verification failure will fail the same way on retry.
      return json({
        ok: true,
        verified: false,
        reason: verification.reason,
      });
    }
  // Fetch current row for billing_cycle / beta_expires_at / current_period_end
  // preservation across cancel and terminal events. Razorpay does not always
  // include current_end on halted/expired payloads; the branches below fall
  // back to the stored value so the A5 invariant
  // (20261016150000_keep_period_end_on_expiry) holds on every event.
  const { data: existingRow } = await admin
    .from("subscriptions")
    .select("plan, status, beta_expires_at, billing_cycle, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();
    let baseMs = Date.now();
    if (
      existingRow?.access_type === "one_time" &&
      existingRow.current_period_end
    ) {
      const existingEndMs = new Date(existingRow.current_period_end).getTime();
      if (Number.isFinite(existingEndMs) && existingEndMs > baseMs) {
        baseMs = existingEndMs;
      }
    }

    const periodEndIso = new Date(baseMs + 31 * 24 * 60 * 60 * 1000).toISOString();

    const { error: updateErr } = await admin
      .from("subscriptions")
      .update({
        plan: paymentPlan,
        status: "active",
        access_type: "one_time",
        current_period_end: periodEndIso,
        billing_cycle: "monthly",
        razorpay_subscription_id: null,
        razorpay_plan_id: null,
        beta_expires_at: null,
      })
      .eq("user_id", paymentUserId);

    if (updateErr) {
      console.error("Failed to grant one-time access", {
        eventId,
        userId: paymentUserId,
        code: updateErr.code,
        message: updateErr.message,
      });
      return json({ error: "db_update_failed" }, 500);
    }

    console.log("One-time access granted", {
      eventId,
      userId: paymentUserId,
      plan: paymentPlan,
      paymentId: payment.id,
      periodEnd: periodEndIso,
    });
    return json({ ok: true });
  }

  // Nothing to reconcile — record and return.
  if (!subscription) {
    console.log("Webhook event with no subscription entity", {
      eventId,
      eventType,
    });
    return json({ ok: true, ignored: true });
  }

  if (!subscription) return json({ ok: true, ignored: true });
  const notes = subscription.notes ?? {};
  const userId = notes.lean_iqa_user_id;
  const requestedPlan = notes.lean_iqa_plan;
  const requestedCycle = notes.lean_iqa_billing_cycle;

  if (!userId) {
    console.error("Webhook missing lean_iqa_user_id in notes", {
      eventId,
      subscriptionId: subscription.id,
    });
    // Not a client error — Razorpay will keep retrying. Return 200 so
    // they stop, and we can investigate in the DB.
    return json({ ok: true, ignored: true, reason: "no_user_id" });
  }

  // Fetch current row for beta fallback and to preserve billing_cycle /
  // beta_expires_at / current_period_end across cancel and terminal events.
  // (Razorpay does not always include current_end on halted/expired payloads;
  // we fall back to the stored value so the A5 invariant holds.)
  const { data: existingRow } = await admin
    .from("subscriptions")
    .select("plan, status, beta_expires_at, billing_cycle, current_period_end")
    .eq("user_id", userId)
    .maybeSingle();

  const betaExpiresAt = existingRow?.beta_expires_at ?? null;

  // Handle each event type.
  try {
    switch (eventType) {
 
      case "subscription.activated":
      case "subscription.charged": {
        if (requestedPlan !== "discipline" && requestedPlan !== "premium") {
          console.error("Unknown plan in webhook notes", {
            eventId,
            requestedPlan,
          });
          break;
        }
        if (requestedCycle !== "monthly" && requestedCycle !== "annual") {
          console.error("Unknown billing cycle in webhook notes", {
            eventId,
            requestedCycle,
          });
          break;
        }

        // Razorpay docs say subscription.activated / subscription.charged
        // always carry current_end, but we don't rely on it: if it's missing,
        // compute a conservative fallback from billing_cycle so the write
        // does not trip provision_subscription's "active requires period_end"
        // invariant. The very next subscription.charged (at the next billing
        // cycle) replaces the fallback with the authoritative current_end.
        const periodEndFromPayload = unixToIso(subscription.current_end);
        const fallbackMs =
          requestedCycle === "annual"
            ? 365 * 24 * 60 * 60 * 1000
            : 30 * 24 * 60 * 60 * 1000;
        const periodEnd =
          periodEndFromPayload ??
          new Date(Date.now() + fallbackMs).toISOString();

        if (!periodEndFromPayload) {
          console.warn(
            "subscription activation missing current_end; using fallback",
            {
              eventId,
              userId,
              subscriptionId: subscription.id,
              billingCycle: requestedCycle,
              fallbackPeriodEnd: periodEnd,
            },
          );
        }

        const { error } = await admin.rpc("provision_subscription", {
          p_user_id: userId,
          p_source: "razorpay",
          p_plan: requestedPlan,
          p_status: "active",
          p_access_type: "subscription",
          p_current_period_end: periodEnd,
          p_razorpay_subscription_id: subscription.id,
          p_razorpay_plan_id: subscription.plan_id,
          p_billing_cycle: requestedCycle,
          p_beta_expires_at: null,
        });

        if (error) {
          console.error("Failed to activate subscription", {
            eventId,
            userId,
            code: error.code,
            message: error.message,
          });
          return json({ error: "db_update_failed" }, 500);
        }

        console.log("Subscription activated", {
          eventId,
          userId,
          plan: requestedPlan,
          cycle: requestedCycle,
          periodEnd,
        });
        break;
      }

      case "subscription.cancelled": {
        // Cancellation means "do not renew". Access continues until
        // current_period_end. Mark status so UI can show "cancels on X".
        // Preserve the existing period_end if the cancel payload omits it,
        // so "cancelled_but_active" continues to resolve correctly.
        // Preserve the existing period_end if the cancel payload omits it.
        // Terminal event. Per A5 (20261016150000_keep_period_end_on_expiry):
        //   * status becomes 'expired' (never 'active' — no beta conversion),
        //   * current_period_end is retained (falls back to stored value if
        //     the event payload omits current_end),
        //   * Razorpay linkage is cleared,
        //   * beta_expires_at is preserved as-is.
        // A legacy beta user with a future beta_expires_at still resolves to
        // beta_active via resolve_user_access (which checks beta BEFORE
        // status='expired', and only requires plan='free'). No source='beta'
        // is written: source tracks provisioning lineage, not effective access,
        // and resolve_purchase_guard only blocks source='razorpay'.
        const periodEnd =
          unixToIso(subscription.current_end) ??
          existingRow?.current_period_end ??
          null;

        const { error } = await admin.rpc("provision_subscription", {
          p_user_id: userId,
          p_source: "razorpay",
          p_plan: "free",
          p_status: "expired",
          p_access_type: "subscription",
          p_current_period_end: periodEnd,
          p_razorpay_subscription_id: null,
          p_razorpay_plan_id: null,
          p_billing_cycle: null,
          p_beta_expires_at: existingRow?.beta_expires_at ?? null,
        });

        if (error) {
          console.error("Failed to mark subscription cancelled", {
            eventId,
            userId,
            code: error.code,
            message: error.message,
          });
          return json({ error: "db_update_failed" }, 500);
        }

        console.log("Subscription cancelled", {
          eventId,
          userId,
          periodEnd,
        });
        break;
      }

      case "subscription.halted":
      case "subscription.expired":
      case "subscription.completed": {
        // Terminal event. Per A5 (20261016150000_keep_period_end_on_expiry):
        //   * status becomes 'expired' (never 'active' — no beta conversion),
        //   * current_period_end is retained (falls back to stored value if
        //     the event payload omits current_end),
        //   * Razorpay linkage is cleared,
        //   * beta_expires_at is preserved as-is (a legacy beta user with a
        //     future window will still resolve to beta_active via
        //     resolve_user_access, without us writing status='active').
        const periodEnd =
          unixToIso(subscription.current_end) ??
          existingRow?.current_period_end ??
          null;

        const { error } = await admin.rpc("provision_subscription", {
          p_user_id: userId,
          p_source: "razorpay",
          p_plan: "free",
          p_status: "expired",
          p_access_type: "subscription",
          p_current_period_end: periodEnd,
          p_razorpay_subscription_id: null,
          p_razorpay_plan_id: null,
          p_billing_cycle: null,
          p_beta_expires_at: existingRow?.beta_expires_at ?? null,
        });

        if (error) {
          console.error("Failed to downgrade subscription", {
            eventId,
            userId,
            code: error.code,
            message: error.message,
          });
          return json({ error: "db_update_failed" }, 500);
        }

        console.log("Subscription downgraded", {
          eventId,
          userId,
          fallbackPlan,
          reason: eventType,
        });
        break;
      }

      case "subscription.paused":
      case "subscription.resumed":
      case "subscription.authenticated":
      case "subscription.pending": {
        // Not actionable — access is already governed by plan + status,
        // and none of these states change entitlement.
        console.log("Ignoring informational event", { eventId, eventType });
        break;
      }

      default: {
        console.log("Unhandled webhook event type", { eventId, eventType });
        break;
      }
    }

    return json({ ok: true });
  } catch (err) {
    console.error("Unhandled error while processing webhook", {
      eventId,
      eventType,
      message: err instanceof Error ? err.message : String(err),
    });
    return json({ error: "server_error" }, 500);
  }
});
