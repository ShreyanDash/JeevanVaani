export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour12: false });
export const dateTime = (iso: string) => `${new Date(iso).toLocaleDateString("en-CA")} ${clock(iso)}`;
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(1)}%`);
export const words = (v: string | null | undefined) => (v || "").replace(/_/g, " ");
export const sentence = (v: string | null | undefined) => {
  const s = words(v);
  return s ? s[0].toUpperCase() + s.slice(1) : "";
};
export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}
export const SAFETY =
  "Dispatcher copilot, not an AI doctor. The system extracts, prioritises and reads approved first-aid scripts. A human makes every final decision.";
