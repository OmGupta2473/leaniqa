export async function routeGymOneTimeOrder<T>(
  orderId: string | null | undefined,
  lookupOrder: (orderId: string) => Promise<boolean>,
  processGymOrder: () => Promise<T>,
  continueOtherWebhook: () => Promise<T | null>,
): Promise<T | null> {
  if (orderId && await lookupOrder(orderId)) return await processGymOrder();
  return await continueOtherWebhook();
}
