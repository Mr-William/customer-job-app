"use client";
import { useEffect, useRef, useState } from "react";
import EditJobModal from "@/components/EditJobModal";
import ViewJobModal from "@/components/ViewJobModal";
import AddJobModal from "@/components/AddJobModal";
import PhoneLink from "@/components/PhoneLink";
import AddressLink from "@/components/AddressLink";
import ScheduledLine from "@/components/ScheduledLine";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import CustomerNameSearch from "@/components/CustomerNameSearch";
import GroupBillingSelect from "@/components/GroupBillingSelect";
import GroupBillBadge from "@/components/GroupBillBadge";
import ConfirmationDialog from "@/components/ConfirmationDialog";
import { getDisplayName } from "@/lib/customerName";
import { customerBillStatus, partitionJobSegments, type BillingGroup } from "@/lib/jobGroups";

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
  createdAt: string;
  groupId?: number | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  scheduledEndTime?: string | null;
}

interface Customer {
  id: number;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  jobAddress: string;
  createdAt: string;
  jobs: Job[];
  jobGroups?: BillingGroup[];
}

type SortField = "name" | "phone" | "jobs" | "date";
type SortDir = "asc" | "desc";

function getJobStatus(jobs: Job[]) {
  if (jobs.some((j) => j.jobCompleted)) return "Completed";
  if (jobs.some((j) => j.jobPartiallyCompleted)) return "Partial";
  if (jobs.some((j) => j.additionalWorkRecommended)) return "Additional";
  return "Pending";
}

// Customer-level billing: grouped jobs count once through their group.
function getBillStatus(customer: Customer) {
  const status = customerBillStatus(customer.jobs, customer.jobGroups || []);
  return status === "paid" ? "Paid" : status === "sent" ? "Sent" : "None";
}

export default function SearchPage() {
  const [searchText, setSearchText] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [billFilter, setBillFilter] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);

  const [searchError, setSearchError] = useState("");
  const resultRequest = useRef<AbortController | null>(null);
  useEffect(() => () => resultRequest.current?.abort(), []);

  const [sortField, setSortField] = useState<SortField>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [editJob, setEditJob] = useState<{ job: Job; customerName: string } | null>(null);
  const [viewJob, setViewJob] = useState<{ job: Job; customerName: string } | null>(null);
  const [addJobCustomer, setAddJobCustomer] = useState<Customer | null>(null);
  const [deleteJobTarget, setDeleteJobTarget] = useState<{ id: number; customerName: string; employeeName: string } | null>(null);

  // Edit customer inline
  const [editCustomerId, setEditCustomerId] = useState<number | null>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (editCustomerId !== null) editorHeading.current?.focus();
  }, [editCustomerId]);
  const [editForm, setEditForm] = useState({
    name: "", firstName: "", lastName: "", phone: "", email: "", jobAddress: "",
  });
  const [editLoading, setEditLoading] = useState(false);

  function resetResults() {
    resultRequest.current?.abort();
    setLoading(false);
    setSearchError("");
    setSearched(false);
    setResults([]);
    setEditCustomerId(null);
    setExpandedId(null);
  }

  function changeName(value: string) {
    resetResults();
    setSelectedId(null);
    setSearchText(value);
  }

  async function doSearch(id = selectedId, prefill = false) {
    resultRequest.current?.abort();
    const controller = new AbortController();
    resultRequest.current = controller;
    const params = new URLSearchParams();
    if (id !== null) {
      params.set("id", String(id)); // A picked customer, not every customer with this name.
    } else {
      const name = searchText.trim();
      setSearchText(name);
      if (name) params.set("search", name);
    }
    if (statusFilter) params.set("status", statusFilter);
    if (billFilter) params.set("bill", billFilter);
    setLoading(true);
    setSearched(false);
    setSearchError("");
    setEditCustomerId(null);
    try {
      const res = await fetch(`/api/customers?${params}`, { signal: controller.signal });
      if (!res.ok) throw new Error("Customer lookup failed");
      const { customers }: { customers: Customer[] } = await res.json();
      if (controller.signal.aborted) return;
      setResults(customers);
      setSearched(true);
      if (id !== null && customers[0]) {
        setSearchText(getDisplayName(customers[0]));
        if (prefill) startEditCustomer(customers[0]);
      }
    } catch {
      if (!controller.signal.aborted) setSearchError("Could not load customers. Please try again.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function handleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  }

  const sorted = [...results].sort((a, b) => {
    let cmp = 0;
    if (sortField === "name") cmp = getDisplayName(a).localeCompare(getDisplayName(b));
    else if (sortField === "phone") cmp = (a.phone || "").localeCompare(b.phone || "");
    else if (sortField === "jobs") cmp = a.jobs.length - b.jobs.length;
    else if (sortField === "date") cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return sortDir === "asc" ? cmp : -cmp;
  });

  function sortButton(field: SortField, label: string) {
    const active = sortField === field;
    return (
      <button
        onClick={() => handleSort(field)}
        className="flex items-center gap-1"
        style={{
          background: "none", border: "none", cursor: "pointer",
          color: active ? "var(--accent-orange)" : "var(--text-secondary)",
          fontWeight: active ? 600 : 500,
          fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.05em",
          padding: "0",
        }}
      >
        {label} {active ? (sortDir === "asc" ? "↑" : "↓") : "↕"}
      </button>
    );
  }

  function startEditCustomer(c: Customer) {
    setEditCustomerId(c.id);
    setEditForm({
      name: c.name || "",
      firstName: c.firstName || "",
      lastName: c.lastName || "",
      phone: c.phone || "",
      email: c.email || "",
      jobAddress: c.jobAddress || "",
    });
  }

  async function saveEditCustomer(id: number) {
    const request = resultRequest.current;
    setEditLoading(true);
    setSearchError("");
    try {
      const res = await fetch(`/api/customers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm),
      });
      if (request?.signal.aborted) return;
      if (!res.ok) {
        const data = await res.json();
        if (!request?.signal.aborted) setSearchError(data.error || "Could not save this customer.");
        return;
      }
      void doSearch();
    } catch {
      if (!request?.signal.aborted) setSearchError("Could not save this customer. Please try again.");
    } finally {
      setEditLoading(false);
    }
  }

  async function handleDeleteJob() {
    if (!deleteJobTarget) return;
    const res = await fetch(`/api/jobs/${deleteJobTarget.id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Could not delete this job. Please try again.");
    setDeleteJobTarget(null);
    await doSearch();
  }

  return (
    <div className="max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold" style={{ color: "var(--text-primary)" }}>
          Search Customers
        </h1>
        <p style={{ color: "var(--text-muted)" }}>
          Search by name or filter by job and billing status. Select a suggested customer to fill in their saved details.
        </p>
      </div>

      {/* Search Panel */}
      <form className="dr-card mb-6" onSubmit={(e) => { e.preventDefault(); void doSearch(); }}>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
          <CustomerNameSearch
            value={searchText} status={statusFilter} bill={billFilter}
            onChange={changeName}
            onSelect={(customer) => {
              setSelectedId(customer.id);
              setSearchText(customer.name);
              void doSearch(customer.id, true);
            }}
          />
          <div>
            <label className="dr-label" htmlFor="search-status">Job Status</label>
            <select
              id="search-status" className="dr-input"
              value={statusFilter}
              onChange={(e) => { resetResults(); setStatusFilter(e.target.value); }}
              style={{ cursor: "pointer" }}
            >
              <option value="">All Statuses</option>
              <option value="completed">Job Completed</option>
              <option value="partial">Job Partially Completed</option>
              <option value="additional">Additional Work Recommended</option>
            </select>
          </div>
          <div>
            <label className="dr-label" htmlFor="search-bill">Billing Status</label>
            <select
              id="search-bill" className="dr-input"
              value={billFilter}
              onChange={(e) => { resetResults(); setBillFilter(e.target.value); }}
              style={{ cursor: "pointer" }}
            >
              <option value="">All Billing</option>
              <option value="sent">Bill Sent</option>
              <option value="paid">Bill Paid</option>
              <option value="outstanding">Outstanding (Sent, Not Paid)</option>
            </select>
          </div>
        </div>
        <div className="flex gap-3">
          <button type="submit" className="dr-btn-primary" disabled={loading}>
            {loading ? "Searching..." : "🔍 Search"}
          </button>
          <button type="button"
            onClick={() => {
              changeName(""); setStatusFilter(""); setBillFilter("");
            }}
            className="dr-btn-secondary"
          >
            Clear
          </button>
        </div>
      </form>
      {searchError && <p role="alert" className="alert-error mb-4">{searchError}</p>}

      {/* Results */}
      {searched && (
        <div className="fade-in">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold" style={{ color: "var(--text-secondary)" }}>
              Results <span style={{ color: "var(--accent-orange)" }}>({sorted.length})</span>
            </h2>
            <div className="flex items-center gap-3 text-xs" style={{ color: "var(--text-muted)" }}>
              Sort by:
              {sortButton("name", "Name")}
              {sortButton("phone", "Phone")}
              {sortButton("jobs", "Jobs")}
              {sortButton("date", "Date")}
            </div>
          </div>

          {sorted.length === 0 ? (
            <div className="dr-card text-center py-10">
              <div className="text-4xl mb-3">🔍</div>
              <p style={{ color: "var(--text-muted)" }}>No customers match your search.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {sorted.map((customer) => (
                <div key={customer.id} className="dr-card">
                  {editCustomerId === customer.id ? (
                    /* Inline edit form */
                    <div>
                      <h3 ref={editorHeading} tabIndex={-1} className="font-semibold mb-4" style={{ color: "var(--accent-orange)" }}>
                        Editing: {getDisplayName(customer)}
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                        <div className="sm:col-span-2">
                          <label className="dr-label" htmlFor="search-edit-name">Business / Full Name</label>
                          <input id="search-edit-name" className="dr-input" value={editForm.name} placeholder="e.g. Acme Corp"
                            onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} />
                        </div>
                        <div>
                          <label className="dr-label" htmlFor="search-edit-first">First Name</label>
                          <input id="search-edit-first" className="dr-input" value={editForm.firstName} placeholder="John"
                            onChange={(e) => setEditForm((f) => ({ ...f, firstName: e.target.value }))} />
                        </div>
                        <div>
                          <label className="dr-label" htmlFor="search-edit-last">Last Name</label>
                          <input id="search-edit-last" className="dr-input" value={editForm.lastName} placeholder="Smith"
                            onChange={(e) => setEditForm((f) => ({ ...f, lastName: e.target.value }))} />
                        </div>
                        <div>
                          <label className="dr-label" htmlFor="search-edit-phone">Phone</label>
                          <input id="search-edit-phone" className="dr-input" type="tel" value={editForm.phone}
                            onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} />
                          {editForm.phone.trim() && (
                            <div className="text-xs mt-1"><PhoneLink phone={editForm.phone} fallback={null} label="Call number" /></div>
                          )}
                        </div>
                        <div>
                          <label className="dr-label" htmlFor="search-edit-email">Email</label>
                          <input id="search-edit-email" className="dr-input" value={editForm.email}
                            onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="dr-label" htmlFor="search-edit-customer-address">Job Address</label>
                          <AddressAutocomplete
                            id="search-edit-customer-address"
                            value={editForm.jobAddress}
                            onChange={(jobAddress) => setEditForm((f) => ({ ...f, jobAddress }))}
                          />
                        </div>
                      </div>
                      <div className="flex gap-3">
                        <button onClick={() => setEditCustomerId(null)} className="dr-btn-secondary">Cancel</button>
                        <button onClick={() => saveEditCustomer(customer.id)} className="dr-btn-primary" disabled={editLoading}>
                          {editLoading ? "Saving..." : "Save Changes"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Normal customer row */
                    <>
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-3 flex-wrap mb-2">
                            <h3 className="font-bold text-lg" style={{ color: "var(--text-primary)" }}>
                              {getDisplayName(customer)}
                            </h3>
                            <span className="text-xs px-2 py-0.5 rounded"
                              style={{ background: "rgba(249,115,22,0.1)", color: "var(--accent-orange)", border: "1px solid rgba(249,115,22,0.2)" }}>
                              {customer.jobs.length} job{customer.jobs.length !== 1 ? "s" : ""}
                            </span>
                            <StatusPill status={getJobStatus(customer.jobs)} />
                            {customer.jobs.some((job) => job.additionalWorkRecommended) &&
                              getJobStatus(customer.jobs) !== "Additional" && (
                                <span className="badge-blue">+ Additional work recommended</span>
                              )}
                            <BillPill bill={getBillStatus(customer)} />
                          </div>
                          <div className="text-sm space-y-1" style={{ color: "var(--text-secondary)" }}>
                            <div>📞 <PhoneLink phone={customer.phone} />{customer.email && <span className="ml-4">✉️ {customer.email}</span>}</div>
                            <div>📍 {customer.jobAddress ? <AddressLink address={customer.jobAddress} /> : <span style={{ color: "var(--text-muted)" }}>No address</span>}</div>
                          </div>
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          <button className="dr-btn-secondary" style={{ padding: "6px 12px", fontSize: "13px" }}
                            onClick={() => setExpandedId(expandedId === customer.id ? null : customer.id)}>
                            {expandedId === customer.id ? "▲" : "▼"} Jobs
                          </button>
                          <button className="dr-btn-primary" style={{ padding: "6px 12px", fontSize: "13px" }}
                            onClick={() => setAddJobCustomer(customer)}>
                            ➕ Job
                          </button>
                          <button className="dr-btn-secondary" style={{ padding: "6px 12px", fontSize: "13px" }}
                            onClick={() => startEditCustomer(customer)}>
                            ✏️ Edit
                          </button>
                        </div>
                      </div>

                      {/* Jobs */}
                      {expandedId === customer.id && (
                        <div className="mt-4 pt-4 fade-in" style={{ borderTop: "1px solid var(--border-color)" }}>
                          {customer.jobs.length === 0 ? (
                            <p className="text-sm" style={{ color: "var(--text-muted)" }}>No jobs recorded.</p>
                          ) : (
                            <div className="space-y-3">
                              {partitionJobSegments(customer.jobs, customer.jobGroups || []).map((segment) =>
                                segment.kind === "job" ? (
                                  <JobRow
                                    key={segment.job.id}
                                    job={segment.job}
                                    showBilling
                                    onView={() => setViewJob({ job: segment.job, customerName: getDisplayName(customer) })}
                                    onEdit={() => setEditJob({ job: segment.job, customerName: getDisplayName(customer) })}
                                    onDelete={() => setDeleteJobTarget({ id: segment.job.id, customerName: getDisplayName(customer), employeeName: segment.job.employeeName })}
                                  />
                                ) : (
                                  // One billing unit: every job of the group
                                  // under a single card with one bill status.
                                  <div
                                    key={`group-${segment.group.id}`}
                                    className="rounded-lg p-4 fade-in"
                                    style={{
                                      background: "rgba(139,92,246,0.04)",
                                      border: "1px dashed rgba(139,92,246,0.5)",
                                    }}
                                  >
                                    <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-semibold text-sm" style={{ color: "#8b5cf6" }}>
                                          📦 Billed as one
                                        </span>
                                        <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                                          {segment.jobs.length} job{segment.jobs.length !== 1 ? "s" : ""} ·{" "}
                                          {segment.jobs.reduce((sum, j) => sum + (Number(j.totalHoursWorked) || 0), 0)}h total
                                        </span>
                                        <GroupBillBadge group={segment.group} />
                                      </div>
                                      <GroupBillingSelect group={segment.group} onSaved={doSearch} compact />
                                    </div>
                                    <div className="space-y-3">
                                      {segment.jobs.map((job) => (
                                        <JobRow
                                          key={job.id}
                                          job={job}
                                          showBilling={false}
                                          onView={() => setViewJob({ job, customerName: getDisplayName(customer) })}
                                          onEdit={() => setEditJob({ job, customerName: getDisplayName(customer) })}
                                          onDelete={() => setDeleteJobTarget({ id: job.id, customerName: getDisplayName(customer), employeeName: job.employeeName })}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {viewJob && <ViewJobModal job={viewJob.job} customerName={viewJob.customerName} onClose={() => setViewJob(null)} />}
      {editJob && (
        <EditJobModal job={editJob.job} customerName={editJob.customerName}
          onClose={() => setEditJob(null)} onSuccess={doSearch} />
      )}
      {addJobCustomer && (
        <AddJobModal customerId={addJobCustomer.id}
          customerName={getDisplayName(addJobCustomer)}
          onClose={() => setAddJobCustomer(null)} onSuccess={doSearch} />
      )}
      {deleteJobTarget && (
        <ConfirmationDialog
          title="Delete job?"
          description={
            <>
              Permanently delete {deleteJobTarget.employeeName}&apos;s job for <strong style={{ color: "var(--text-primary)" }}>{deleteJobTarget.customerName}</strong>? This cannot be undone.
            </>
          }
          onCancel={() => setDeleteJobTarget(null)}
          onConfirm={handleDeleteJob}
        />
      )}
    </div>
  );
}

function JobStatusBadge({ job }: { job: Job }) {
  const primaryStatus = job.jobCompleted
    ? <span className="badge-success">✓ Completed</span>
    : job.jobPartiallyCompleted
      ? <span className="badge-warning">⚡ Partial</span>
      : job.additionalWorkRecommended
        ? <span className="badge-blue">+ Additional work</span>
        : null;

  return (
    <>
      {primaryStatus}
      {(job.jobCompleted || job.jobPartiallyCompleted) && job.additionalWorkRecommended && (
        <span className="badge-blue">+ Additional work</span>
      )}
    </>
  );
}

function BillingBadge({ job }: { job: Job }) {
  if (!job.jobCompleted) return null;
  if (job.billPaid) return <span className="badge-success">💰 Paid</span>;
  if (job.billSent) return <span className="badge-warning">📄 Sent</span>;
  return <span className="badge-danger">⚠ No Bill</span>;
}

function JobRow({
  job,
  showBilling,
  onView,
  onEdit,
  onDelete,
}: {
  job: Job;
  /** Standalone jobs show their own billing badge; grouped jobs are billed
   *  once on the group card instead. */
  showBilling: boolean;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      key={job.id}
      className="rounded-lg p-4"
      role="button"
      tabIndex={0}
      onClick={onView}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onView();
        }
      }}
      style={{ background: "var(--bg-tertiary)", border: "1px solid var(--border-color)", cursor: "pointer" }}
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="font-medium text-sm" style={{ color: "var(--text-primary)" }}>
              👷 {job.employeeName}
            </span>
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>⏱ {job.totalHoursWorked}h</span>
            <JobStatusBadge job={job} />
            {showBilling ? (
              <BillingBadge job={job} />
            ) : (
              <span className="badge-blue">📦 Grouped</span>
            )}
          </div>
          <ScheduledLine
            date={job.scheduledDate}
            start={job.scheduledTime}
            end={job.scheduledEndTime}
          />
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            <strong>Work:</strong> {job.workCompleted}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            className="dr-btn-secondary"
            style={{ padding: "4px 10px", fontSize: "12px" }}
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
          >
            ✏️ Edit
          </button>
          <button
            className="dr-btn-danger"
            style={{ padding: "4px 10px", fontSize: "12px" }}
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            🗑️
          </button>
        </div>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    Completed: "badge-success",
    Partial: "badge-warning",
    Additional: "badge-blue",
    Pending: "badge-danger",
  };
  return <span className={map[status] || "badge-danger"}>{status}</span>;
}

function BillPill({ bill }: { bill: string }) {
  if (bill === "None") return null;
  const map: Record<string, string> = { Paid: "badge-success", Sent: "badge-warning" };
  return <span className={map[bill] || "badge-danger"}>💰 {bill}</span>;
}
