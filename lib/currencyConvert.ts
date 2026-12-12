import "server-only";

/**
 * Converts between any two currencies for the funds check, through USD rates
 * from exchangerate-api (EXCHANGE_RATE_API_KEY).
 *
 * Kept apart from lib/exchangeRate.ts, which prices Paystack charges and must
 * never change behaviour because of this. Same caching idea: one fetch per
 * 12 hours per instance, the stale table on upstream failure, and null (not
 * a guess) when there's no table at all, so the check says "unknown".
 */

const TTL_MS = 12 * 60 * 60 * 1000;
let cached: { rates: Record<string, number>; fetchedAt: number } | null = null;

async function usdRates(): Promise<Record<string, number> | null> {
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) return cached.rates;
  const key = process.env.EXCHANGE_RATE_API_KEY;
  if (!key) return cached?.rates ?? null;
  try {
    const res = await fetch(`https://v6.exchangerate-api.com/v6/${key}/latest/USD`, { signal: AbortSignal.timeout(8000) });
    const body = await res.json();
    const rates = body?.conversion_rates;
    if (body?.result !== "success" || !rates || typeof rates.USD !== "number") {
      throw new Error(`Unexpected exchange-rate response: ${body?.result ?? res.status}`);
    }
    cached = { rates, fetchedAt: Date.now() };
    return rates;
  } catch (err) {
    console.error("[currency] rate refresh failed:", err instanceof Error ? err.message : err);
    return cached?.rates ?? null;
  }
}

/** amount in `from` expressed in `to`, or null when either rate is unavailable. */
export async function convertCurrency(amount: number, from: string, to: string): Promise<number | null> {
  const a = from.toUpperCase();
  const b = to.toUpperCase();
  if (a === b) return amount;
  const rates = await usdRates();
  const ra = rates?.[a];
  const rb = rates?.[b];
  if (typeof ra !== "number" || typeof rb !== "number" || ra <= 0 || rb <= 0) return null;
  return (amount / ra) * rb;
}
