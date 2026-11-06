"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/dal";
import { isSwitchOn, setSetting } from "@/lib/settings/store";
import { carryHash, previewCarry, releaseCarried } from "@/lib/team/carry-db";

export type CarryState = { error?: string; success?: string } | undefined;

// Turns the carry-forward switch ON (Owner only), after the Owner has seen the preview. In ONE transaction: the switch, then
// the one-time return of every number that is over the limit or no longer allowed. Nothing is deleted: the assignments are
// cancelled with a reason and the customers go back to the pool (and keep their owner). Refused if the numbers changed since
// the preview was shown.
export async function turnOnCarryForwardAction(_state: CarryState, formData: FormData): Promise<CarryState> {
  const session = await requirePermission("switches.manage");
  if (await isSwitchOn("CARRY_FORWARD_MODE", prisma)) return { success: "Carry forward is already on." };

  const now = new Date();
  const preview = await previewCarry(prisma, now);
  if (formData.get("previewHash") !== carryHash(preview)) return { error: "The numbers changed since you looked at the preview. Reload the page and check again." };

  const summary = await prisma.$transaction(
    async (tx) => {
      const released = await releaseCarried(tx, now, { id: session.user.id }, "CARRY_FORWARD_FIRST_RELEASE");
      await setSetting("CARRY_FORWARD_MODE", true, { id: session.user.id }, tx);
      return released;
    },
    { timeout: 120_000, maxWait: 20_000 }
  );
  revalidatePath("/admin/assignments");
  revalidatePath("/agent");
  redirect(`/admin/assignments?notice=carry-on&n=${summary.returned}`);
}

// Turns it OFF again (Owner only). Numbers already returned stay returned; from now on nothing is limited or re-checked.
export async function turnOffCarryForwardAction(): Promise<CarryState> {
  const session = await requirePermission("switches.manage");
  await setSetting("CARRY_FORWARD_MODE", false, { id: session.user.id }, prisma);
  revalidatePath("/admin/assignments");
  revalidatePath("/agent");
  redirect("/admin/assignments?notice=carry-off");
}
