import Link from "next/link";
import Image from "next/image";
import { ActionForm } from "@/components/admin/ActionForm";
import { Card, inputCls } from "@/components/admin/ui";
import { addMilestone, changeMilestone } from "@/app/admin/actions/milestones";
import { characterFor } from "@/lib/characters";
import type { BusinessAlert, Milestone } from "@/lib/business-alerts";

const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** 🚀 Sales milestones: alerts once when verified sales cross each amount. */
export function SalesMilestones({ total, milestones }: { total: number; milestones: Milestone[] }) {
  return (
    <Card title="🚀 Sales milestones" description={`Jin tells you (push) when verified sales cross each amount. Only confirmed payments count: Paystack, and bank transfers you confirmed. Verified sales so far: ${naira(total)}.`}>
      <ul className="divide-y divide-black/5" data-testid="milestones">
        {milestones.map((m) => (
          <li key={m.amount} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <span className="min-w-28 font-semibold">{naira(m.amount)}</span>
            <span className={m.reachedAt ? "text-success" : "text-black/50"}>{m.reachedAt ? `✅ Reached ${when(m.reachedAt)}` : `${Math.min(99, Math.floor((total / m.amount) * 100))}% there`}</span>
            <span className="ml-auto flex gap-2">
              {m.reachedAt && (
                <ActionForm action={changeMilestone} submitLabel="Reset" variant="ghost" inline confirm="Reset this milestone so it can alert again?">
                  <input type="hidden" name="amount" value={m.amount} />
                  <input type="hidden" name="op" value="reset" />
                </ActionForm>
              )}
              <ActionForm action={changeMilestone} submitLabel="Remove" variant="ghost" inline confirm="Remove this milestone?">
                <input type="hidden" name="amount" value={m.amount} />
                <input type="hidden" name="op" value="remove" />
              </ActionForm>
            </span>
          </li>
        ))}
      </ul>
      <ActionForm action={addMilestone} submitLabel="Add milestone" resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="mb-1 block font-semibold">New milestone (₦)</span>
          <input name="amount" inputMode="numeric" placeholder="e.g. 5,000,000" required className={inputCls} />
        </label>
      </ActionForm>
    </Card>
  );
}

/** Every business alert, kept on the server, so nothing missed while a phone was off is lost. */
export function BusinessAlertHistory({ alerts }: { alerts: BusinessAlert[] }) {
  return (
    <Card title="Business alert history" description="Every order, payment, bank transfer, payment request, stock and milestone alert, including ones you missed while a device was off.">
      {alerts.length === 0 ? (
        <p className="text-sm text-black/50">No alerts yet.</p>
      ) : (
        <ul className="divide-y divide-black/5" data-testid="alert-history">
          {alerts.map((a) => {
            const c = characterFor(a.category, a.kind);
            const body = (
              <>
                <Image src={c.face} alt={c.name} width={32} height={32} className="size-8 shrink-0 rounded-full" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{a.title}</span>
                  <span className="block text-black/60">{a.message}</span>
                  <span className="block text-xs text-black/40">{c.name} · {when(a.createdAt)} · {a.pushedAt ? "sent to your devices" : "not pushed"}</span>
                </span>
              </>
            );
            return (
              <li key={a.id} className="py-2 text-sm">
                {a.link ? <Link href={a.link} className="flex gap-3 hover:opacity-80">{body}</Link> : <div className="flex gap-3">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
