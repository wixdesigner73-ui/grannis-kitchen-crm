import { CsvImportForm } from "@/components/csv-import-form";

export default function ImportCustomersPage() {
  return (
    <div>
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Import Customers</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        Bulk-import or update customers from a CSV file. This is a backup/manual ingestion path —
        Shopify remains the preferred source for commerce data (spec §11B).
      </p>
      <div className="mt-6">
        <CsvImportForm />
      </div>
    </div>
  );
}
