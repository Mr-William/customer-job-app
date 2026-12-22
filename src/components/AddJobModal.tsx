"use client";
import { useEffect, useState } from "react";
import { hoursBetween, suggestEndTime } from "@/lib/time";
import TimeSelect from "@/components/TimeSelect";

interface AddJobModalProps {
  customerId: number;
  customerName: string;
  onClose: () => void;
  onSuccess: () => void;
}

// Minimal shapes for the "part of another job" picker.
interface PickerJob {
  id: number;
  employeeName: string;
  workCompleted: string;
  scheduledDate?: string | null;
  groupId?: number | null;
}
interface PickerGroup {
  id: number;
  billSent: boolean;
  billPaid: boolean;
}

export default function AddJobModal({
  customerId,
  customerName,
  onClose,
  onSuccess,
}: AddJobModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [employeeName, setEmployeeName] = useState("");
  const [totalHours, setTotalHours] = useState("");
  const [workCompleted, setWorkCompleted] = useState("");
  const [jobCompleted, setJobCompleted] = useState(false);
  const [jobPartiallyCompleted, setJobPartiallyCompleted] = useState(false);
  const [additionalWorkRecommended, setAdditionalWorkRecommended] = useState(false);
  const [billStatus, setBillStatus] = useState<"sent" | "paid" | "">("");
  const [additionalDetails, setAdditionalDetails] = useState(
    "Materials used:\n\nAdditional notes:"
  );
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledStartTime, setScheduledStartTime] = useState("");
  const [scheduledEndTime, setScheduledEndTime] = useState("");

  // "This job is part of another job" → joins that job's billing group.
  const [partOfGroup, setPartOfGroup] = useState(false);
  const [partOfJobId, setPartOfJobId] = useState("");
  const [pickerJobs, setPickerJobs] = useState<PickerJob[] | null>(null);
  const [pickerGroups, setPickerGroups] = useState<PickerGroup[]>([]);
  const [pickerError, setPickerError] = useState("");

  // Load the customer's other jobs up front so the checkbox can be disabled
  // when there is nothing to group with yet.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/customers/${customerId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("load failed"))))
      .then((data) => {
        if (cancelled) return;
        setPickerJobs(data.customer?.jobs || []);
        setPickerGroups(data.customer?.jobGroups || []);
      })
      .catch(() => {
        if (!cancelled) setPickerError("Could not load this customer's jobs.");
      });
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  function groupMemberCount(groupId: number): number {
    return pickerJobs ? pickerJobs.filter((j) => j.groupId === groupId).length : 0;
  }

  function handlePartOfGroupChange(checked: boolean) {
    setPartOfGroup(checked);
    if (!checked) setPartOfJobId("");
    setBillStatus(""); // billing belongs to the group while grouped
  }

  const computedHours = hoursBetween(scheduledStartTime, scheduledEndTime);
  const invalidTimeRange =
    computedHours === null &&
    scheduledStartTime !== "" &&
    scheduledEndTime !== "";

  // Total Hours always follows the start/end times: as soon as both are set to
  // a valid range (e.g. after typing the end time), it is recalculated and
  // repopulated. When either time is missing it is left alone so the user can
  // type it by hand; a later change to either time recalculates it again.
  function syncHours(start: string, end: string) {
    const hours = hoursBetween(start, end);
    if (hours !== null) setTotalHours(String(hours));
  }

  function handleStartChange(value: string) {
    setScheduledStartTime(value);
    syncHours(value, scheduledEndTime);
  }

  function handleEndChange(value: string) {
    setScheduledEndTime(value);
    syncHours(scheduledStartTime, value);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (invalidTimeRange) {
      setError("End time must be after start time.");
      return;
    }
    if (partOfGroup && !partOfJobId) {
      setError("Select the job this job is part of.");
      return;
    }
    setLoading(true);

    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId,
          employeeName,
          totalHoursWorked: parseFloat(totalHours),
          workCompleted,
          jobCompleted,
          jobPartiallyCompleted,
          additionalWorkRecommended,
          billSent: jobCompleted && (billStatus === "sent" || billStatus === "paid"),
          billPaid: jobCompleted && billStatus === "paid",
          additionalDetails,
          scheduledDate: scheduledDate || null,
          scheduledTime: scheduledStartTime || null,
          scheduledEndTime: scheduledEndTime || null,
          // Grouped jobs are billed once through their group; the server
          // resolves (or creates) the group from the picked job.
          ...(partOfGroup ? { partOfJobId: Number(partOfJobId) } : {}),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to add job.");
      } else {
        onSuccess();
        onClose();
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-content slide-in">
        {/* Header */}
        <div className="flex items-start justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold" style={{ color: "var(--accent-orange)" }}>
              Add Job
            </h2>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
              For: <span style={{ color: "var(--text-primary)" }}>{customerName}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "var(--text-muted)",
              fontSize: "22px",
              cursor: "pointer",
              lineHeight: 1,
              padding: "4px",
            }}
          >
            ×
          </button>
        </div>

        {error && <div className="alert-error mb-4">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Employee Name */}
          <div>
            <label className="dr-label">Employee Name *</label>
            <input
              className="dr-input"
              type="text"
              placeholder="e.g. Mike Johnson"
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              required
            />
          </div>

          {/* Scheduled Date + Start/End Time */}
          <div>
            <label className="dr-label" htmlFor="add-job-scheduled-date">
              Scheduled Date{" "}
              <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                (optional — leave blank to add to Unscheduled Jobs)
              </span>
            </label>
            <input
              id="add-job-scheduled-date"
              className="dr-input"
              type="date"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
              <div>
                <label className="dr-label" htmlFor="add-job-start-time">
                  Start Time{" "}
                  <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                    (optional)
                  </span>
                </label>
                <TimeSelect
                  id="add-job-start-time"
                  label="Start time"
                  value={scheduledStartTime}
                  onChange={handleStartChange}
                />
              </div>
              <div>
                <label className="dr-label" htmlFor="add-job-end-time">
                  End Time{" "}
                  <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                    (optional)
                  </span>
                </label>
                <TimeSelect
                  id="add-job-end-time"
                  label="End time"
                  initialTime={suggestEndTime(scheduledStartTime)}
                  value={scheduledEndTime}
                  onChange={handleEndChange}
                />
              </div>
            </div>
            {invalidTimeRange && (
              <p className="text-xs mt-1" style={{ color: "var(--danger, #ef4444)" }}>
                End time must be after the start time.
              </p>
            )}
          </div>

          {/* Total Hours */}
          <div>
            <label className="dr-label">Total Hours Worked *</label>
            <input
              className="dr-input"
              type="number"
              step="0.25"
              min="0"
              placeholder="e.g. 3.5"
              value={totalHours}
              onChange={(e) => setTotalHours(e.target.value)}
              required
            />
            {computedHours !== null ? (
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                Calculated automatically from the start and end times — changing a time updates it.
              </p>
            ) : scheduledStartTime !== "" && scheduledEndTime === "" ? (
              <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                No end time yet — enter Total Hours now or fill the End Time later by editing the job.
              </p>
            ) : null}
          </div>

          {/* Work Completed */}
          <div>
            <label className="dr-label">Work Completed *</label>
            <textarea
              className="dr-input"
              rows={3}
              placeholder="Describe the work that was completed..."
              value={workCompleted}
              onChange={(e) => setWorkCompleted(e.target.value)}
              required
              style={{ resize: "vertical" }}
            />
          </div>

          {/* Completion status and the independent additional-work recommendation flag */}
          <div>
            <label className="dr-label mb-3">Job Status *</label>
            <div className="space-y-3">
              {([
                { value: "completed", label: "Job Completed", checked: jobCompleted },
                { value: "partial", label: "Job Partially Completed", checked: jobPartiallyCompleted },
                { value: "additional", label: "Additional Work Recommended", checked: additionalWorkRecommended },
              ] as const).map((opt) => {
                const selectedColor = opt.value === "additional" ? "#3b82f6" : "var(--accent-orange)";
                return (
                  <label
                    key={opt.value}
                    className="flex items-center gap-3 cursor-pointer"
                    style={{
                      padding: "12px",
                      borderRadius: "8px",
                      border: `1px solid ${opt.checked ? (opt.value === "additional" ? "rgba(59,130,246,0.5)" : "rgba(249,115,22,0.5)") : "var(--border-color)"}`,
                      background: opt.checked ? (opt.value === "additional" ? "rgba(59,130,246,0.08)" : "rgba(249,115,22,0.08)") : "transparent",
                      transition: "all 0.15s",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        if (opt.value === "completed") {
                          setJobCompleted(checked);
                          if (checked) setJobPartiallyCompleted(false);
                          else setBillStatus("");
                        } else if (opt.value === "partial") {
                          setJobPartiallyCompleted(checked);
                          if (checked) {
                            setJobCompleted(false);
                            setBillStatus("");
                          }
                        } else {
                          setAdditionalWorkRecommended(checked);
                        }
                      }}
                      style={{ accentColor: selectedColor, width: "16px", height: "16px" }}
                    />
                    <span
                      className="font-medium text-sm"
                      style={{ color: opt.checked ? selectedColor : "var(--text-primary)" }}
                    >
                      {opt.label}
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
              Additional work can be recommended even when a job is marked complete.
            </p>
          </div>

          {/* Billing — only shown when Job Completed (and not grouped:
              grouped jobs are billed once through their group) */}
          {jobCompleted && !partOfGroup && (
            <div
              className="fade-in"
              style={{
                padding: "16px",
                borderRadius: "8px",
                background: "rgba(34,197,94,0.05)",
                border: "1px solid rgba(34,197,94,0.2)",
              }}
            >
              <label className="dr-label mb-3" style={{ color: "var(--success)" }}>
                Billing Status
              </label>
              <div className="space-y-2">
                {[
                  { value: "sent", label: "Bill Sent" },
                  { value: "paid", label: "Bill Paid" },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    className="flex items-center gap-3 cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="billStatus"
                      value={opt.value}
                      checked={billStatus === opt.value}
                      onChange={() => setBillStatus(opt.value as typeof billStatus)}
                      style={{ accentColor: "var(--success)", width: "16px", height: "16px" }}
                    />
                    <span className="text-sm" style={{ color: "var(--text-primary)" }}>
                      {opt.label}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Grouping — bill several jobs as one */}
          <div
            className="fade-in"
            style={{
              padding: "16px",
              borderRadius: "8px",
              background: "rgba(139,92,246,0.05)",
              border: "1px solid rgba(139,92,246,0.25)",
            }}
          >
            <label
              className="flex items-center gap-3 cursor-pointer"
              style={{ opacity: !pickerJobs || pickerError ? 0.6 : 1 }}
            >
              <input
                type="checkbox"
                checked={partOfGroup}
                disabled={!pickerJobs || pickerJobs.length === 0 || !!pickerError}
                onChange={(e) => handlePartOfGroupChange(e.target.checked)}
                style={{ accentColor: "#8b5cf6", width: "16px", height: "16px" }}
              />
              <span className="font-medium text-sm" style={{ color: "var(--text-primary)" }}>
                This job is part of another job (billed together)
              </span>
            </label>
            {pickerError && (
              <p className="text-xs mt-2" style={{ color: "var(--danger, #ef4444)" }}>
                {pickerError}
              </p>
            )}
            {!pickerError && pickerJobs && pickerJobs.length === 0 && (
              <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
                No other jobs for this customer yet — grouping becomes available once
                there is another job to group with.
              </p>
            )}
            {partOfGroup && pickerJobs && pickerJobs.length > 0 && (
              <div className="mt-3 fade-in">
                <label className="dr-label" htmlFor="add-job-part-of">
                  This job is part of:
                </label>
                <select
                  id="add-job-part-of"
                  className="dr-input"
                  value={partOfJobId}
                  onChange={(e) => setPartOfJobId(e.target.value)}
                  required
                >
                  <option value="">Select a job…</option>
                  {pickerJobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.scheduledDate || "No date"} - {j.workCompleted}
                      {j.groupId ? ` · joins group of ${groupMemberCount(j.groupId)} jobs` : ""}
                    </option>
                  ))}
                </select>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                  Grouped jobs become one billing unit: the group is billed once, more jobs can be
                  added later, and the completed/partial status is shared by all members.
                </p>
              </div>
            )}
          </div>

          {/* Additional Details */}
          <div>
            <label className="dr-label">Additional Details</label>
            <textarea
              className="dr-input"
              rows={4}
              value={additionalDetails}
              onChange={(e) => setAdditionalDetails(e.target.value)}
              placeholder="Materials used, notes, etc."
              style={{ resize: "vertical" }}
            />
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="dr-btn-secondary flex-1"
              style={{ justifyContent: "center" }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="dr-btn-primary flex-1"
              disabled={loading || (!jobCompleted && !jobPartiallyCompleted && !additionalWorkRecommended) || invalidTimeRange}
              style={{ justifyContent: "center" }}
            >
              {loading ? "Saving..." : "Save Job"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
