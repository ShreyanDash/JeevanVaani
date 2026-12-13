"use client";
import { Printer } from "lucide-react";
import { Shell } from "@/components/Shell";
import { TicketBody } from "@/components/TicketBody";
import { Empty, ErrorLine, ICON } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { useApi, useQuery, useSession } from "@/lib/hooks";
import type { Report } from "@/lib/types";

export default function ReportPage() {
  const session = useSession();
  const q = useQuery();
  const id = q?.get("id");
  const { data, error } = useApi<Report>(session.user && id ? `/incidents/${encodeURIComponent(id)}/report` : null);
  return (
    <Shell session={session} permission="incident.list" title="Report">
      <div className="print-page mx-auto max-w-[640px]">
        <ErrorLine>{error}</ErrorLine>
        {q && !id && <Empty>No call was chosen.</Empty>}
        {data && (
          <>
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h1 className="text-title">Report {data.id}</h1>
                <p className="text-meta text-muted">
                  Made {dateTime(data.generated_at)} by {data.generated_by}. Made-up demo data.
                </p>
              </div>
              <button type="button" className="btn btn-soft no-print" onClick={() => window.print()}>
                <Printer {...ICON} /> Print
              </button>
            </div>
            <TicketBody d={data} />
            <p className="mt-5 text-meta text-muted">
              Phone numbers, names and ID numbers are removed before anything is saved. No audio is kept.
            </p>
            <p className="mt-2 text-meta text-muted">{data.safety_line}</p>
          </>
        )}
      </div>
    </Shell>
  );
}
