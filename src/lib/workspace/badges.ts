// Warning badges in the call popup (requirements 7B). Pure.
// "Pending sale" is not here on purpose: pending sales arrive with T10 and the badge stays hidden until then.

export type Badge = { key: "RETURNED_ORDER" | "COMPLAINT" | "OWNED_BY_OTHER"; label: string };

export const COMPLAINT_WINDOW_DAYS = 90;

export function buildBadges(input: {
  now: Date;
  lastOrderReturned: boolean; // the customer's latest order came back (RETURNED)
  complaintCallDates: readonly Date[]; // calls with the outcome Complaint
  assignedAgentId: string | null;
  assignedAgentName: string | null;
  meId: string;
}): Badge[] {
  const out: Badge[] = [];
  if (input.lastOrderReturned) out.push({ key: "RETURNED_ORDER", label: "Returned order" });
  const cutoff = input.now.getTime() - COMPLAINT_WINDOW_DAYS * 86_400_000;
  if (input.complaintCallDates.some((d) => d.getTime() >= cutoff)) out.push({ key: "COMPLAINT", label: "Complaint in the last 90 days" });
  if (input.assignedAgentId && input.assignedAgentId !== input.meId) out.push({ key: "OWNED_BY_OTHER", label: `Owned by ${input.assignedAgentName ?? "another agent"}` });
  return out;
}
