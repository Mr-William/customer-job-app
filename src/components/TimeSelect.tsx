"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  fmtTime,
  joinClock,
  minuteOptions,
  nearestQuarterHour,
  splitClock,
  type ClockParts,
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
  /**
   * Where the wheels start when no time is set yet (24-hour "HH:MM").
   * Defaults to the current time, rounded to the nearest quarter hour.
   */
  initialTime?: string;
}

const HOURS = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];
const PERIODS: Meridiem[] = ["AM", "PM"];
const DEFAULT_TIME: ClockParts = { hour: "8", minute: "00", period: "AM" };

// Height of one wheel row in px. Must match `.dr-wheel__item` in globals.css.
const ITEM_HEIGHT = 40;
// How long scrolling must pause before the centered row counts as picked.
const SETTLE_MS = 120;

// iOS-style scroll-wheel time picker: hour / minute / AM-PM wheels, with the
// minute wheel limited to 00, 15, 30 and 45. (Native <input type="time">
// ignores `step` in most pickers, so it can't be limited to quarter hours.)
export default function TimeSelect({
  id,
  value,
  onChange,
  label = "Time",
  initialTime,
}: TimeSelectProps) {
  const [open, setOpen] = useState(false);
  // Current time (nearest quarter hour), captured each time the picker opens.
  const [openedAt, setOpenedAt] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLButtonElement>(null);
  // Latest picked parts while the panel is open. Wheels settle independently
  // (and asynchronously), so merging into this — rather than into a possibly
  // stale render's value — stops one wheel from undoing another's change.
  const draft = useRef<ClockParts | null>(null);
  const panelId = useId();

  const parts = splitClock(value);
  const minutes = minuteOptions(parts?.minute);
  // What the wheels show: the current value, else a sensible starting point.
  const start = splitClock(initialTime) ?? splitClock(openedAt) ?? DEFAULT_TIME;
  const shown: ClockParts = parts ?? {
    ...start,
    minute: minutes.includes(start.minute) ? start.minute : "00",
  };

  // Close when clicking/tapping anywhere outside the picker.
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function update(change: Partial<ClockParts>) {
    const next = { ...(draft.current ?? shown), ...change };
    draft.current = next;
    onChange(joinClock(next));
  }

  function toggle() {
    draft.current = null;
    if (!open) setOpenedAt(nearestQuarterHour(new Date()));
    setOpen((o) => !o);
  }

  function close() {
    draft.current = null;
    setOpen(false);
    fieldRef.current?.focus();
  }

  function handleDone() {
    // Accept what the wheels show, even if they were never scrolled.
    if (!parts && !draft.current) onChange(joinClock(shown));
    close();
  }

  function handleClear() {
    onChange("");
    close();
  }

  return (
    <div
      ref={rootRef}
      className="dr-time-picker"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={fieldRef}
        id={id}
        type="button"
        className="dr-input dr-time-picker__field"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        <span className={parts ? undefined : "dr-time-picker__placeholder"}>
          {parts ? fmtTime(value) : "--:-- --"}
        </span>
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </button>

      {open && (
        <div id={panelId} role="dialog" aria-label={label} className="dr-time-picker__panel">
          <div className="dr-time-picker__wheels">
            <div className="dr-time-picker__band" aria-hidden="true" />
            <Wheel
              label={`${label} hour`}
              options={HOURS}
              value={shown.hour}
              onChange={(hour) => update({ hour })}
              autoFocus
            />
            <span className="dr-time-picker__colon" aria-hidden="true">
              :
            </span>
            <Wheel
              label={`${label} minute`}
              options={minutes}
              value={shown.minute}
              onChange={(minute) => update({ minute })}
            />
            <Wheel
              label={`${label} AM or PM`}
              options={PERIODS}
              value={shown.period}
              onChange={(period) => update({ period: period as Meridiem })}
            />
          </div>
          <div className="dr-time-picker__actions">
            <button type="button" className="dr-time-picker__clear" onClick={handleClear}>
              Clear
            </button>
            <button type="button" className="dr-time-picker__done" onClick={handleDone}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface WheelProps {
  label: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}

// One scrollable, snapping column. The row in the middle band is the pick.
function Wheel({ label, options, value, onChange, autoFocus }: WheelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const baseId = useId();
  const index = Math.max(0, options.indexOf(value));

  // Keep the scroll position on the selected row (on open, and whenever the
  // value changes from outside, e.g. via keyboard).
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && Math.round(el.scrollTop / ITEM_HEIGHT) !== index) {
      el.scrollTop = index * ITEM_HEIGHT;
    }
  }, [index]);

  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  function handleScroll() {
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const i = Math.min(options.length - 1, Math.max(0, Math.round(el.scrollTop / ITEM_HEIGHT)));
      if (options[i] !== value) onChange(options[i]);
    }, SETTLE_MS);
  }

  function scrollToIndex(i: number) {
    ref.current?.scrollTo({ top: i * ITEM_HEIGHT, behavior: "smooth" });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const last = options.length - 1;
    const next =
      e.key === "ArrowUp" ? index - 1
      : e.key === "ArrowDown" ? index + 1
      : e.key === "PageUp" ? index - 3
      : e.key === "PageDown" ? index + 3
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    const clamped = Math.min(last, Math.max(0, next));
    if (clamped !== index) onChange(options[clamped]);
  }

  return (
    <div
      ref={ref}
      className="dr-wheel"
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={`${baseId}-${index}`}
      onScroll={handleScroll}
      onKeyDown={handleKeyDown}
    >
      {options.map((option, i) => (
        <div
          key={option}
          id={`${baseId}-${i}`}
          role="option"
          aria-selected={i === index}
          className={`dr-wheel__item${i === index ? " dr-wheel__item--selected" : ""}`}
          onClick={() => scrollToIndex(i)}
        >
          {option}
        </div>
      ))}
    </div>
  );
}
