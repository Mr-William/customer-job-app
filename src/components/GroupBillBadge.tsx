import { billStatusOf, type BillingGroup } from "@/lib/jobGroups";

/** Billing status badge for a whole job group — one bill for all its jobs. */
export default function GroupBillBadge({ group }: { group: BillingGroup }) {
  const status = billStatusOf(group);
  if (status === "paid") return <span className="badge-success">💰 Paid</span>;
  if (status === "sent") return <span className="badge-warning">📄 Sent</span>;
  return <span className="badge-danger">⚠ No Bill</span>;
}
