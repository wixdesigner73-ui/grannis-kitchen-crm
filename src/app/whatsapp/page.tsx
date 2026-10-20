import { requirePermission } from "@/lib/dal";

// Placeholder until the WhatsApp module (T17): the daily "due for reorder" file,
// "mark batch as sent" and the operator's dashboard will live here.
export default async function WhatsAppHomePage() {
  await requirePermission("whatsapp.dashboard");

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">WhatsApp</h1>
      <p className="max-w-xl text-sm text-slate-600 dark:text-slate-300">
        This is the WhatsApp operator&apos;s area. The daily file of customers to message, the &ldquo;mark batch as sent&rdquo;
        button and the dashboard will appear here when the WhatsApp module is ready.
      </p>
    </div>
  );
}
