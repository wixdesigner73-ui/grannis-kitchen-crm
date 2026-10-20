import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Server Actions accept 1 MB by default. The customer CSV upload allows 5 MB
    // (src/lib/csv-import.ts); 6 MB leaves room for the multipart envelope.
    serverActions: { bodySizeLimit: "6mb" },
  },
  async headers() {
    return [{ source: "/:path*", headers: buildSecurityHeaders({ isProduction: process.env.NODE_ENV === "production" }) }];
  },
};

export default nextConfig;
