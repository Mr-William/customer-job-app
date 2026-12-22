"use client";
import { useEffect, useRef, useState } from "react";
import { hoursBetween, suggestEndTime } from "@/lib/time";
import TimeSelect from "@/components/TimeSelect";
import { uploadJobPhoto, type JobPhoto } from "@/lib/jobPhotos";
import JobPhotoButtons from "@/components/JobPhotoButtons";
import JobPhotoGallery from "@/components/JobPhotoGallery";

interface Job {
  id: number;
  customerId: number;
  employeeName: string;
  totalHoursWorked: number;
  workCompleted: string;
  jobCompleted: boolean;
  jobPartiallyCompleted: boolean;
  additionalWorkRecommended: boolean;
  billSent: boolean;
  billPaid: boolean;
  additionalDetails: string | null;
  groupId?: number | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  scheduledEndTime?: string | null;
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

interface EditJobModalProps {
  job: Job;
  customerName: string;
  onClose: () => void;
  onSuccess: () => void;
}

export default function EditJobModal({
  job,
  customerName,
  onClose,
  onSuccess,
}: EditJobModalProps) {
  const [loading, setLoading] = useState(false);
  const [photos, setPhotos] = useState<JobPhoto[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [photoChooserOpen, setPhotoChooserOpen] = useState(false);
  const [photoTitle, setPhotoTitle] = useState("");
  const [photoDescription, setPhotoDescription] = useState("");
  const [photoSaving, setPhotoSaving] = useState(false);
  const libraryInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  async function loadPhotos() {
    const response = await fetch(`/api/jobs/${job.id}/photos`);
    if (response.ok) setPhotos((await response.json()).photos);
  }

  // Load up front so the View Photos count badge is accurate without
  // having to open the gallery first.
  useEffect(() => {
    fetch(`/api/jobs/${job.id}/photos`)
      .then(response => response.ok ? response.json() : { photos: [] })
      .then(data => setPhotos(data.photos || []))
      .catch(() => {});
  }, [job.id]);
  async function savePhoto() {
    if (!pendingPhoto) return;
    setPhotoSaving(true); setPhotoError("");
    try {
      const photo = await uploadJobPhoto(job.id, pendingPhoto, { title: photoTitle, description: photoDescription });
      setPhotos(current => [photo, ...current]);
      setPendingPhoto(null); setPhotoTitle(""); setPhotoDescription("");
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : "Could not save photo. Please try again.");
    } finally { setPhotoSaving(false); }
  }
  const [error, setError] = useState("");

  const getInitialBill = () => {
    if (job.billPaid) return "paid";
    if (job.billSent) return "sent";
    return "";
  };

  const [employeeName, setEmployeeName] = useState(job.employeeName);
  const [totalHours, setTotalHours] = useState(String(job.totalHoursWorked));
  const [workCompleted, setWorkCompleted] = useState(job.workCompleted);
  const [jobCompleted, setJobCompleted] = useState(job.jobCompleted);
  const [jobPartiallyCompleted, setJobPartiallyCompleted] = useState(
    job.jobPartiallyCompleted && !job.jobCompleted
  );
  const [additionalWorkRecommended, setAdditionalWorkRecommended] = useState(
    job.additionalWorkRecommended
  );
  const [billStatus, setBillStatus] = useState<"sent" | "paid" | "">(
    getInitialBill() as "sent" | "paid" | ""
  );
  const [additionalDetails, setAdditionalDetails] = useState(
    job.additionalDetails || "Materials used:\n\nAdditional notes:"
  );
  const [scheduledDate, setScheduledDate] = useState(job.scheduledDate || "");
  const [scheduledStartTime, setScheduledStartTime] = useState(
    job.scheduledTime || ""
  );
  const [scheduledEndTime, setScheduledEndTime] = useState(
    job.scheduledEndTime || ""
  );

  // "This job is part of another job" → joins/keeps a billing group.
  const [partOfGroup, setPartOfGroup] = useState(!!job.groupId);
  const [partOfJobId, setPartOfJobId] = useState("");
  const [pickerJobs, setPickerJobs] = useState<PickerJob[] | null>(null);
  const [pickerGroups, setPickerGroups] = useState<PickerGroup[] | null>(null);
  const [pickerError, setPickerError] = useState("");

  const loadPicker = async () => {
    try {
      const res = await fetch(`/api/customers/${job.customerId}`);
      if (!res.ok) throw new Error("load failed");
      const data = await res.json();
      setPickerJobs(data.customer?.jobs || []);
      setPickerGroups(data.customer?.jobGroups || []);
    } catch {
      setPickerError("Could not load this customer's jobs.");
    }
  };

  // Load the customer's jobs once: needed for the group's billing status
  // (shown read-only while grouped) and for the "part of" picker. Uses the
  // same inline-chain pattern as the photo load above.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/customers/${job.customerId}`)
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
  }, [job.customerId]);

  const currentGroup =
    pickerGroups && job.groupId
      ? pickerGroups.find((g) => g.id === job.groupId)
      : undefined;
  const currentGroupMembers = pickerJobs
    ? pickerJobs.filter((j) => j.groupId === job.groupId).length
    : 0;

  function handlePartOfGroupChange(checked: boolean) {
    setPartOfGroup(checked);
    if (checked) {
      if (!pickerJobs && !pickerError) void loadPicker();
    } else {
      setPartOfJobId("");
      if (job.groupId && currentGroup) {
        // Leaving the group on save: the group's billing carries over, so
        // pre-fill the radios with it.
        setBillStatus(currentGroup.billPaid ? "paid" : currentGroup.billSent ? "sent" : "");
      }
    }
  }

  const invalidTimeRange =
    scheduledStartTime !== "" &&
    scheduledEndTime !== "" &&
    hoursBetween(scheduledStartTime, scheduledEndTime) === null;

  // When the start or end time is filled in (or changed), Total Hours is
  // recalculated and repopulated from them. A blank end time never clears the
  // hours — they can be filled in after the work is done.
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
    if (partOfGroup && !partOfJobId && !job.groupId) {
      setError("Select the job this job is part of.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/jobs/${job.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
          // Grouping: join the picked job's group (created if needed), keep
          // the current group, or leave it. The server ignores this job's
          // own bill flags while it is grouped.
          ...(partOfGroup
            ? partOfJobId
              ? { partOfJobId: Number(partOfJobId) }
              : {}
            : job.groupId
              ? { removeFromGroup: true }
              : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update job.");
      } else {
        onSuccess();
        onClose();
      }
    } catch {
      setError("Network error.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-content slide-in">
        <div className="flex items-start justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold" style={{ color: "var(--accent-orange)" }}>
              Edit Job
            </h2>
            <p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>
              For: <span style={{ color: "var(--text-primary)" }}>{customerName}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "none", border: "none", color: "var(--text-muted)",
              fontSize: "22px", cursor: "pointer", lineHeight: 1, padding: "4px",
            }}
          >
            ×
          </button>
        </div>

        {error && <div className="alert-error mb-4">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="dr-label">Employee Name *</label>
            <input className="dr-input" type="text" value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)} required />
          </div>
          <div>
            <label className="dr-label">Total Hours Worked *</label>
            <input className="dr-input" type="number" step="0.25" min="0" value={totalHours}
              onChange={(e) => setTotalHours(e.target.value)} required />
            {hoursBetween(scheduledStartTime, scheduledEndTime) !== null && (
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                  Calculated automatically from the start and end times — changing a time updates it.
                </p>
              )}
          </div>
          <div>
            <label className="dr-label">Work Completed *</label>
            <textarea className="dr-input" rows={3} value={workCompleted}
              onChange={(e) => setWorkCompleted(e.target.value)} required style={{ resize: "vertical" }} />
          </div>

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
                  <label key={opt.value} className="flex items-center gap-3 cursor-pointer"
                    style={{
                      padding: "12px", borderRadius: "8px",
                      border: `1px solid ${opt.checked ? (opt.value === "additional" ? "rgba(59,130,246,0.5)" : "rgba(249,115,22,0.5)") : "var(--border-color)"}`,
                      background: opt.checked ? (opt.value === "additional" ? "rgba(59,130,246,0.08)" : "rgba(249,115,22,0.08)") : "transparent",
                      transition: "all 0.15s",
                    }}>
                    <input type="checkbox" checked={opt.checked}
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
                      style={{ accentColor: selectedColor, width: "16px", height: "16px" }} />
                    <span className="font-medium text-sm"
                      style={{ color: opt.checked ? selectedColor : "var(--text-primary)" }}>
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

          {/* Billing — hidden while grouped: the group is billed once */}
          {jobCompleted && !partOfGroup && (
            <div className="fade-in" style={{ padding: "16px", borderRadius: "8px", background: "rgba(34,197,94,0.05)", border: "1px solid rgba(34,197,94,0.2)" }}>
              <label className="dr-label mb-3" style={{ color: "var(--success)" }}>Billing Status</label>
              <div className="space-y-2">
                {[{ value: "sent", label: "Bill Sent" }, { value: "paid", label: "Bill Paid" }].map((opt) => (
                  <label key={opt.value} className="flex items-center gap-3 cursor-pointer">
                    <input type="radio" name="billStatus" value={opt.value} checked={billStatus === opt.value}
                      onChange={() => setBillStatus(opt.value as typeof billStatus)}
                      style={{ accentColor: "var(--success)", width: "16px", height: "16px" }} />
                    <span className="text-sm" style={{ color: "var(--text-primary)" }}>{opt.label}</span>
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
              style={{ opacity: !pickerJobs && !pickerError && !job.groupId ? 0.6 : 1 }}
            >
              <input
                type="checkbox"
                checked={partOfGroup}
                disabled={!job.groupId && (!pickerJobs || !!pickerError)}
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
            {!pickerError && !job.groupId && pickerJobs && pickerJobs.length === 0 && (
              <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
                No other jobs for this customer yet — grouping becomes available once
                there is another job to group with.
              </p>
            )}
            {partOfGroup && (
              <div className="mt-3 fade-in">
                {job.groupId && (
                  <div
                    className="rounded-lg p-3 mb-3"
                    style={{ background: "rgba(139,92,246,0.08)", border: "1px solid rgba(139,92,246,0.3)" }}
                  >
                    <p className="text-sm" style={{ color: "var(--text-primary)" }}>
                      📦 Billed once with {pickerJobs ? `${currentGroupMembers} jobs` : "its group…"}
                      {currentGroup && (
                        <>
                          {" — "}
                          {currentGroup.billPaid ? "💰 Bill paid" : currentGroup.billSent ? "📄 Bill sent" : "Not billed yet"}
                        </>
                      )}
                    </p>
                    <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                      Billing status for the whole group is managed from the customer&apos;s
                      job list (or by changing the selection below).
                    </p>
                  </div>
                )}
                <label className="dr-label" htmlFor="edit-job-part-of">
                  This job is part of:
                </label>
                <select
                  id="edit-job-part-of"
                  className="dr-input"
                  value={partOfJobId}
                  onChange={(e) => setPartOfJobId(e.target.value)}
                >
                  <option value="">
                    {job.groupId ? "Current group (unchanged)" : "Select a job…"}
                  </option>
                  {(pickerJobs || [])
                    .filter((j) => j.id !== job.id)
                    .map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.scheduledDate || "No date"} - {j.workCompleted}
                        {j.groupId
                          ? j.groupId === job.groupId
                            ? " · current group"
                            : ` · group of ${(pickerJobs || []).filter((p) => p.groupId === j.groupId).length} jobs`
                          : ""}
                      </option>
                    ))}
                </select>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                  Grouped jobs become one billing unit: the group is billed once, more jobs can be
                  added later, and the completed/partial status is shared by all members. Untick to
                  leave the group when saving.
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="dr-label" htmlFor="edit-job-scheduled-date">
              Scheduled Date{" "}
              <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                (optional — shows on the calendar; clear to unschedule)
              </span>
            </label>
            <input
              id="edit-job-scheduled-date"
              className="dr-input"
              type="date"
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
              <div>
                <label className="dr-label" htmlFor="edit-job-start-time">
                  Start Time{" "}
                  <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                    (optional)
                  </span>
                </label>
                <TimeSelect
                  id="edit-job-start-time"
                  label="Start time"
                  value={scheduledStartTime}
                  onChange={handleStartChange}
                />
              </div>
              <div>
                <label className="dr-label" htmlFor="edit-job-end-time">
                  End Time{" "}
                  <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                    (optional)
                  </span>
                </label>
                <TimeSelect
                  id="edit-job-end-time"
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
            {!invalidTimeRange && scheduledEndTime === "" && (
              <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>
                End time can be left blank and filled in once the work is finished.
              </p>
            )}
          </div>

          <div>
            <label className="dr-label">Additional Details</label>
            <textarea className="dr-input" rows={4} value={additionalDetails}
              onChange={(e) => setAdditionalDetails(e.target.value)}
              style={{ resize: "vertical" }} />
          </div>

          <JobPhotoButtons
            photoCount={photos.length}
            onAdd={() => { setPhotoError(""); setPhotoChooserOpen(true); }}
            onView={() => { setPhotoError(""); setViewerOpen(true); void loadPhotos(); }}
          />
          <input ref={libraryInput} type="file" accept="image/*" hidden onChange={e => setPendingPhoto(e.target.files?.[0] || null)} />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={e => setPendingPhoto(e.target.files?.[0] || null)} />
          {photoChooserOpen && <div className="flex gap-2"><button type="button" className="dr-btn-secondary" onClick={() => {setPhotoChooserOpen(false);cameraInput.current?.click()}}>Take a new photo</button><button type="button" className="dr-btn-secondary" onClick={() => {setPhotoChooserOpen(false);libraryInput.current?.click()}}>Choose from device</button><button type="button" className="dr-btn-secondary" onClick={() => setPhotoChooserOpen(false)}>Cancel</button></div>}
          {pendingPhoto && <div style={{padding:16,border:"1px solid var(--border-color)",borderRadius:8}}>
            <p className="text-sm mb-2">Add {pendingPhoto.name}</p>
            <div className="flex gap-2 mb-3"><button type="button" className="dr-btn-secondary" onClick={() => cameraInput.current?.click()}>Take a new photo</button><button type="button" className="dr-btn-secondary" onClick={() => libraryInput.current?.click()}>Choose from device</button></div>
            <input className="dr-input mb-2" maxLength={120} placeholder="Optional title" value={photoTitle} onChange={e=>setPhotoTitle(e.target.value)} />
            <textarea className="dr-input" rows={2} maxLength={500} placeholder="Optional description" value={photoDescription} onChange={e=>setPhotoDescription(e.target.value)} />
            <p className="text-xs mt-2" style={{color:"var(--text-muted)"}}>Large photos are automatically resized and compressed before upload.</p>
            {photoError && <p className="text-sm mt-2" style={{color:"var(--danger, #ef4444)"}}>{photoError}</p>}
            <div className="flex gap-2 mt-3"><button type="button" className="dr-btn-primary" disabled={photoSaving} onClick={()=>void savePhoto()}>{photoSaving?"Optimising & saving…":"Save Photo"}</button><button type="button" className="dr-btn-secondary" onClick={()=>{setPendingPhoto(null);setPhotoError("")}}>Cancel</button></div>
          </div>}
          {photoError && !pendingPhoto && <p className="text-sm" style={{color:"var(--danger, #ef4444)"}}>{photoError}</p>}
          {viewerOpen && <JobPhotoGallery jobId={job.id} photos={photos} onPhotosChange={setPhotos} onClose={()=>setViewerOpen(false)} />}

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="dr-btn-secondary flex-1" style={{ justifyContent: "center" }}>
              Cancel
            </button>
            <button type="submit" className="dr-btn-primary flex-1" disabled={loading || (!jobCompleted && !jobPartiallyCompleted && !additionalWorkRecommended)} style={{ justifyContent: "center" }}>
              {loading ? "Saving..." : "Update Job"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
