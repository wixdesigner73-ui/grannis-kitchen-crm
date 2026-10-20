import { NextRequest, NextResponse } from "next/server";
import { hasPermission } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { verifyHmac, exchangeCodeForToken } from "@/lib/shopify/oauth";

// Step 2: Shopify redirects back here with a one-time code after the
// merchant approves the app. We verify the request actually came from
// Shopify, exchange the code for a permanent access token, and store the
// connection (spec: "store Shopify IDs to prevent duplicate records" and
// "connect Shopify store securely").
export async function GET(req: NextRequest) {
  const session = await hasPermission("shopify.manage"); // Owner (or ADMIN) only, checked against the database
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = req.nextUrl.searchParams;
  const shop = params.get("shop");
  const code = params.get("code");
  const state = params.get("state");
  const expectedState = req.cookies.get("shopify_oauth_state")?.value;

  if (!shop || !code) {
    return NextResponse.redirect(new URL("/admin/settings/shopify?error=missing_params", req.url));
  }
  if (!state || state !== expectedState) {
    return NextResponse.redirect(new URL("/admin/settings/shopify?error=state_mismatch", req.url));
  }
  if (!verifyHmac(params)) {
    return NextResponse.redirect(new URL("/admin/settings/shopify?error=invalid_hmac", req.url));
  }

  try {
    const token = await exchangeCodeForToken(shop, code);

    await prisma.shopifyConnection.upsert({
      where: { shopDomain: shop },
      update: { accessToken: token.access_token, scope: token.scope },
      create: { shopDomain: shop, accessToken: token.access_token, scope: token.scope, connectedById: session.user.id },
    });

    await prisma.auditLog.create({
      data: { actorId: session.user.id, action: "CONNECT_SHOPIFY", targetType: "ShopifyConnection", targetId: shop },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    return NextResponse.redirect(new URL(`/admin/settings/shopify?error=${encodeURIComponent(message)}`, req.url));
  }

  const res = NextResponse.redirect(new URL("/admin/settings/shopify?connected=1", req.url));
  res.cookies.delete("shopify_oauth_state");
  return res;
}
