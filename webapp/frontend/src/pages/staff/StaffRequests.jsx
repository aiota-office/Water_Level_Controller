// Technician: owners' help requests, and his own requests to supporters.
import { useState } from "react";
import { IssuesPanel, PageHead, RangeTabs, useLoad } from "../../components/common.jsx";

export default function StaffRequests() {
  const [tab, setTab] = useState("owners");
  const [issues, reload] = useLoad("/api/issues", 20000);
  const [owners] = useLoad("/api/users?role=owner");
  const list = issues?.filter((i) => (tab === "owners"
    ? i.raised_by_role !== "technician" && i.status !== "escalated" && !i.escalated_at
    : i.raised_by_role === "technician" || i.escalated_at || i.status === "escalated"));
  return (
    <div className="stack">
      <PageHead title="Requests" sub="Answer your users' issues. Escalate what you can't solve; supporters fix it and you'll see it resolved here." />
      <RangeTabs value={tab} onChange={setTab} options={[["owners", "From my users"], ["supporter", "Sent to supporters"]]} />
      <section className="card">
        <IssuesPanel role="technician" issues={list} reload={reload} users={owners || []} setupLink={(i) => `/technician/users/${i.owner_id}`} />
      </section>
      <p className="muted small">To raise a new request to a supporter, open the user and use “Raise request to supporter”.</p>
    </div>
  );
}
