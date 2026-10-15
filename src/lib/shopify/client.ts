const API_VERSION = "2025-01";

export class ShopifyApiError extends Error {}

// Thin Admin GraphQL client. Bulk operations aren't implemented here (spec
// asks to "use bulk synchronization mechanisms for large historical
// datasets"); paginated `first`/`after` queries are used instead, which is
// sufficient for stores up to the low tens of thousands of records and is
// the same code path incremental syncs reuse.
export async function shopifyGraphQL<T>(
  shopDomain: string,
  accessToken: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`https://${shopDomain}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new ShopifyApiError(`Shopify API error ${res.status}: ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new ShopifyApiError(`Shopify GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data as T;
}
