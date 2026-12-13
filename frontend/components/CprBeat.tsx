"use client";
import { useEffect, useRef, useState } from "react";
import { HeartPulse } from "lucide-react";
import { ICON } from "@/components/ui";

/** Inside the usual 100 to 120 pushes a minute. */
const PER_MINUTE = 110;
const GAP = 60 / PER_MINUTE;

/** A steady beat to push to. Sounds are placed on the audio clock, so a slow phone does not slow the beat. */
function useBeat() {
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

  return { on, count, toggle };
}

/** In the advice list of the first aid page. */
export function CprBeat() {
  const { on, count, toggle } = useBeat();
  return (
    <div className="mt-4 flex items-center gap-4 rounded-card bg-red-soft p-4">
      <div key={count} className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-red text-title font-bold text-white ${on && count ? "cpr-push" : ""}`}>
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

/** On a call the sun itself is the beat: it grows with every push and counts them. */
export function SunBeat() {
  const { on, count, toggle } = useBeat();
  const beat = on && count ? "cpr-push" : "";
  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-[196px] w-[196px] items-center justify-center">
        <span key={`a${count}`} aria-hidden className={`absolute inset-0 rounded-full bg-[#FFE3C2]/15 ${beat}`} />
        <span key={`b${count}`} aria-hidden className={`absolute inset-[17px] rounded-full bg-[#FFE3C2]/25 ${beat}`} />
        <span key={`c${count}`} aria-hidden className={`absolute inset-[34px] rounded-full bg-[#FFE9CF] ${beat}`} />
        <button type="button" className="relative flex h-[128px] w-[128px] flex-col items-center justify-center rounded-full text-[#8E1730]" aria-label={on ? "Stop the beat" : "Start the beat for pushing on the chest"} onClick={toggle}>
          {on ? (
            <>
              <span className="text-[56px] font-bold leading-none tracking-tight">{count || 1}</span>
              <span className="font-bold">Push</span>
            </>
          ) : (
            <span className="text-lg font-bold leading-tight">
              Start
              <br />
              the beat
            </span>
          )}
        </button>
      </div>
      <p className="mt-1 text-center font-medium">{on ? "Push when the sun grows. Press to stop." : "It beats and counts, so you can push in time."}</p>
    </div>
  );
}
