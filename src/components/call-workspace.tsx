"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CallLogForm } from "@/components/call-log-form";
import type { ProductOption } from "@/components/product-combobox";
import { openWorkspaceCustomer, searchWorkspace, skipWorkspaceCustomer } from "@/lib/actions/workspace";
import { moveToEnd, nextUnhandled } from "@/lib/workspace/queue";
import type { PopupData, QueueEntry, SearchHit } from "@/lib/workspace/types";

type StatusOption = { key: string; label: string; noteRequired?: boolean; reasonRequired?: boolean; callbackRequired?: boolean; stopsCustomer?: boolean };

type View =
  | { kind: "closed" }
  | { kind: "loading"; customerId: string }
  | { kind: "ready"; source: "list" | "search"; data: PopupData }
  | { kind: "blocked"; customerId: string; name: string; message: string }
  | { kind: "error"; message: string }
  | { kind: "finished" };

const GROUP_LABEL: Record<QueueEntry["group"], string> = { CALLBACK: "Callback", CARRIED: "Carried forward", TODAY: "Today" };
const money = (n: number) => `Rs. ${n.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`;

export function CallWorkspace({ entries, statuses, products }: { entries: QueueEntry[]; statuses: StatusOption[]; products: ProductOption[] }) {
  const router = useRouter();
  // The list keeps the order it was loaded in. It only re-orders when the agent presses "Refresh list" (or reloads the page).
  const [rows, setRows] = useState<QueueEntry[]>(entries);
  const [done, setDone] = useState<Map<string, string>>(new Map()); // customerId -> what happened to it in this session
  const [view, setView] = useState<View>({ kind: "closed" });
  const wantFresh = useRef(false);

  useEffect(() => {
    if (!wantFresh.current) return;
    wantFresh.current = false;
    setRows(entries);
    setDone(new Map());
  }, [entries]);

  const handledIds = useCallback((extra?: Map<string, string>) => new Set([...done.keys(), ...(extra ? extra.keys() : [])]), [done]);

  const open = useCallback(async (customerId: string, source: "list" | "search") => {
    setView({ kind: "loading", customerId });
    const res = await openWorkspaceCustomer(customerId, source);
    if (res.ok) setView({ kind: "ready", source, data: res.data });
    else if (res.blocked) setView({ kind: "blocked", customerId, name: res.name, message: res.message });
    else setView({ kind: "error", message: res.error });
  }, []);

  const openNext = useCallback(
    (handled: Set<string>, currentRows: QueueEntry[], exclude?: string) => {
      const next = nextUnhandled(currentRows, handled, exclude);
      if (next) void open(next.customerId, "list");
      else setView({ kind: "finished" });
    },
    [open]
  );

  const saved = (customerId: string) => {
    const nextDone = new Map(done).set(customerId, "Done");
    setDone(nextDone);
    router.refresh(); // the numbers at the top update; the list below keeps its order
    openNext(new Set(nextDone.keys()), rows);
  };

  const skip = async (customerId: string) => {
    await skipWorkspaceCustomer(customerId);
    const moved = moveToEnd(rows, customerId).map((r) => (r.customerId === customerId ? { ...r, skipped: true } : r));
    setRows(moved);
    openNext(handledIds(), moved, customerId);
  };

  // A customer who is no longer callable: say so, then move on by itself.
  useEffect(() => {
    if (view.kind !== "blocked") return;
    const id = view.customerId;
    const t = setTimeout(() => {
      const nextDone = new Map(done).set(id, "Not callable");
      setDone(nextDone);
      openNext(new Set(nextDone.keys()), rows);
    }, 3000);
    return () => clearTimeout(t);
  }, [view, done, rows, openNext]);

  const close = () => {
    setView({ kind: "closed" });
    router.refresh();
  };

  useEffect(() => {
    if (view.kind === "closed") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.kind]);

  const refreshList = () => {
    wantFresh.current = true;
    router.refresh();
  };

  const remaining = rows.filter((r) => !done.has(r.customerId)).length;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => openNext(handledIds(), rows)}
          disabled={remaining === 0}
          className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-50"
        >
          Start calling
        </button>
        <button type="button" onClick={refreshList} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700">
          Refresh list
        </button>
        <span className="text-sm text-slate-600 dark:text-slate-300">{remaining} left on this list</span>
      </div>

      <SearchBox onOpen={(id) => void open(id, "search")} />

      <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-3 py-2 font-medium">#</th>
              <th className="px-3 py-2 font-medium">Customer</th>
              <th className="px-3 py-2 font-medium">Phone</th>
              <th className="px-3 py-2 font-medium">Group</th>
              <th className="px-3 py-2 font-medium">Why today</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const result = done.get(r.customerId);
              return (
                <tr
                  key={r.customerId}
                  data-testid="queue-row"
                  className={`border-b border-slate-100 dark:border-slate-800 last:border-0 ${result ? "opacity-50" : "hover:bg-slate-50 dark:hover:bg-slate-700/40"}`}
                >
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{i + 1}</td>
                  <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                    {result ? (
                      r.name
                    ) : (
                      <button type="button" onClick={() => void open(r.customerId, "list")} className="text-left hover:underline">
                        {r.name}
                      </button>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{r.phone}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">{GROUP_LABEL[r.group]}</td>
                  <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.reason}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                    {result ?? (r.skipped ? "Skipped for now" : r.statusLabel)}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-slate-600 dark:text-slate-300">
                  No numbers on your list right now.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {view.kind !== "closed" && (
        <Popup view={view} statuses={statuses} products={products} onClose={close} onSaved={saved} onSkip={skip} onNext={() => openNext(handledIds(), rows)} />
      )}
    </div>
  );
}

// ---- search ------------------------------------------------------------------------------------------------------------

function SearchBox({ onOpen }: { onOpen: (customerId: string) => void }) {
  const [text, setText] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    if (text.trim().length < 2) return;
    const t = setTimeout(async () => {
      const res = await searchWorkspace(text);
      if (mine !== seq.current) return; // a newer search is already running
      if (res.ok) {
        setHits(res.hits);
        setHint(res.hint);
      } else {
        setHits([]);
        setHint(res.error);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  return (
    <div className="mt-4">
      <label htmlFor="workspace-search" className="block text-xs font-medium text-slate-600 dark:text-slate-300">
        Search my numbers (name or phone). A whole phone number also finds any other customer.
      </label>
      <input
        id="workspace-search"
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim().length < 2) {
            setHits([]);
            setHint(null);
          }
        }}
        placeholder="Name, or phone in any format"
        autoComplete="off"
        className="mt-1 w-full max-w-md rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
      />
      {(hits.length > 0 || hint) && (
        <div className="mt-2 max-w-2xl rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
          {hits.map((h) => (
            <div key={h.customerId} data-testid="search-hit" className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700 px-3 py-2 text-sm last:border-0">
              <div>
                <p className="font-medium text-slate-900 dark:text-slate-100">{h.name}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {h.phone} · {h.note}
                </p>
              </div>
              <button type="button" onClick={() => onOpen(h.customerId)} className="rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700">
                Open
              </button>
            </div>
          ))}
          {hint && <p className="px-3 py-2 text-sm text-slate-600 dark:text-slate-300">{hint}</p>}
        </div>
      )}
    </div>
  );
}

// ---- the popup ---------------------------------------------------------------------------------------------------------

function Popup({
  view, statuses, products, onClose, onSaved, onSkip, onNext,
}: {
  view: View;
  statuses: StatusOption[];
  products: ProductOption[];
  onClose: () => void;
  onSaved: (customerId: string) => void;
  onSkip: (customerId: string) => void;
  onNext: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
  }, [view.kind]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Call">
      <div ref={panel} tabIndex={-1} className="relative w-full max-w-5xl rounded-xl bg-white dark:bg-slate-900 p-4 shadow-xl outline-none sm:p-6">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-lg leading-none text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700">
          ×
        </button>

        {view.kind === "loading" && <p className="py-10 text-center text-slate-600 dark:text-slate-300">Opening…</p>}
        {view.kind === "error" && <p className="py-10 text-center text-red-600 dark:text-red-400">{view.message}</p>}
        {view.kind === "finished" && (
          <div className="py-10 text-center">
            <p className="text-lg font-medium text-slate-900 dark:text-slate-100">That was the last number on your list.</p>
            <button type="button" onClick={onClose} className="mt-4 rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900">
              Back to the list
            </button>
          </div>
        )}
        {view.kind === "blocked" && (
          <div className="py-10 text-center" data-testid="blocked">
            <p className="text-lg font-medium text-slate-900 dark:text-slate-100">{view.name}</p>
            <p className="mt-2 text-amber-700 dark:text-amber-300">{view.message}</p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Moving to the next customer…</p>
            <button type="button" onClick={onNext} className="mt-4 rounded-md border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-200">
              Next customer now
            </button>
          </div>
        )}
        {view.kind === "ready" && <PopupBody key={view.data.customerId} view={view} statuses={statuses} products={products} onSaved={onSaved} onSkip={onSkip} />}
      </div>
    </div>
  );
}

function PopupBody({
  view, statuses, products, onSaved, onSkip,
}: {
  view: Extract<View, { kind: "ready" }>;
  statuses: StatusOption[];
  products: ProductOption[];
  onSaved: (customerId: string) => void;
  onSkip: (customerId: string) => void;
}) {
  const d = view.data;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d.phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // the clipboard may be unavailable (an insecure page); the number is still on screen
    }
  };

  return (
    <div>
      <div className="pr-14">
        <h2 className="text-2xl font-semibold text-slate-900 dark:text-slate-100" data-testid="popup-name">{d.name}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <span className="text-3xl font-bold tracking-wide text-slate-900 dark:text-slate-100" data-testid="popup-phone">{d.phone}</span>
          <button type="button" onClick={copy} className="rounded-md bg-slate-900 dark:bg-slate-200 px-4 py-2 text-sm font-medium text-white dark:text-slate-900">
            {copied ? "Copied" : "Copy number"}
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-700 dark:text-slate-200" data-testid="popup-reason">{d.reason}</p>
        {d.badges.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2" data-testid="popup-badges">
            {d.badges.map((b) => (
              <span key={b.key} className="rounded-full bg-amber-100 dark:bg-amber-950 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">
                {b.label}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <CallLogForm
            customerId={d.customerId}
            variant="buttons"
            statuses={statuses}
            products={products}
            lastOrderItems={d.lastOrderItems}
            onSaved={() => onSaved(d.customerId)}
          />
          <button
            type="button"
            onClick={() => onSkip(d.customerId)}
            className="mt-3 rounded-md border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Skip for now
          </button>
        </div>

        <div className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Orders ({d.orders.length})</h3>
            <div className="mt-2 max-h-64 space-y-2 overflow-y-auto" data-testid="popup-orders">
              {d.orders.map((o) => (
                <div key={o.id} className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-sm">
                  <div className={`flex flex-wrap items-center justify-between gap-2 ${o.voided ? "line-through opacity-60" : ""}`}>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{o.dateText}</span>
                    <span className="text-slate-600 dark:text-slate-300">{o.channel} · {o.status}</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{money(o.amount)}</span>
                  </div>
                  {o.voided && <p className="text-xs text-red-600 dark:text-red-400">Voided</p>}
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{o.items.map((i) => `${i.name} × ${i.quantity}`).join(", ") || "No items"}</p>
                </div>
              ))}
              {d.orders.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No orders yet.</p>}
            </div>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Previous calls ({d.calls.length})</h3>
            <div className="mt-2 max-h-64 space-y-2 overflow-y-auto" data-testid="popup-calls">
              {d.calls.map((c) => (
                <div key={c.id} className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">{c.outcomeLabel}</span>
                    <span className="text-xs text-slate-600 dark:text-slate-300">{c.dateText} · {c.agentName}</span>
                  </div>
                  {c.notes && <p className="mt-1 text-slate-700 dark:text-slate-200">{c.notes}</p>}
                  {c.correctionText && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{c.correctionText}</p>}
                </div>
              ))}
              {d.calls.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">No calls yet.</p>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
