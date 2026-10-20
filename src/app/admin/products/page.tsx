import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { AddProductForm, ProductRow } from "@/components/product-management";
import { requirePermission } from "@/lib/dal";

const PAGE_SIZE = 50;

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requirePermission("legacyAdmin.area"); // Owner only until T4b
  const { q, page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);

  const where = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" as const } },
          { sku: { contains: q, mode: "insensitive" as const } },
          { category: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.product.count({ where }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Products</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{total} total</p>
      </div>

      <form className="mt-4 flex gap-2" action="/admin/products">
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Search by name, SKU or category…"
          className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-2 focus:outline-offset-1 focus:outline-slate-500 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100 dark:focus:border-slate-400 dark:focus:outline-slate-400"
        />
        <button type="submit" className="rounded-md border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700">
          Search
        </button>
        {q && (
          <Link href="/admin/products" className="flex items-center text-sm text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100">
            Clear
          </Link>
        )}
      </form>

      <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
        <div className="grid grid-cols-[2fr_1fr_1fr_1fr_0.7fr_auto] gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          <span className="font-medium">Name</span>
          <span className="font-medium">SKU</span>
          <span className="font-medium">Price</span>
          <span className="font-medium">Category</span>
          <span className="font-medium">Bundle</span>
          <span />
        </div>
        {products.map((p) => (
          <ProductRow
            key={p.id}
            product={{ id: p.id, name: p.name, sku: p.sku, price: Number(p.price), category: p.category, isBundle: p.isBundle }}
          />
        ))}
        {products.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-slate-600 dark:text-slate-300">No products match this search.</p>
        )}
      </div>

      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-slate-600 dark:text-slate-300">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link
                href={`/admin/products?${new URLSearchParams({ ...(q ? { q } : {}), page: String(page - 1) })}`}
                className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700"
              >
                Previous
              </Link>
            )}
            {page < totalPages && (
              <Link
                href={`/admin/products?${new URLSearchParams({ ...(q ? { q } : {}), page: String(page + 1) })}`}
                className="rounded-md border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-700"
              >
                Next
              </Link>
            )}
          </div>
        </div>
      )}

      <div className="mt-8">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Add product</h2>
        <div className="mt-3">
          <AddProductForm />
        </div>
      </div>
    </div>
  );
}
