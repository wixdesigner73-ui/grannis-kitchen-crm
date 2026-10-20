import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { hasPermission } from "@/lib/dal";
import { buildAuthorizeUrl, normalizeShopDomain } from "@/lib/shopify/oauth";

// Step 1: admin submits their shop domain here, we redirect to Shopify's
// consent screen. `state` is a nonce we verify on the callback to prevent
// CSRF (spec: "authenticate using Shopify's supported app/authentication flow").
export async function GET(req: NextRequest) {
  const session = await hasPermission("shopify.manage"); // Owner (or ADMIN) only, checked against the database
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const shopParam = req.nextUrl.searchParams.get("shop");
  if (!shopParam) {
    return NextResponse.json({ error: "Missing ?shop= parameter" }, { status: 400 });
  }

  const shop = normalizeShopDomain(shopParam);
  const state = crypto.randomBytes(16).toString("hex");

  let authorizeUrl: string;
  try {
    authorizeUrl = buildAuthorizeUrl(shop, state);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify app is not configured.";
    return NextResponse.redirect(new URL(`/admin/settings/shopify?error=${encodeURIComponent(message)}`, req.url));
  }

  const res = NextResponse.redirect(authorizeUrl);
  res.cookies.set("shopify_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600 });
  return res;
}
