// Shared clock-time helpers for job scheduling (start time / end time).

// "14:30" → "2:30 PM". Returns "" when no time set.
export function fmtTime(t: string | null | undefined): string {
  if (!t) return "";
  const [hStr, mStr] = t.split(":");
  const h = parseInt(hStr, 10);
  if (isNaN(h)) return t;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr || "00"} ${suffix}`;
}

// "14:30", "16:00" → "2:30 PM – 4:00 PM"; falls back to whichever time is set.
export function fmtTimeRange(
  start: string | null | undefined,
  end: string | null | undefined
): string {
  const startLabel = fmtTime(start);
  const endLabel = fmtTime(end);
  if (startLabel && endLabel) return `${startLabel} – ${endLabel}`;
  return startLabel || endLabel;
}

// Decimal hours between two "HH:MM" clock times (e.g. "09:00", "11:30" → 2.5).
// Returns null when either time is invalid or the end is not after the start.
export function hoursBetween(start: string, end: string): number | null {
  const parse = (value: string) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(value);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;
    return hours * 60 + minutes;
  };
  const startMinutes = parse(start);
  const endMinutes = parse(end);
  if (startMinutes === null || endMinutes === null) return null;
  const diff = endMinutes - startMinutes;
  if (diff <= 0) return null;
  return Math.round((diff / 60) * 100) / 100;
}

// Minute choices offered by the job time pickers: quarter hours only.
export const QUARTER_HOUR_MINUTES = ["00", "15", "30", "45"] as const;

export type Meridiem = "AM" | "PM";

export interface ClockParts {
  hour: string; // "1".."12"
  minute: string; // "00".."59"
  period: Meridiem;
}

// "14:30" or "14:30:00" (Postgres `time`) → { hour: "2", minute: "30", period: "PM" }.
// Returns null when no valid time is set.
export function splitClock(value: string | null | undefined): ClockParts | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return {
    hour: String(hours % 12 === 0 ? 12 : hours % 12),
    minute: match[2],
    period: hours >= 12 ? "PM" : "AM",
  };
}

// { hour: "2", minute: "30", period: "PM" } → "14:30" (24-hour "HH:MM").
export function joinClock({ hour, minute, period }: ClockParts): string {
  const h12 = Number(hour) % 12;
  const h24 = period === "PM" ? h12 + 12 : h12;
  return `${String(h24).padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

// AM/PM to assume when someone picks an hour before choosing AM/PM:
// 7–11 → morning; 12 and 1–6 → afternoon (typical working hours).
export function defaultPeriodForHour(hour: string): Meridiem {
  const h = Number(hour);
  return h >= 7 && h <= 11 ? "AM" : "PM";
}

// Minute options for the picker. Always the four quarter hours; an existing
// off-quarter minute (e.g. a legacy "09:07") is kept so it isn't silently lost.
export function minuteOptions(current?: string | null): string[] {
  const options: string[] = [...QUARTER_HOUR_MINUTES];
  if (current && !options.includes(current)) {
    options.push(current);
    options.sort();
  }
  return options;
}
