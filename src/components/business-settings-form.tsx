"use client";

import { useActionState, useId } from "react";
import { saveBusinessSettings } from "@/lib/actions/business-settings";

export type SettingField = {
  key: string;
  label: string;
  description: string;
  type: string;
  unit?: string;
  min?: number;
  max?: number;
  value: unknown;
  default: unknown;
  canEdit: boolean;
  ownerOnly: boolean;
};

const inputClass =
  "mt-1 w-full max-w-xs rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400";

function describeDefault(field: SettingField): string {
  if (field.default === null) return "empty";
  if (field.type === "boolean") return field.default ? "On" : "Off";
  return `${String(field.default)}${field.unit ? " " + field.unit : ""}`;
}

export function BusinessSettingsForm({ section, title, fields }: { section: string; title: string; fields: SettingField[] }) {
  const [state, action, pending] = useActionState(saveBusinessSettings, undefined);
  const formId = useId();
  const editable = fields.some((f) => f.canEdit);

  return (
    <form action={action} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
      <input type="hidden" name="section" value={section} />
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>

      {fields.map((field) => {
        const id = `${formId}-${field.key}`;
        return (
          <div key={field.key}>
            <label htmlFor={id} className="block text-sm font-medium text-slate-800 dark:text-slate-100">
              {field.label}
              {field.unit && field.type !== "boolean" ? <span className="font-normal text-slate-600 dark:text-slate-300"> ({field.unit})</span> : null}
              {field.ownerOnly ? <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-normal text-amber-900 dark:bg-amber-900 dark:text-amber-100">Owner only</span> : null}
            </label>
            {field.type === "boolean" ? (
              <select id={id} name={field.key} defaultValue={field.value ? "true" : "false"} disabled={!field.canEdit} className={inputClass}>
                <option value="false">Off</option>
                <option value="true">On</option>
              </select>
            ) : field.type === "time" ? (
              <input id={id} name={field.key} type="time" defaultValue={String(field.value)} disabled={!field.canEdit} className={inputClass} />
            ) : (
              <input
                id={id}
                name={field.key}
                type="text"
                inputMode={field.type === "int" || field.type === "decimal" ? "decimal" : undefined}
                defaultValue={field.value === null ? "" : String(field.value)}
                disabled={!field.canEdit}
                className={inputClass}
              />
            )}
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {field.description} <span className="text-slate-500 dark:text-slate-400">Default: {describeDefault(field)}.</span>
            </p>
          </div>
        );
      })}

      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      {state?.success && <p className="text-sm text-green-600 dark:text-green-400">{state.success}</p>}
      {editable && (
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-slate-300"
        >
          {pending ? "Saving…" : "Save"}
        </button>
      )}
    </form>
  );
}
