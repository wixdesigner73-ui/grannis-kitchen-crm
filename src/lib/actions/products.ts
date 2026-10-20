"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/dal";
import { decimalField, firstFailure, idField, textField } from "@/lib/validation";

export type ProductState = { error?: string; success?: string } | undefined;

function readProductFields(formData: FormData) {
  const name = textField(formData.get("name"), "Name", { max: 200, required: true });
  const sku = textField(formData.get("sku"), "SKU", { max: 50 });
  const price = decimalField(formData.get("price"), "Price", 0, 10_000_000, { required: true });
  const category = textField(formData.get("category"), "Category", { max: 100 });
  const error = firstFailure(name, sku, price, category);
  if (error || !name.ok || !sku.ok || !price.ok || !category.ok) return { error: error ?? "Enter valid product details." } as const;
  return {
    name: name.value as string,
    sku: sku.value,
    price: price.value as number,
    category: category.value,
    isBundle: formData.get("isBundle") === "on",
  } as const;
}

export async function createProduct(_state: ProductState, formData: FormData): Promise<ProductState> {
  const session = await requireRole("ADMIN");

  const fields = readProductFields(formData);
  if ("error" in fields) return { error: fields.error };
  const { name, sku, price, category, isBundle } = fields;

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

  const productIdField = idField(formData.get("productId"), "Product");
  if (!productIdField.ok) return { error: "Missing product." };
  const productId = productIdField.value;

  const fields = readProductFields(formData);
  if ("error" in fields) return { error: fields.error };
  const { name, sku, price, category, isBundle } = fields;

  if (!(await prisma.product.findUnique({ where: { id: productId }, select: { id: true } }))) return { error: "Product not found." };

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
