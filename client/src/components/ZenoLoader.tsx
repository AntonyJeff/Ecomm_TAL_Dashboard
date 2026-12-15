import { useEffect, useMemo, useState } from "react";

/**
 * Loading screen starring Zeno, the Netcore mascot. Instead of rotating text,
 * Zeno's mood follows how long the wait has been: cheerful at first, then
 * busy/curious, then impatient, then (if it really drags on) upset. Within each
 * stage the pick is random, so it's not the same sequence every time.
 *
 * The animations are small animated WebPs in /public/zeno (the original 18MB
 * GIFs were shrunk for the web). Only the current one and the next one are
 * fetched, so the wait itself isn't made longer by the mascot.
 */
const SECONDS_PER_MOOD = 4;

const STAGES: { pool: string[]; pick: number }[] = [
  { pool: ["idle", "happy", "very-happy", "wink", "laughing", "love", "starstruck"], pick: 2 }, // 0-8s: cheerful
  { pool: ["surprised", "smug", "mischievous", "confused", "dizzy"], pick: 2 }, //                8-16s: working on it
  { pool: ["bored", "tired", "skeptical", "annoyed"], pick: 2 }, //                              16-24s: impatient
];
const UPSET = ["angry", "sad", "crying"]; //                                                       24s+: upset, then keeps cycling

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The first moods in order; after that the upset ones keep cycling (see nextMood). */
function buildSequence(): string[] {
  return [...STAGES.flatMap((s) => shuffle(s.pool).slice(0, s.pick)), ...shuffle(UPSET)];
}

const src = (mood: string) => `${import.meta.env.BASE_URL}zeno/${mood}.webp`;

export function ZenoLoader({ overlay = false }: { overlay?: boolean }) {
  const sequence = useMemo(buildSequence, []);
  const [step, setStep] = useState(0);

  // Past the scripted moods, keep shuffling through the upset ones (never the same one twice in a row).
  const moodAt = (i: number, prev?: string): string => {
    if (i < sequence.length) return sequence[i];
    const options = UPSET.filter((m) => m !== prev);
    return options[Math.floor(Math.random() * options.length)];
  };
  const [moods, setMoods] = useState<string[]>(() => [moodAt(0), moodAt(1, sequence[0])]);

  useEffect(() => {
    const id = setInterval(() => setStep((s) => s + 1), SECONDS_PER_MOOD * 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (step === 0) return;
    setMoods((m) => {
      const current = m[1] ?? moodAt(step, m[0]);
      return [current, moodAt(step + 1, current)];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const current = moods[0];
  const next = moods[1];

  // Fetch the next mood ahead of time so the swap is instant.
  useEffect(() => {
    if (!next) return;
    const img = new Image();
    img.src = src(next);
  }, [next]);

  return (
    <div className={overlay ? "zeno-loader zeno-loader--overlay" : "zeno-loader"} role="status" aria-live="polite">
      <div className="zeno-stage">
        <img key={step} className="zeno-img" src={src(current)} alt="" width={260} height={260} draggable={false} />
      </div>
      <p className="zeno-caption">Loading your dashboard…</p>
    </div>
  );
}
