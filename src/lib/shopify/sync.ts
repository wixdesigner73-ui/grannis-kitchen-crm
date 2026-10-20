import { prisma } from "@/lib/prisma";
import { shopifyGraphQL } from "@/lib/shopify/client";
import { recomputeCustomerAggregates } from "@/lib/customer-aggregates";
import { recomputeCustomerScore } from "@/lib/customer-scoring";
import { isValidPhone, normalizePhone } from "@/lib/phone";
import type { ShopifyConnectionModel } from "@/generated/prisma/models";

// NOTE ON SCOPE: this module talks to Shopify's real Admin GraphQL API.
// It has been written to the documented API shape and exercised via
// type-checking and a build, but NOT against a live store — the store
// connected to this workspace returned "unavailable for API access"
// (billing/plan issue) when queried, so a live sync could not be run in
// this session. Treat this as reviewed-but-unverified integration code.

const PRODUCTS_QUERY = `
  query SyncProducts($cursor: String) {
    products(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id
          title
          productType
          variants(first: 1) {
            edges { node { price sku } }
          }
        }
      }
    }
  }
`;

const CUSTOMERS_QUERY = `
  query SyncCustomers($cursor: String) {
    customers(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id
          firstName
          lastName
          email
          phone
          defaultAddress { address1 city }
        }
      }
    }
  }
`;

const ORDERS_QUERY = `
  query SyncOrders($cursor: String) {
    orders(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id
          createdAt
          displayFulfillmentStatus
          totalPriceSet { shopMoney { amount } }
          customer { id }
          lineItems(first: 50) {
            edges {
              node {
                quantity
                originalUnitPriceSet { shopMoney { amount } }
                product { id }
              }
            }
          }
        }
      }
    }
  }
`;

type Connection = Pick<ShopifyConnectionModel, "shopDomain" | "accessToken">;

async function paginate<TNode>(
  connection: Connection,
  query: string,
  extractPage: (data: unknown) => { edges: { node: TNode }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } },
  onPage: (nodes: TNode[]) => Promise<void>
): Promise<number> {
  let cursor: string | null = null;
  let total = 0;

  do {
    const data = await shopifyGraphQL<unknown>(connection.shopDomain, connection.accessToken, query, { cursor });
    const page = extractPage(data);
    const nodes = page.edges.map((e) => e.node);
    await onPage(nodes);
    total += nodes.length;
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);

  return total;
}

type ShopifyProductNode = {
  id: string;
  title: string;
  productType: string | null;
  variants: { edges: { node: { price: string; sku: string | null } }[] };
};

type ProductsPage = { edges: { node: ShopifyProductNode }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };

export async function syncProducts(connection: Connection): Promise<number> {
  return paginate<ShopifyProductNode>(
    connection,
    PRODUCTS_QUERY,
    (data) => (data as { products: ProductsPage }).products,
    async (nodes) => {
      for (const node of nodes) {
        const variant = node.variants.edges[0]?.node;
        await prisma.product.upsert({
          where: { shopifyProductId: node.id },
          update: { name: node.title, category: node.productType, price: Number(variant?.price ?? 0), sku: variant?.sku ?? undefined },
          create: {
            shopifyProductId: node.id,
            name: node.title,
            category: node.productType,
            price: Number(variant?.price ?? 0),
            sku: variant?.sku ?? undefined,
          },
        });
      }
    }
  );
}

type ShopifyCustomerNode = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  defaultAddress: { address1: string | null; city: string | null } | null;
};

export async function syncCustomers(
  connection: Connection
): Promise<{ processed: number; skippedNoPhone: number; skippedInvalidPhone: number }> {
  let skippedNoPhone = 0;
  let skippedInvalidPhone = 0;

  const processed = await paginate<ShopifyCustomerNode>(
    connection,
    CUSTOMERS_QUERY,
    (data) => (data as { customers: { edges: { node: ShopifyCustomerNode }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }).customers,
    async (nodes) => {
      for (const node of nodes) {
        // Our schema requires a phone number (spec's calling workflow is
        // phone-first); Shopify customers without one can't be dialed and
        // are skipped rather than faked with a placeholder.
        if (!node.phone) {
          skippedNoPhone += 1;
          continue;
        }
        // Identity is the E.164 number. A number that cannot be read with
        // certainty is skipped and counted, never guessed or stored raw.
        const parsedPhone = normalizePhone(node.phone);
        if (!isValidPhone(parsedPhone)) {
          skippedInvalidPhone += 1;
          continue;
        }
        const name = [node.firstName, node.lastName].filter(Boolean).join(" ") || "Unknown";

        await prisma.customer.upsert({
          where: { shopifyCustomerId: node.id },
          update: {
            name,
            email: node.email,
            phone: parsedPhone.local,
            phoneE164: parsedPhone.e164,
            phoneStatus: "VALID",
            address: node.defaultAddress?.address1 ?? null,
            city: node.defaultAddress?.city ?? null,
          },
          create: {
            source: "SHOPIFY",
            shopifyCustomerId: node.id,
            name,
            email: node.email,
            phone: parsedPhone.local,
            phoneE164: parsedPhone.e164,
            phoneStatus: "VALID",
            address: node.defaultAddress?.address1 ?? null,
            city: node.defaultAddress?.city ?? null,
            currentStatusKey: "NO_ANSWER",
            callingEligible: true,
            nextContactDate: new Date(),
          },
        });
      }
    }
  );

  return { processed, skippedNoPhone, skippedInvalidPhone };
}

type ShopifyOrderNode = {
  id: string;
  createdAt: string;
  displayFulfillmentStatus: string;
  totalPriceSet: { shopMoney: { amount: string } };
  customer: { id: string } | null;
  lineItems: {
    edges: { node: { quantity: number; originalUnitPriceSet: { shopMoney: { amount: string } }; product: { id: string } | null } }[];
  };
};

export async function syncOrders(connection: Connection): Promise<{ processed: number; skippedNoCustomer: number }> {
  let skippedNoCustomer = 0;
  const touchedCustomerIds = new Set<string>();

  const processed = await paginate<ShopifyOrderNode>(
    connection,
    ORDERS_QUERY,
    (data) => (data as { orders: { edges: { node: ShopifyOrderNode }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }).orders,
    async (nodes) => {
      for (const node of nodes) {
        if (!node.customer) {
          skippedNoCustomer += 1;
          continue;
        }
        const customer = await prisma.customer.findUnique({ where: { shopifyCustomerId: node.customer.id } });
        if (!customer) {
          skippedNoCustomer += 1;
          continue;
        }

        const items = node.lineItems.edges
          .filter((e) => e.node.product)
          .map((e) => ({ shopifyProductId: e.node.product!.id, quantity: e.node.quantity, unitPrice: Number(e.node.originalUnitPriceSet.shopMoney.amount) }));

        const products = await prisma.product.findMany({ where: { shopifyProductId: { in: items.map((i) => i.shopifyProductId) } } });
        const productIdByShopifyId = new Map(products.map((p) => [p.shopifyProductId!, p.id]));

        await prisma.$transaction(async (tx) => {
          const existing = await tx.order.findUnique({ where: { shopifyOrderId: node.id } });
          if (existing) {
            await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
            await tx.order.update({
              where: { id: existing.id },
              data: {
                totalAmount: Number(node.totalPriceSet.shopMoney.amount),
                deliveryStatus: node.displayFulfillmentStatus,
                orderDate: new Date(node.createdAt),
                items: {
                  create: items
                    .filter((i) => productIdByShopifyId.has(i.shopifyProductId))
                    .map((i) => ({ productId: productIdByShopifyId.get(i.shopifyProductId)!, quantity: i.quantity, unitPrice: i.unitPrice })),
                },
              },
            });
          } else {
            await tx.order.create({
              data: {
                shopifyOrderId: node.id,
                source: "SHOPIFY",
                customerId: customer.id,
                orderDate: new Date(node.createdAt),
                totalAmount: Number(node.totalPriceSet.shopMoney.amount),
                deliveryStatus: node.displayFulfillmentStatus,
                items: {
                  create: items
                    .filter((i) => productIdByShopifyId.has(i.shopifyProductId))
                    .map((i) => ({ productId: productIdByShopifyId.get(i.shopifyProductId)!, quantity: i.quantity, unitPrice: i.unitPrice })),
                },
              },
            });
          }
          await recomputeCustomerAggregates(tx, customer.id);
          await recomputeCustomerScore(tx, customer.id);
        });

        touchedCustomerIds.add(customer.id);
      }
    }
  );

  return { processed, skippedNoCustomer };
}

export async function runFullSync(connection: ShopifyConnectionModel, triggeredById: string) {
  const log = await prisma.shopifySyncLog.create({
    data: { connectionId: connection.id, syncType: "FULL", status: "RUNNING" },
  });

  try {
    const productsCount = await syncProducts(connection);
    const { processed: customersCount, skippedNoPhone, skippedInvalidPhone } = await syncCustomers(connection);
    const { processed: ordersCount, skippedNoCustomer } = await syncOrders(connection);

    await prisma.shopifySyncLog.update({
      where: { id: log.id },
      data: {
        status: "SUCCESS",
        finishedAt: new Date(),
        recordsProcessed: productsCount + customersCount + ordersCount,
        errorMessage:
          skippedNoPhone || skippedInvalidPhone || skippedNoCustomer
            ? `Skipped ${skippedNoPhone} customers without a phone number, ${skippedInvalidPhone} with an invalid phone number and ${skippedNoCustomer} orders without a matched customer.`
            : null,
      },
    });
  } catch (error) {
    await prisma.shopifySyncLog.update({
      where: { id: log.id },
      data: { status: "FAILED", finishedAt: new Date(), errorMessage: error instanceof Error ? error.message : String(error) },
    });
    throw error;
  }

  void triggeredById; // reserved for attributing the sync in a future audit-log entry
}
