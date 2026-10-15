import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { LEAD_CATEGORY_LABELS } from "@/lib/assignment";
import type { Recommendation } from "@/lib/recommendations";

function formatMoney(value: unknown) {
  return `Rs. ${Number(value).toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;
}

function formatDate(value: Date | null) {
  if (!value) return "—";
  return value.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function formatDateTime(value: Date | null) {
  if (!value) return "—";
  return value.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type LeadCardCustomer = {
  id: string;
  name: string;
  phone: string;
  segment: string | null;
  priorityScore: number | null;
  currentStatus: { label: string };
  lastOrderDate: Date | null;
  totalOrders: number;
  lifetimeValue: unknown;
  averageOrderValue: unknown;
  lastCallOutcome: string | null;
  nextContactDate: Date | null;
};

export function LeadCard({
  customer,
  leadCategory,
  carriedForward,
  basePath,
  recommendation,
}: {
  customer: LeadCardCustomer;
  leadCategory: string;
  carriedForward?: boolean;
  basePath: string;
  recommendation?: Recommendation | null;
}) {
  return (
    <div className="relative rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-sm hover:border-slate-300 dark:hover:border-slate-600">
      {/* Stretched link: makes the whole card clickable while the copy
          buttons below stay independently clickable above it (z-10). */}
      <Link href={`${basePath}/${customer.id}`} className="absolute inset-0 z-0" aria-label={`Open ${customer.name}`} />

      <div className="pointer-events-none flex items-start justify-between">
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">{customer.name}</p>
          <div className="relative z-10 mt-1 flex items-center gap-1 pointer-events-auto text-sm text-slate-600 dark:text-slate-300">
            <span>{customer.phone}</span>
            <CopyButton value={customer.phone} label="phone number" />
          </div>
          <div className="relative z-10 mt-1 flex items-center gap-1 pointer-events-auto text-xs text-slate-600 dark:text-slate-300">
            <span>ID: {customer.id.slice(0, 10)}…</span>
            <CopyButton value={customer.id} label="customer ID" />
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          {carriedForward && (
            <span className="rounded-full bg-amber-100 dark:bg-amber-950 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              Carried forward
            </span>
          )}
          <span className="rounded-full bg-slate-100 dark:bg-slate-700 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            {LEAD_CATEGORY_LABELS[leadCategory] ?? leadCategory}
          </span>
        </div>
      </div>

      <div className="pointer-events-none mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-3">
        <span>Segment: {customer.segment ?? "—"}</span>
        <span>Priority: {customer.priorityScore ?? "—"}</span>
        <span>Status: {customer.currentStatus.label}</span>
        <span>Orders: {customer.totalOrders}</span>
        <span>LTV: {formatMoney(customer.lifetimeValue)}</span>
        <span>AOV: {formatMoney(customer.averageOrderValue)}</span>
        <span>Last order: {formatDate(customer.lastOrderDate)}</span>
        <span>Next contact: {formatDateTime(customer.nextContactDate)}</span>
        <span>Prev outcome: {customer.lastCallOutcome ?? "—"}</span>
      </div>

      {recommendation && (
        <p className="pointer-events-none mt-2 rounded-md bg-emerald-50 dark:bg-emerald-950 px-2 py-1 text-xs text-emerald-700 dark:text-emerald-300">
          Recommend: {recommendation.product}
        </p>
      )}
    </div>
  );
}
