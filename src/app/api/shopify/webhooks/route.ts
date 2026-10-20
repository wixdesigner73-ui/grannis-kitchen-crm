import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyWebhookHmac } from "@/lib/shopify/oauth";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { isValidPhone, normalizePhone } from "@/lib/phone";

// Near-real-time updates (spec: "use webhooks/events where appropriate").
// Register this URL for the `customers/create`, `customers/update` and
// `orders/create` topics in the Shopify app config. Each request is
// verified via the X-Shopify-Hmac-Sha256 header before anything is trusted.
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const hmacHeader = req.headers.get("x-shopify-hmac-sha256");

  if (!verifyWebhookHmac(rawBody, hmacHeader)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const topic = req.headers.get("x-shopify-topic");
  const payload = JSON.parse(rawBody);

  if (topic === "customers/create" || topic === "customers/update") {
    // Identity is the E.164 number; an unreadable number is ignored, never guessed.
    const parsedPhone = payload.phone ? normalizePhone(payload.phone) : null;
    if (parsedPhone && isValidPhone(parsedPhone)) {
      await prisma.customer.upsert({
        where: { shopifyCustomerId: String(payload.id) },
        update: {
          name: [payload.first_name, payload.last_name].filter(Boolean).join(" ") || "Unknown",
          email: payload.email ?? null,
          phone: parsedPhone.local,
          phoneE164: parsedPhone.e164,
          phoneStatus: "VALID",
        },
        create: {
          source: "SHOPIFY",
          shopifyCustomerId: String(payload.id),
          name: [payload.first_name, payload.last_name].filter(Boolean).join(" ") || "Unknown",
          email: payload.email ?? null,
          phone: parsedPhone.local,
          phoneE164: parsedPhone.e164,
          phoneStatus: "VALID",
          currentStatusKey: "NO_ANSWER",
          callingEligible: true,
          nextContactDate: new Date(),
        },
      });
    }
  }

  if (topic === "orders/create" && payload.customer?.id) {
    const customer = await prisma.customer.findUnique({ where: { shopifyCustomerId: String(payload.customer.id) } });
    if (customer) {
      await prisma.$transaction(async (tx) => {
        await tx.order.upsert({
          where: { shopifyOrderId: String(payload.id) },
          update: { totalAmount: Number(payload.total_price), deliveryStatus: payload.fulfillment_status ?? "unfulfilled" },
          create: {
            shopifyOrderId: String(payload.id),
            source: "SHOPIFY",
            customerId: customer.id,
            orderDate: new Date(payload.created_at),
            totalAmount: Number(payload.total_price),
            deliveryStatus: payload.fulfillment_status ?? "unfulfilled",
          },
        });
        await recomputeCustomerAggregates(tx, customer.id);
        await recomputeCustomerScore(tx, customer.id);
      });
    }
  }

  return NextResponse.json({ ok: true });
}
