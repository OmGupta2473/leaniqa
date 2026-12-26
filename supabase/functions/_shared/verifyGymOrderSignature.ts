async function hmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(expected: string, signature: string): boolean {
  if (expected.length !== signature.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  return difference === 0;
}

export async function verifyGymOrderSignature(orderId: string, paymentId: string, signature: string, secret: string): Promise<boolean> {
  return constantTimeEqual(await hmac(`${orderId}|${paymentId}`, secret), signature);
}

export async function verifyRazorpaySubscriptionSignature(paymentId: string, subscriptionId: string, signature: string, secret: string): Promise<boolean> {
  return constantTimeEqual(await hmac(`${paymentId}|${subscriptionId}`, secret), signature);
}
