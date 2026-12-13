"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { dbError, guarded } from "./helpers";
import type { AdminResult } from "./types";

const PAGE = "/admin/notifications";

/** Owner adds a sales milestone (in naira), e.g. 5,000,000. */
export async function addMilestone(_prev: AdminResult, formData: FormData): Promise<AdminResult> {
  return guarded("staff:manage", async ({ db }) => {
    const naira = z.coerce.number().positive("Enter an amount.").max(1_000_000_000).parse(String(formData.get("amount") ?? "").replace(/[₦,\s]/g, ""));
    const { error } = await db.rpc("add_sales_milestone", { p_naira: naira });
    if (error) return dbError(error);
    revalidatePath(PAGE);
    return { ok: true, message: "Milestone added." };
  });
}

/** Owner removes a milestone, or resets it so it can alert again. */
export async function changeMilestone(_prev: AdminResult, formData: FormData): Promise<AdminResult> {
  return guarded("staff:manage", async ({ db }) => {
    const input = z.object({ amount: z.coerce.number().int().positive(), op: z.enum(["remove", "reset"]) }).parse(Object.fromEntries(formData));
    const { error } = await db.rpc(input.op === "remove" ? "remove_sales_milestone" : "reset_sales_milestone", { p_amount: input.amount });
    if (error) return dbError(error);
    revalidatePath(PAGE);
    return { ok: true, message: input.op === "remove" ? "Removed." : "Reset." };
  });
}
