import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verifyGymOrderSignature, verifyRazorpaySubscriptionSignature } from "../_shared/verifyGymOrderSignature.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error_code: "method_not_allowed" }, 405);
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error_code: "missing_auth" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const secret = Deno.env.get("RAZORPAY_KEY_SECRET");
    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!secret || !keyId || !serviceKey) return json({ error_code: "payment_misconfiguration" }, 500);
    const client = createClient(url, anon, { global: { headers: { Authorization: auth } } });
    const { data: { user }, error } = await client.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (error || !user) return json({ error_code: "invalid_token" }, 401);
    const body = await req.json().catch(() => null) as {
      type?: unknown; payment_id?: unknown; subscription_id?: unknown;
      order_id?: unknown; signature?: unknown;
    } | null;
    const paymentId = body?.payment_id;
    const signature = body?.signature;
    if (typeof paymentId !== "string" || typeof signature !== "string") {
      return json({ error_code: "invalid_request" }, 400);
    }
    let valid = false;
    if (body?.type === "subscription" && typeof body.subscription_id === "string") {
      valid = await verifyRazorpaySubscriptionSignature(paymentId, body.subscription_id, signature, secret);
    } else if (body?.type === "order" && typeof body.order_id === "string") {
      valid = await verifyGymOrderSignature(body.order_id, paymentId, signature, secret);
    } else {
      return json({ error_code: "invalid_request" }, 400);
    }
    if (!valid) return json({ error_code: "invalid_signature" }, 401);

    const payment = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` },
    });
    if (!payment.ok) return json({ error_code: "payment_verification_failed" }, 502);
    const entity = await payment.json() as { id?: string; status?: string; captured?: boolean; amount?: number; order_id?: string; subscription_id?: string };
    if (entity.id !== paymentId || entity.status !== "captured" || entity.captured !== true) {
      return json({ error_code: "payment_not_captured" }, 409);
    }
    if (body?.type === "subscription" && entity.subscription_id !== body.subscription_id) {
      return json({ error_code: "subscription_mismatch" }, 409);
    }
    if (body?.type === "order" && entity.order_id !== body.order_id) {
      return json({ error_code: "order_mismatch" }, 409);
    }
    return json({ ok: true });
  } catch (error) {
    console.error("verify-razorpay-payment", error);
    return json({ error_code: "server_error" }, 500);
  }
});
