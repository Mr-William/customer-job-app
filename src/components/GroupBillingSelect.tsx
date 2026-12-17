"use client";
import { useState } from "react";
import type { BillingGroup } from "@/lib/jobGroups";

interface GroupBillingSelectProps {
  group: BillingGroup;
  /** Called after a change was saved successfully (parents reload data). */
  onSaved?: () => void;
  compact?: boolean;
}

const OPTIONS: { value: "" | "sent" | "paid"; label: string }[] = [
  { value: "", label: "Not billed" },
  { value: "sent", label: "📄 Bill sent" },
  { value: "paid", label: "💰 Bill paid" },
];

function toValue(group: BillingGroup): "" | "sent" | "paid" {
  if (group.billPaid) return "paid";
  if (group.billSent) return "sent";
  return "";
}

/**
 * Single billing control for a job group: the whole group is one bill, so
 * this select is the only place its sent/paid status changes.
 */
export default function GroupBillingSelect({ group, onSaved, compact }: GroupBillingSelectProps) {
  const [value, setValue] = useState<"" | "sent" | "paid">(toValue(group));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleChange(next: "" | "sent" | "paid") {
    const previous = value;
    setValue(next);
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/job-groups/${group.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          billSent: next === "sent" || next === "paid",
          billPaid: next === "paid",
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not update group billing.");
      }
      onSaved?.();
    } catch (err) {
      setValue(previous); // revert — the change did not save
      setError(err instanceof Error ? err.message : "Could not update group billing.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <span onClick={(e) => e.stopPropagation()}>
      <select
        className="dr-input"
        aria-label="Group billing status"
        value={value}
        disabled={saving}
        onChange={(e) => void handleChange(e.target.value as "" | "sent" | "paid")}
        style={{
          width: "auto",
          padding: compact ? "4px 8px" : "6px 10px",
          fontSize: "13px",
          cursor: saving ? "wait" : "pointer",
        }}
      >
        {OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error && (
        <span className="text-xs" style={{ color: "var(--danger, #ef4444)", marginLeft: 8 }}>
          {error}
        </span>
      )}
    </span>
  );
}
