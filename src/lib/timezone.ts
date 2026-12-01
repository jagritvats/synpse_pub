/**
 * Device-inferred location helpers. Used to silently tell the backend the
 * user's timezone/locale so the companion's sense of "now" matches the user's
 * local time across chat, journals, and proactive messaging.
 */

export interface InferredLocation {
  timezone?: string;
  locale?: string;
  countryCode?: string;
}

/** Read the browser's timezone, locale, and (best-effort) country code. */
export function detectInferredLocation(): InferredLocation {
  const result: InferredLocation = {};
  if (typeof Intl === "undefined") return result;

  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) result.timezone = tz;
  } catch {
    /* ignore */
  }

  try {
    const locale =
      typeof navigator !== "undefined" ? navigator.language : undefined;
    if (locale) {
      result.locale = locale;
      // Locales like "en-IN" carry a region subtag we can use as country.
      const region = locale.split("-")[1];
      if (region && region.length === 2) {
        result.countryCode = region.toUpperCase();
      }
    }
  } catch {
    /* ignore */
  }

  return result;
}
