"use client";
import { useEffect } from "react";
import { isNative } from "@/lib/api";
import { applyTheme, savedTheme } from "@/lib/theme";

/** Runs once per start: sets the theme on the phone's bars, and lets the website be installed and opened without internet. The Android app already has its files inside. */
export function Offline() {
  useEffect(() => {
    applyTheme(savedTheme());
    if (process.env.NODE_ENV === "production" && !isNative() && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined); // it still works online
  }, []);
  return null;
}
