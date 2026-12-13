"use client";
import Link from "next/link";
import { Shell } from "@/components/Shell";
import { TicketBody } from "@/components/TicketBody";
import { Empty, ErrorLine } from "@/components/ui";
import { useApi, useQuery, useSession } from "@/lib/hooks";
import type { Detail } from "@/lib/types";

/** One call, to read only. */
export default function Incident() {
  const session = useSession();
  const q = useQuery();
  const id = q?.get("id");
  const { data, error } = useApi<Detail>(session.user && id ? `/incidents/${encodeURIComponent(id)}` : null, 10000);
  return (
    <Shell session={session} permission="incident.list" title="Call details">
      <div className="mx-auto max-w-[640px]">
        <ErrorLine>{error}</ErrorLine>
        {q && !id && <Empty>No call was chosen.</Empty>}
        {data && <TicketBody d={data} />}
        {data && (
          <Link href={`/report/?id=${data.id}`} className="btn btn-primary mt-4 w-full">
            Printable report
          </Link>
        )}
      </div>
    </Shell>
  );
}
