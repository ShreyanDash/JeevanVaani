import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.jeevanvaani.app",
  appName: "JeevanVaani",
  webDir: "out",
  backgroundColor: "#0B0D0C",
  plugins: { SystemBars: { style: "DARK" } },
  android: { backgroundColor: "#0B0D0C" },
};
export default config;
