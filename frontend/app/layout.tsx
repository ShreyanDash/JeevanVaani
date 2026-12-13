import type { Metadata, Viewport } from "next";
import { Albert_Sans, Anek_Devanagari, Anek_Odia } from "next/font/google";
import type { ReactNode } from "react";
import { Offline } from "@/components/Offline";
import { EARLY } from "@/lib/theme";
import "./globals.css";

// Bundled at build time, so the app looks the same with no internet.
const font = Albert_Sans({ subsets: ["latin"], weight: "variable", variable: "--font", display: "swap" });
const odia = Anek_Odia({ subsets: ["oriya"], weight: "variable", variable: "--odia", display: "swap", preload: false });
const deva = Anek_Devanagari({ subsets: ["devanagari"], weight: "variable", variable: "--deva", display: "swap", preload: false });

export const metadata: Metadata = {
  title: "JeevanVaani",
  description: "Voice-first emergency help for rural India. A demo with made-up data.",
  appleWebApp: { capable: true, title: "JeevanVaani", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/icon-180.png" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#BFE0E4" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${font.variable} ${odia.variable} ${deva.variable}`} suppressHydrationWarning>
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
