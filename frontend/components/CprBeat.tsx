"use client";
import { useEffect, useRef, useState } from "react";
import { HeartPulse } from "lucide-react";
import { ICON } from "@/components/ui";

/** Inside the usual 100 to 120 pushes a minute. */
const PER_MINUTE = 110;
const GAP = 60 / PER_MINUTE;

/** A steady beat to push to. Sounds are placed on the audio clock, so a slow phone does not slow the beat. */
export function CprBeat() {
  const [on, setOn] = useState(false);
  const [count, setCount] = useState(0);
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    const ctx = audio.current;
    if (!on || !ctx) return;
    const start = ctx.currentTime + 0.15;
    let placed = 0;
    const timer = setInterval(() => {
      while (start + placed * GAP < ctx.currentTime + 0.4) {
        const at = start + placed * GAP;
        const tone = ctx.createOscillator();
        const volume = ctx.createGain();
        tone.frequency.value = 880;
        volume.gain.setValueAtTime(0.5, at);
        volume.gain.exponentialRampToValueAtTime(0.001, at + 0.09);
        tone.connect(volume).connect(ctx.destination);
        tone.start(at);
        tone.stop(at + 0.1);
        placed++;
      }
      setCount(Math.max(0, Math.floor((ctx.currentTime - start) / GAP) + 1));
    }, 50);
    return () => {
      clearInterval(timer);
      void ctx.close();
      audio.current = null;
    };
  }, [on]);

  const toggle = () => {
    if (!on) {
      audio.current = new AudioContext();
      void audio.current.resume();
      setCount(0);
    }
    setOn(!on);
  };

  return (
    <div className="mt-4 flex items-center gap-4 rounded-card bg-red-soft p-4">
      <div key={count} className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-red text-title font-semibold text-white ${on && count ? "cpr-push" : ""}`}>
        {on && count ? count : <HeartPulse {...ICON} />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-red-ink">{on ? "Push on every beat" : "Push in time with the beat"}</p>
        <button type="button" className="btn btn-sm mt-2 bg-surface text-red-ink" onClick={toggle}>
          {on ? "Stop the beat" : "Start the beat"}
        </button>
      </div>
    </div>
  );
}
