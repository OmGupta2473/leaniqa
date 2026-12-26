export async function routeSubscriptionWebhook<T>(
  notes: Record<string, string> | null | undefined,
  gym: () => Promise<T>,
  personal: () => Promise<T>,
): Promise<T> {
  if (notes?.type === "gym" || notes?.kind === "gym") return await gym();
  return await personal();
}
