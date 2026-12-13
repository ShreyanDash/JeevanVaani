import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "JeevanVaani",
    short_name: "JeevanVaani",
    description: "Voice-first emergency help for rural India. A demo with made-up data.",
    start_url: "/",
    display: "standalone",
    background_color: "#0B0D0C",
    theme_color: "#0B0D0C",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
