"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";

export type ProductState = { error?: string; success?: string } | undefined;

export async function createProduct(_state: ProductState, formData: FormData): Promise<ProductState> {
  const session = await requireRole("ADMIN");

  const name = (formData.get("name") as string | null)?.trim();
  const sku = (formData.get("sku") as string | null)?.trim() || null;
  const priceRaw = formData.get("price") as string | null;
  const category = (formData.get("category") as string | null)?.trim() || null;
  const isBundle = formData.get("isBundle") === "on";

  if (!name) return { error: "Name is required." };
  const price = Number(priceRaw);
  if (!priceRaw || Number.isNaN(price) || price < 0) return { error: "Enter a valid price." };

  if (sku) {
    const existing = await prisma.product.findUnique({ where: { sku } });
    if (existing) return { error: `SKU "${sku}" is already used by ${existing.name}.` };
  }

  const product = await prisma.product.create({ data: { name, sku, price, category, isBundle } });

  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "CREATE_PRODUCT", targetType: "Product", targetId: product.id, metadata: { name, sku, price } },
  });

  revalidatePath("/admin/products");
  return { success: `${name} added.` };
}

export async function updateProduct(_state: ProductState, formData: FormData): Promise<ProductState> {
  const session = await requireRole("ADMIN");

  const productId = formData.get("productId") as string | null;
  const name = (formData.get("name") as string | null)?.trim();
  const sku = (formData.get("sku") as string | null)?.trim() || null;
  const priceRaw = formData.get("price") as string | null;
  const category = (formData.get("category") as string | null)?.trim() || null;
  const isBundle = formData.get("isBundle") === "on";

  if (!productId) return { error: "Missing product." };
  if (!name) return { error: "Name is required." };
  const price = Number(priceRaw);
  if (!priceRaw || Number.isNaN(price) || price < 0) return { error: "Enter a valid price." };

  if (sku) {
    const existing = await prisma.product.findUnique({ where: { sku } });
    if (existing && existing.id !== productId) return { error: `SKU "${sku}" is already used by ${existing.name}.` };
  }

  await prisma.product.update({ where: { id: productId }, data: { name, sku, price, category, isBundle } });

  await prisma.auditLog.create({
    data: { actorId: session.user.id, action: "UPDATE_PRODUCT", targetType: "Product", targetId: productId, metadata: { name, sku, price } },
  });

  revalidatePath("/admin/products");
  return { success: "Saved." };
}
