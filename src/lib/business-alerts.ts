import "server-only";
import { createClient } from "@/lib/supabase/server";

export interface Milestone {
  amount: number; // kobo
  reachedAt: string | null;
}
export interface BusinessAlert {
  id: string;
  category: string;
  kind: string;
  title: string;
  message: string;
  link: string | null;
  createdAt: string;
  pushedAt: string | null;
}

/** Sales milestones and the verified sales total (owner only; RLS enforces it). */
export async function salesMilestones(): Promise<{ total: number; milestones: Milestone[] }> {
  const db = await createClient();
  const [{ data: total }, { data }] = await Promise.all([
    db.rpc("owner_sales_total"),
    db.from("sales_milestones").select("amount, reached_at").order("amount"),
  ]);
  return { total: Number(total ?? 0), milestones: (data ?? []).map((m) => ({ amount: Number(m.amount), reachedAt: m.reached_at })) };
}

/** Server-side history of every business alert (orders, payments, transfers, stock, milestones). */
export async function recentBusinessAlerts(limit = 50): Promise<BusinessAlert[]> {
  const db = await createClient();
  const { data } = await db.from("admin_alerts").select("id, category, kind, title, message, link, created_at, pushed_at").order("created_at", { ascending: false }).limit(limit);
  return (data ?? []).map((a) => ({ id: a.id, category: a.category, kind: a.kind, title: a.title, message: a.message, link: a.link, createdAt: a.created_at, pushedAt: a.pushed_at }));
}
