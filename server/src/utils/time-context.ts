/**
 * Shared time-context helpers for LLM prompt injection.
 * Pure functions — no async, no DB, no heavy imports.
 *
 * Every helper accepts an optional IANA timezone (e.g. "Asia/Kolkata"). When a
 * valid timezone is supplied the result reflects the USER's local time; when it
 * is omitted or invalid, display helpers fall back to the server's local time
 * and numeric helpers fall back to UTC.
 */

export type TimeOfDay = "morning" | "afternoon" | "evening" | "night";

/** True when `tz` is a usable IANA timezone identifier. */
export function isValidTimeZone(tz?: string | null): tz is string {
  if (!tz || typeof tz !== "string") return false;
  try {
    // Throws RangeError for an unknown timezone.
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function zoneOpts(tz?: string): { timeZone?: string } {
  return isValidTimeZone(tz) ? { timeZone: tz } : {};
}

/** Short timezone label for prompts, e.g. " IST" / " PDT". Empty if unavailable. */
function zoneLabel(now: Date, tz?: string): string {
  if (!isValidTimeZone(tz)) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "short",
    }).formatToParts(now);
    const name = parts.find((p) => p.type === "timeZoneName")?.value;
    return name ? ` ${name}` : "";
  } catch {
    return "";
  }
}

// ─── Numeric helpers (timezone-aware) ───────────────────────────────────────

/** Hour 0-23 in the given timezone (UTC fallback). */
export function getLocalHour(now: Date, timezone?: string): number {
  if (!isValidTimeZone(timezone)) return now.getUTCHours();
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hour12: false,
    }).formatToParts(now);
    const hour = parts.find((p) => p.type === "hour")?.value;
    return hour != null ? parseInt(hour, 10) % 24 : now.getUTCHours();
  } catch {
    return now.getUTCHours();
  }
}

/** Day of week 0-6 (Sun-Sat) in the given timezone (UTC fallback). */
export function getLocalDayOfWeek(now: Date, timezone?: string): number {
  if (!isValidTimeZone(timezone)) return now.getUTCDay();
  try {
    const wd = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
    }).format(now);
    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return map[wd] ?? now.getUTCDay();
  } catch {
    return now.getUTCDay();
  }
}

/** YYYY-MM-DD in the given timezone (UTC fallback). */
export function getLocalDateString(now: Date, timezone?: string): string {
  if (!isValidTimeZone(timezone)) return now.toISOString().slice(0, 10);
  try {
    // en-CA renders as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Coarse part-of-day bucket from an hour 0-23. */
export function getTimeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

// ─── Current-time header ────────────────────────────────────────────────────

export function formatTimeContext(timezone?: string): string {
  const now = new Date();
  const opts = zoneOpts(timezone);
  const time = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...opts,
  });
  const day = now.toLocaleDateString("en-US", { weekday: "long", ...opts });
  const date = now.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    ...opts,
  });
  return `[Current time: ${day}, ${date}, ${time}${zoneLabel(now, timezone)}]`;
}

// ─── Messages with timestamps ───────────────────────────────────────────────

export function formatMessagesWithTime(
  messages: { role: string; content: string; timestamp?: string | Date }[],
  timezone?: string
): string {
  if (!messages.length) return "";

  const clockOpts: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...zoneOpts(timezone),
  };

  return messages
    .map((m, i) => {
      const ts = m.timestamp ? new Date(m.timestamp) : null;

      if (!ts || isNaN(ts.getTime())) {
        return `${m.role}: ${m.content}`;
      }

      if (i === 0) {
        const clock = ts.toLocaleTimeString("en-US", clockOpts);
        return `[${clock}] ${m.role}: ${m.content}`;
      }

      const prevTs = messages[i - 1].timestamp
        ? new Date(messages[i - 1].timestamp as string)
        : null;

      if (prevTs && !isNaN(prevTs.getTime())) {
        const diffMin = Math.round(
          (ts.getTime() - prevTs.getTime()) / 60_000
        );
        if (diffMin <= 0) {
          return `${m.role}: ${m.content}`;
        }
        const gap =
          diffMin < 60
            ? `+${diffMin}min`
            : `+${Math.round(diffMin / 60)}h`;
        return `[${gap}] ${m.role}: ${m.content}`;
      }

      const clock = ts.toLocaleTimeString("en-US", clockOpts);
      return `[${clock}] ${m.role}: ${m.content}`;
    })
    .join("\n");
}

// ─── Memories with relative age ─────────────────────────────────────────────

export function formatMemoriesWithAge(
  memories: { text: string; createdAt?: Date | string }[],
  limit = 20
): string {
  return memories
    .slice(0, limit)
    .map((m) => {
      const age = m.createdAt ? relativeAge(new Date(m.createdAt)) : "";
      return age ? `- ${m.text} (${age})` : `- ${m.text}`;
    })
    .join("\n");
}

// ─── Internal helper ────────────────────────────────────────────────────────

function relativeAge(date: Date): string {
  const ms = Date.now() - date.getTime();
  if (ms < 0) return "";
  const hours = ms / (1000 * 60 * 60);
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.round(hours)}h ago`;
  const days = hours / 24;
  if (days < 7) return `${Math.round(days)}d ago`;
  if (days < 30) return `${Math.round(days / 7)}w ago`;
  return `${Math.round(days / 30)}mo ago`;
}
