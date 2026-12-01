export type BillingCurrency = "INR" | "USD";

export function detectBillingCurrency(): BillingCurrency {
  if (typeof window === "undefined") return "USD";
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return "INR";
    const langs = [navigator.language, ...(navigator.languages || [])];
    if (langs.some((l) => l?.toLowerCase().endsWith("-in"))) return "INR";
  } catch {
    // fall through to USD
  }
  return "USD";
}
