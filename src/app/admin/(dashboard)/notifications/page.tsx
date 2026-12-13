import Link from "next/link";
import { requireStaffPage } from "@/lib/auth";
import { PageHeader } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Notice";
import { HaruNotificationList } from "@/components/work/HaruNotifications";
import { PushControls } from "@/components/work/PushControls";
import { BusinessAlertHistory, SalesMilestones } from "@/components/admin/BusinessAlerts";
import { recentBusinessAlerts, salesMilestones } from "@/lib/business-alerts";
import { myNotifications, WorkError, type StaffNotification } from "@/lib/staff-work";

export const metadata = { title: "Staff Notifications" };

export default async function AdminNotificationsPage() {
  await requireStaffPage("staff:manage");
  let items: StaffNotification[] = [];
  let problem: string | null = null;
  try {
    items = await myNotifications("admin", 100);
  } catch (e) {
    problem = e instanceof WorkError ? e.message : "Couldn't load notifications.";
  }
  const [ms, history] = await Promise.all([salesMilestones(), recentBusinessAlerts(50)]);
  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Notifications"
        description="Haru and Jin tell you about orders, payments, bank transfers, staff work and sales milestones, on your phone and computer even when the site is closed."
        actions={<Link href="/admin/staff-tasks" className="text-sm font-semibold underline underline-offset-4">Rate staff work →</Link>}
      />
      <PushControls who="admin" />
      <SalesMilestones total={ms.total} milestones={ms.milestones} />
      <BusinessAlertHistory alerts={history} />
      {problem && <Notice tone="warning">{problem}</Notice>}
      <HaruNotificationList role="admin" initial={items} />
    </div>
  );
}
