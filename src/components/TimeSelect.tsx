"use client";
import {
  defaultPeriodForHour,
  joinClock,
  minuteOptions,
  splitClock,
  type Meridiem,
} from "@/lib/time";

interface TimeSelectProps {
  id?: string;
  /** 24-hour "HH:MM" (or "HH:MM:SS"); "" when not set. */
  value: string;
  /** Called with 24-hour "HH:MM", or "" when cleared. */
  onChange: (value: string) => void;
  /** Accessible name prefix, e.g. "Start time". */
  label?: string;
}

const HOURS = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];

// Hour / minute / AM-PM pickers. Native <input type="time"> ignores `step` in
// most browsers' pickers (iOS/Android spinners, Chrome's dropdown), so minutes
// are offered as a select limited to 00, 15, 30 and 45 instead.
export default function TimeSelect({ id, value, onChange, label = "Time" }: TimeSelectProps) {
  const parts = splitClock(value);

  function handleHour(hour: string) {
    if (!hour) {
      onChange("");
      return;
    }
    onChange(
      joinClock({
        hour,
        minute: parts?.minute ?? "00",
        period: parts?.period ?? defaultPeriodForHour(hour),
      })
    );
  }

  function handleMinute(minute: string) {
    const hour = parts?.hour ?? "8";
    onChange(joinClock({ hour, minute, period: parts?.period ?? defaultPeriodForHour(hour) }));
  }

  function handlePeriod(period: Meridiem) {
    const hour = parts?.hour ?? "8";
    onChange(joinClock({ hour, minute: parts?.minute ?? "00", period }));
  }

  return (
    <div className="dr-time-select">
      <select
        id={id}
        className="dr-input"
        aria-label={`${label} hour`}
        value={parts?.hour ?? ""}
        onChange={(e) => handleHour(e.target.value)}
      >
        <option value="">--</option>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span aria-hidden="true" className="dr-time-select__colon">:</span>
      <select
        className="dr-input"
        aria-label={`${label} minute`}
        value={parts?.minute ?? ""}
        onChange={(e) => handleMinute(e.target.value)}
      >
        {!parts && <option value="">--</option>}
        {minuteOptions(parts?.minute).map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <select
        className="dr-input"
        aria-label={`${label} AM or PM`}
        value={parts?.period ?? ""}
        onChange={(e) => handlePeriod(e.target.value as Meridiem)}
      >
        {!parts && <option value="">--</option>}
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}
