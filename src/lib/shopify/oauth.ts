import crypto from "node:crypto";

const REQUIRED_SCOPES = "read_customers,read_orders,read_products";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}. See .env.example.`);
  return value;
}

export function normalizeShopDomain(input: string): string {
  const trimmed = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
  return trimmed.endsWith(".myshopify.com") ? trimmed : `${trimmed}.myshopify.com`;
}

// Step 1 of the OAuth flow: send the merchant to Shopify to approve scopes.
// https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/authorization-code-grant
export function buildAuthorizeUrl(shop: string, state: string): string {
  const apiKey = requireEnv("SHOPIFY_API_KEY");
  const appUrl = requireEnv("SHOPIFY_APP_URL");

  const params = new URLSearchParams({
    client_id: apiKey,
    scope: process.env.SHOPIFY_SCOPES || REQUIRED_SCOPES,
    redirect_uri: `${appUrl}/api/shopify/callback`,
    state,
  });

  return `https://${shop}/admin/oauth/authorize?${params.toString()}`;
}

// Verifies the HMAC Shopify signs onto every OAuth callback and webhook
// request, so we never exchange a code (or trust a webhook) that didn't
// actually come from Shopify.
export function verifyHmac(query: URLSearchParams): boolean {
  const secret = requireEnv("SHOPIFY_API_SECRET");
  const hmac = query.get("hmac");
  if (!hmac) return false;

  const message = [...query.entries()]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");

  const digest = crypto.createHmac("sha256", secret).update(message).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmac));
}

export function verifyWebhookHmac(rawBody: string, hmacHeader: string | null): boolean {
  if (!hmacHeader) return false;
  const secret = requireEnv("SHOPIFY_API_SECRET");
  const digest = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  try {
    return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmacHeader));
  } catch {
    return false;
  }
}

// Step 2: exchange the one-time code for a permanent access token.
export async function exchangeCodeForToken(
  shop: string,
  code: string
): Promise<{ access_token: string; scope: string }> {
  const apiKey = requireEnv("SHOPIFY_API_KEY");
  const apiSecret = requireEnv("SHOPIFY_API_SECRET");

  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: apiKey, client_secret: apiSecret, code }),
  });

  if (!res.ok) {
    throw new Error(`Shopify token exchange failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}
