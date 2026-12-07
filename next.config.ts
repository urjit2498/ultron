import type { NextConfig } from "next";

const production = process.env.NODE_ENV === "production";

// Same-origin only: every external API is called from the server, never the browser. 'unsafe-inline'
// scripts are needed for Next.js hydration without nonces; 'unsafe-eval' only in dev for fast refresh.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://i.ytimg.com https://lh3.googleusercontent.com",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          // Mic for voice and location for distance questions (each still asks the owner); never the camera.
          { key: "Permissions-Policy", value: "camera=(), geolocation=(self), microphone=(self)" },
          { key: "Content-Security-Policy", value: CSP },
          ...(production ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
