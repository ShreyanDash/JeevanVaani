declare global {
  interface Window {
    Capacitor?: { isNativePlatform?: () => boolean };
  }
}

export function isNative(): boolean {
  return typeof window !== "undefined" && !!window.Capacitor?.isNativePlatform?.();
}

/** Asks the engine inside the app. It loads once, on first use, and works without any server. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const { handle } = await import("./local");
  return (await handle(path, body)) as T;
}
