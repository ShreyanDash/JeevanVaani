import type { Config } from "tailwindcss";

/** The values are in globals.css, once for the light theme and once for the dark one. */
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;
const level = (base: string, name: string) => ({ DEFAULT: base, soft: v(`${name}-soft`), ink: v(`${name}-ink`) });

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: v("bg"),
        surface: v("surface"),
        raised: v("raised"),
        border: { DEFAULT: v("border"), strong: v("border-strong") },
        text: v("text"),
        muted: v("muted"),
        // Writing on an accent or on a level colour: the same in both themes only for the levels.
        "on-accent": v("on-accent"),
        ink: "#3A1708",
        red: level("#B3263A", "red"),
        amber: level("#F3A45C", "amber"),
        green: level("#2A7A5E", "green"),
        accent: { DEFAULT: "rgb(var(--accent) / <alpha-value>)", soft: "rgb(var(--accent-soft) / <alpha-value>)" },
      },
      borderRadius: { card: "30px", sheet: "38px" },
      boxShadow: { card: "0 2px 12px rgba(0,0,0,.06)", lift: "0 8px 28px rgba(0,0,0,.3)" },
      fontFamily: { sans: ["var(--font)", "var(--odia)", "var(--deva)", "system-ui", "sans-serif"] },
      fontWeight: { bold: "600", extrabold: "700" },
      fontSize: {
        label: ["13px", "18px"],
        meta: ["14px", "20px"],
        base: ["15px", "22px"],
        lg: ["17px", "24px"],
        title: ["22px", "28px"],
        display: ["38px", "42px"],
      },
    },
  },
  plugins: [],
};
export default config;
