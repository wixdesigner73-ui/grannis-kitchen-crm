import { Prisma } from "@/generated/prisma/client";
import { recomputeLedgerTotals } from "@/lib/etaps/customer-totals";
import { isSwitchOn } from "@/lib/settings/store";

// Recomputes a customer's derived commerce metrics from their Order rows.
// Called after any order is created/edited so totalOrders/lifetimeValue/
// averageReorderDays etc. never drift from the underlying data (spec §11A:
// commerce metrics are owned by order history, not edited independently).
//
// While LEDGER_MODE is ON the ledger definition is used (countable orders only, 24-hour purchases),
// the same one the etaps upload writes, so the two never overwrite each other with different numbers.
// With the switch OFF (the default) the code below runs exactly as it always did.
export async function recomputeCustomerAggregates(tx: Prisma.TransactionClient, customerId: string) {
  if (await isSwitchOn("LEDGER_MODE", tx)) {
    await recomputeLedgerTotals(tx, [customerId]);
    return;
  }

  const orders = await tx.order.findMany({
    where: { customerId, voidedAt: null }, // a voided order (T-CORRECT) no longer counts
    orderBy: { orderDate: "asc" },
    select: { orderDate: true, totalAmount: true, deliveryStatus: true },
  });

  const totalOrders = orders.length;
  const lifetimeValue = orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
  const averageOrderValue = totalOrders > 0 ? lifetimeValue / totalOrders : 0;
  const firstOrderDate = orders[0]?.orderDate ?? null;
  const lastOrderDate = orders[totalOrders - 1]?.orderDate ?? null;

  const averageReorderDays =
    totalOrders > 1 && firstOrderDate && lastOrderDate
      ? Math.round((lastOrderDate.getTime() - firstOrderDate.getTime()) / (totalOrders - 1) / 86_400_000)
      : null;

  const expectedReorderDate =
    averageReorderDays !== null && lastOrderDate
      ? new Date(lastOrderDate.getTime() + averageReorderDays * 86_400_000)
      : null;

  const deliveredCount = orders.filter((o) => o.deliveryStatus === "DELIVERED").length;
  const deliverySuccessRate = totalOrders > 0 ? Math.round((deliveredCount / totalOrders) * 10000) / 100 : null;

  await tx.customer.update({
    where: { id: customerId },
    data: {
      totalOrders,
      lifetimeValue,
      averageOrderValue,
      firstOrderDate,
      lastOrderDate,
      averageReorderDays,
      expectedReorderDate,
      deliverySuccessRate,
    },
  });
}
