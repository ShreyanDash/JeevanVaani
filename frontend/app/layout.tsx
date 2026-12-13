import type { Metadata, Viewport } from "next";
import { Roboto } from "next/font/google";
import type { ReactNode } from "react";
import { Offline } from "@/components/Offline";
import { EARLY } from "@/lib/theme";
import "./globals.css";

// Bundled at build time, so the app looks the same with no internet.
const font = Roboto({ subsets: ["latin"], weight: "variable", variable: "--font", display: "swap" });

export const metadata: Metadata = {
  title: "JeevanVaani",
  description: "Voice-first emergency help for rural India. A demo with made-up data.",
  appleWebApp: { capable: true, title: "JeevanVaani", statusBarStyle: "black" },
  icons: { icon: "/icon-192.png", apple: "/icon-180.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0B0D0C" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={font.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: EARLY }} />
      </head>
      <body className="font-sans">
        <Offline />
        {children}
      </body>
    </html>
  );
}
