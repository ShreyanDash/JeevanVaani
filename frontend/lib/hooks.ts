"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { savedUser } from "./accounts";
import { api } from "./api";
import type { User } from "./types";

/** Read after mount, so the static HTML and the first client render match. */
export function useSession(): { ready: boolean; user: User | null } {
  const [state, set] = useState<{ ready: boolean; user: User | null }>({ ready: false, user: null });
  useEffect(() => set({ ready: true, user: savedUser() }), []);
  return state;
}

export function useQuery(): URLSearchParams | null {
  const [params, set] = useState<URLSearchParams | null>(null);
  useEffect(() => set(new URLSearchParams(window.location.search)), []);
  return params;
}

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  reload: () => Promise<void>;
}

/** Loads a path, keeps the last good answer on errors, and ignores answers that arrive out of order. */
export function useApi<T>(path: string | null, everyMs = 0): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const mine = ++turn.current;
    try {
      const next = await api<T>(path);
      if (mine !== turn.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (mine === turn.current) setError((e as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    if (!everyMs) return;
    const id = setInterval(() => void reload(), everyMs);
    return () => clearInterval(id);
  }, [reload, everyMs]);
  return { data, error, reload };
}

/** Calls back after anything changes on this device, in this screen or another tab. */
export function useLive(onChange: () => void): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let left = false;
    void import("./local/store").then((store) => {
      if (!left) stop = store.onChange(() => handler.current());
    });
    return () => {
      left = true;
      stop?.();
    };
  }, []);
}

/** True once this value has stayed the same for a while. */
export function useSettled(value: string, ms: number): boolean {
  const [settled, set] = useState<string | null>(null);
  useEffect(() => {
    const id = setTimeout(() => set(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled === value;
}

/** Runs an action, showing one error line and blocking double clicks. */
export function useAction(): { busy: boolean; error: string | null; run: (fn: () => Promise<unknown>) => Promise<boolean>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { busy, error, run, clear };
}
