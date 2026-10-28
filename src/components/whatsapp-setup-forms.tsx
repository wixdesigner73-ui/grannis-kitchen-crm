"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import {
  addClosureAction,
  confirmExclusionsAction,
  previewExclusionsAction,
  removeClosureAction,
  removeExclusionAction,
  saveLayoutAction,
  saveWeeklyHoursAction,
  undoExclusionUploadAction,
  type ExclusionPreview,
  type SetupState,
} from "@/lib/actions/whatsapp-setup";
import { COLUMN_SOURCES, SOURCE_LABELS, renderRow, validateLayout, type ColumnSource, type LayoutColumn, type MessageFields, type WhatsappLayout } from "@/lib/whatsapp/layout";

const field = "rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100";
const save = "rounded-md bg-slate-900 dark:bg-slate-200 px-3 py-1.5 text-sm font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-300 disabled:opacity-60";
const plain = "rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60";
const label = "text-xs text-slate-600 dark:text-slate-300";

function Message({ state }: { state: SetupState }) {
  if (!state) return null;
  return state.error ? (
    <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">{state.error}</p>
  ) : (
    <p role="status" className="mt-1 text-xs text-green-700 dark:text-green-400">{state.success}</p>
  );
}

// ---- file layout -------------------------------------------------------------------------------------------------

const SAMPLE: MessageFields = { phoneE164: "+923001234567", phoneLocal: "0300-1234567", firstName: "Ayesha", fullName: "Ayesha Khan", customerId: "cust_123", lastProduct: "Desi ghee 1 kg", dueOn: "2026-10-28" };

export function LayoutEditor({ initial }: { initial: WhatsappLayout }) {
  const [format, setFormat] = useState<"CSV" | "XLSX">(initial.format);
  const [columns, setColumns] = useState<LayoutColumn[]>(initial.columns);
  const [state, action, pending] = useActionState(saveLayoutAction, undefined);
  const layout = { format, columns };
  const check = validateLayout(layout);
  const update = (i: number, patch: Partial<LayoutColumn>) => setColumns((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, by: number) =>
    setColumns((cs) => {
      const next = [...cs];
      const j = i + by;
      if (j < 0 || j >= next.length) return cs;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="layout" value={JSON.stringify(layout)} />
      <label className={label}>
        File type
        <select value={format} onChange={(e) => setFormat(e.target.value as "CSV" | "XLSX")} className={`${field} ml-2`}>
          <option value="CSV">CSV</option>
          <option value="XLSX">Excel (XLSX)</option>
        </select>
      </label>
      <ol className="space-y-2">
        {columns.map((c, i) => (
          <li key={i} className="flex flex-wrap items-end gap-2">
            <label className={label}>
              Header
              <input value={c.header} onChange={(e) => update(i, { header: e.target.value })} className={`${field} mt-1 block w-36`} aria-label={`Header of column ${i + 1}`} />
            </label>
            <label className={label}>
              Filled from
              <select value={c.source} onChange={(e) => update(i, { source: e.target.value as ColumnSource })} className={`${field} mt-1 block`} aria-label={`Source of column ${i + 1}`}>
                {COLUMN_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
            {c.source === "FIXED" && (
              <label className={label}>
                Text
                <input value={c.fixedText ?? ""} onChange={(e) => update(i, { fixedText: e.target.value })} className={`${field} mt-1 block w-44`} aria-label={`Fixed text of column ${i + 1}`} />
              </label>
            )}
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={plain} aria-label={`Move column ${i + 1} up`}>
              ↑
            </button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === columns.length - 1} className={plain} aria-label={`Move column ${i + 1} down`}>
              ↓
            </button>
            <button type="button" onClick={() => setColumns((cs) => cs.filter((_, j) => j !== i))} disabled={columns.length === 1} className={plain}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => setColumns((cs) => [...cs, { header: `Column ${cs.length + 1}`, source: "FIRST_NAME" }])} disabled={columns.length >= 20} className={plain}>
        Add a column
      </button>

      <div>
        <p className={label}>Preview (an invented customer)</p>
        <div className="mt-1 overflow-x-auto">
          <table className="text-left text-sm text-slate-700 dark:text-slate-200">
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th key={i} className="pr-4 text-xs font-medium text-slate-500 dark:text-slate-400">
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {check.ok && (
                <tr>
                  {renderRow(check.value, SAMPLE).map((v, i) => (
                    <td key={i} className="pr-4">
                      {v}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!check.ok && <p className="mt-1 text-xs text-red-700 dark:text-red-400">{check.error}</p>}
      </div>
      <button type="submit" disabled={pending || !check.ok} className={save}>
        {pending ? "Saving…" : "Save the layout"}
      </button>
      <Message state={state} />
    </form>
  );
}

// ---- calendar ------------------------------------------------------------------------------------------------------

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function WeeklyHoursForm({ days }: { days: { isWorking: boolean; start: string; end: string }[] }) {
  const [state, action, pending] = useActionState(saveWeeklyHoursAction, undefined);
  return (
    <form action={action} className="space-y-2">
      {days.map((d, i) => (
        <div key={i} className="flex flex-wrap items-center gap-3">
          <label className="flex w-40 items-center gap-2 text-sm text-slate-800 dark:text-slate-100">
            <input type="checkbox" name={`working_${i}`} defaultChecked={d.isWorking} />
            {DAY_NAMES[i]}
          </label>
          <input type="time" name={`start_${i}`} defaultValue={d.start} aria-label={`${DAY_NAMES[i]} start`} className={field} />
          <span className={label}>to</span>
          <input type="time" name={`end_${i}`} defaultValue={d.end} aria-label={`${DAY_NAMES[i]} end`} className={field} />
        </div>
      ))}
      <button type="submit" disabled={pending} className={save}>
        {pending ? "Saving…" : "Save working days and hours"}
      </button>
      <Message state={state} />
    </form>
  );
}

export function ClosureForm() {
  const [state, action, pending] = useActionState(addClosureAction, undefined);
  const [kind, setKind] = useState("HOLIDAY");
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className={label}>
          Date
          <input type="date" name="date" required className={`${field} mt-1 block`} />
        </label>
        <label className={label}>
          Kind
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className={`${field} mt-1 block`}>
            <option value="HOLIDAY">Holiday (nobody works)</option>
            <option value="LEAVE">Operator on leave</option>
            <option value="DAY_OFF">Day off</option>
            <option value="SHORT_SHIFT">Shorter day</option>
          </select>
        </label>
        {kind === "SHORT_SHIFT" && (
          <>
            <label className={label}>
              From
              <input type="time" name="start" className={`${field} mt-1 block`} />
            </label>
            <label className={label}>
              To
              <input type="time" name="end" className={`${field} mt-1 block`} />
            </label>
          </>
        )}
        <label className={label}>
          Label (optional)
          <input name="label" maxLength={100} className={`${field} mt-1 block w-48`} />
        </label>
        <button type="submit" disabled={pending} className={save}>
          {pending ? "Adding…" : "Add to the calendar"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function RemoveClosureForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(removeClosureAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className={plain}>
        Remove
      </button>
      <Message state={state} />
    </form>
  );
}

// ---- regular-customer lists ----------------------------------------------------------------------------------------

export function ExclusionUploader() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ExclusionPreview | null>(null);
  const [message, setMessage] = useState<SetupState>(undefined);
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setName("");
    if (input.current) input.current.value = "";
  };

  const runPreview = () =>
    startTransition(async () => {
      if (!file) return;
      setMessage(undefined);
      setPreview(null);
      const fd = new FormData();
      fd.set("file", file);
      const r = await previewExclusionsAction(fd);
      if (r?.error) setMessage({ error: r.error });
      else setPreview(r?.preview ?? null);
    });

  const confirm = () =>
    startTransition(async () => {
      if (!file || !preview) return;
      const fd = new FormData();
      fd.set("file", file);
      fd.set("label", name);
      fd.set("expectedSha256", preview.sha256);
      const r = await confirmExclusionsAction(fd);
      setMessage(r);
      if (r?.success) reset();
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className={label}>
          Phone list (Excel or CSV)
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,.txt"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setMessage(undefined);
            }}
            className={`${field} mt-1 block`}
          />
        </label>
        <button type="button" onClick={runPreview} disabled={!file || pending} className={plain}>
          {pending && !preview ? "Checking…" : "Check the list"}
        </button>
      </div>

      {preview && (
        <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-sm text-slate-800 dark:text-slate-100">
          <h3 className="font-medium">Nothing is saved yet</h3>
          <ul className="list-disc pl-5">
            <li>{preview.total} rows read</li>
            <li>{preview.willAdd} customers will be added to the never-messaged list</li>
            <li>{preview.already} are already on a list</li>
            <li>{preview.unmatched} numbers are not a customer</li>
            <li>{preview.invalid} are not usable phone numbers</li>
            {preview.duplicatesInFile > 0 && <li>{preview.duplicatesInFile} repeated numbers counted once</li>}
          </ul>
          {preview.invalidSample.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Not usable, for example: {preview.invalidSample.map((s) => `${s.raw} (${s.issue})`).join("; ")}
            </p>
          )}
          {preview.alreadyUploaded ? (
            <p role="alert" className="text-red-700 dark:text-red-400">
              This exact file was already uploaded{preview.alreadyUploaded.undone ? " (and later undone)" : ""}. It cannot be uploaded again.
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <label className={label}>
                Name of this list (the agent)
                <input value={name} onChange={(e) => setName(e.target.value)} minLength={3} maxLength={80} placeholder="Bilal's regular customers" className={`${field} mt-1 block w-64`} />
              </label>
              <button type="button" onClick={confirm} disabled={pending || name.trim().length < 3 || preview.willAdd === 0} className={save}>
                {pending ? "Saving…" : `Save (${preview.willAdd})`}
              </button>
            </div>
          )}
        </div>
      )}
      <Message state={message} />
    </div>
  );
}

export function UndoUploadForm({ uploadId }: { uploadId: string }) {
  const [state, action, pending] = useActionState(undoExclusionUploadAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="uploadId" value={uploadId} />
      <button type="submit" disabled={pending} className={plain}>
        {pending ? "Undoing…" : "Undo this whole upload"}
      </button>
      <Message state={state} />
    </form>
  );
}

export function RemoveExclusionForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(removeExclusionAction, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <div className="flex items-center gap-2">
        <input name="note" required minLength={5} placeholder="Why can they be messaged?" aria-label="Why can this customer be messaged" className={`${field} w-48`} />
        <button type="submit" disabled={pending} className={plain}>
          {pending ? "…" : "Take off"}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
