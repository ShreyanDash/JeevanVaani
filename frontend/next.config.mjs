const mobile = process.env.NEXT_OUTPUT === "export";
const dev = process.env.NODE_ENV === "development";

const tileHost = process.env.NEXT_PUBLIC_TILE_URL
  ? "https://" + process.env.NEXT_PUBLIC_TILE_URL.replace(/^https?:\/\//, "").split("/")[0].replace("{s}", "*")
  : "https://tile.openstreetmap.org";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  `img-src 'self' data: ${tileHost}`,
  `connect-src 'self' https://*.firebasedatabase.app${dev ? " ws:" : ""}`,
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const headers = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Sends the origin only, never a path or an incident link. OpenStreetMap's tile server requires it.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(self)" },
];

/** @type {import('next').NextConfig} */
const config = mobile
  ? { output: "export", trailingSlash: true, images: { unoptimized: true }, reactStrictMode: true }
  : {
      trailingSlash: true,
      reactStrictMode: true,
      poweredByHeader: false,
      async headers() {
        return [{ source: "/:path*", headers }];
      },
    };

export default config;
