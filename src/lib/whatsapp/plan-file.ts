// Which customers go into the day's WhatsApp file. The candidates are customers the eligibility rules already allow to be
// messaged and who are due. Until the value model exists (T19), the most overdue come first, then the higher average order
// value; the daily limit cuts the list. Control-group customers who would have been picked are KEPT in the plan (so their
// order rate can be compared later) but marked, and are not in the file. Pure.

import { isControlGroup } from "@/lib/whatsapp/control-group";

export type Candidate = {
  customerId: string;
  phoneE164: string;
  fullName: string;
  dueOn: string | null; // the day they became due
  daysOverdue: number; // how long past due (0 = due today)
  averageOrderValue: number;
  lastProduct: string | null;
};

export type PlannedItem = { candidate: Candidate; position: number; isControl: boolean };

export type FilePlan = {
  items: PlannedItem[]; // everyone picked, in order
  messageCount: number; // in the file
  controlCount: number; // held back as the control group
  considered: number;
  cutByLimit: number; // eligible but beyond the daily limit
};

export function planWhatsappFile(candidates: readonly Candidate[], options: { controlPercent: number; max: number }): FilePlan {
  const ranked = [...candidates].sort(
    (a, b) => b.daysOverdue - a.daysOverdue || b.averageOrderValue - a.averageOrderValue || (a.customerId < b.customerId ? -1 : a.customerId > b.customerId ? 1 : 0)
  );
  const picked = ranked.slice(0, Math.max(0, options.max));
  const items = picked.map((candidate, position) => ({ candidate, position, isControl: isControlGroup(candidate.customerId, options.controlPercent) }));
  const controlCount = items.filter((i) => i.isControl).length;
  return { items, messageCount: items.length - controlCount, controlCount, considered: candidates.length, cutByLimit: Math.max(0, ranked.length - picked.length) };
}
