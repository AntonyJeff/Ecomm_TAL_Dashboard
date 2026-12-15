import { useEffect, useRef, useState } from "react";

/**
 * Loading screen starring Zeno, the Netcore mascot. His mood (and the line of
 * text under him) follows how long the wait has been: cheerful at first, then
 * busy, then impatient, then briefly upset - and then he cheers up again and
 * the cycle restarts, so a very long wait never leaves him stuck crying.
 * Within each stage the picks are random, so it's not the same every time.
 *
 * The animations are small animated WebPs in /public/zeno (the original 18MB
 * GIFs were shrunk for the web). Only the current one and the next one are
 * fetched, so the wait itself isn't made longer by the mascot.
 */
const SECONDS_PER_MOOD = 4;

type Stage = { pool: string[]; pick: number; texts: string[] };

const STAGES: Stage[] = [
  {
    // cheerful
    pool: ["idle", "happy", "very-happy", "wink", "laughing", "love", "starstruck"],
    pick: 2,
    texts: ["Warming up the engines…", "Waking up the data…", "Fetching your accounts…", "Getting things ready…"],
  },
  {
    // busy
    pool: ["surprised", "smug", "mischievous", "confused", "dizzy"],
    pick: 2,
    texts: [
      "Crunching the numbers…",
      "Pondering the engagement signals…",
      "Untangling touchpoints…",
      "Noodling on the scores…",
      "Spelunking through the data…",
      "Percolating…",
    ],
  },
  {
    // impatient
    pool: ["bored", "tired", "skeptical", "annoyed"],
    pick: 2,
    texts: ["Still cogitating…", "Big data takes a moment…", "Bear with me…", "Simmering…", "Almost there…"],
  },
  {
    // briefly upset - then it loops back to cheerful
    pool: ["angry", "sad", "crying"],
    pick: 1,
    texts: ["Come on, servers…", "Just a little longer…", "Hanging in there…"],
  },
];

type Item = { mood: string; text: string };

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const choice = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

/** Hands out one mood at a time, forever: a full cheerful->busy->impatient->upset cycle, then another. */
function createSequencer() {
  let queue: Item[] = [];
  let last: Item | null = null;
  const refill = () => {
    queue = STAGES.flatMap((stage) =>
      shuffle(stage.pool)
        .slice(0, stage.pick)
        .map((mood) => ({ mood, text: choice(stage.texts) }))
    );
    // Don't open a new cycle with the mood or line we just showed.
    if (last && queue[0].mood === last.mood) queue.push(queue.shift()!);
  };
  return (first = false): Item => {
    if (queue.length === 0) refill();
    const item = queue.shift()!;
    if (first) item.text = "Loading your dashboard…";
    last = item;
    return item;
  };
}

const src = (mood: string) => `${import.meta.env.BASE_URL}zeno/${mood}.webp`;

export function ZenoLoader({ overlay = false }: { overlay?: boolean }) {
  const itemsRef = useRef<{ current: Item; next: Item } | null>(null);
  const takeRef = useRef<ReturnType<typeof createSequencer> | null>(null);
  if (!itemsRef.current) {
    takeRef.current = createSequencer();
    itemsRef.current = { current: takeRef.current(true), next: takeRef.current() };
  }
  const [step, setStep] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      const s = itemsRef.current!;
      itemsRef.current = { current: s.next, next: takeRef.current!() };
      setStep((n) => n + 1);
    }, SECONDS_PER_MOOD * 1000);
    return () => clearInterval(id);
  }, []);

  const { current, next } = itemsRef.current;

  // Fetch the next mood ahead of time so the swap is instant.
  useEffect(() => {
    const img = new Image();
    img.src = src(next.mood);
  }, [next.mood]);

  return (
    <div className={overlay ? "zeno-loader zeno-loader--overlay" : "zeno-loader"} role="status" aria-live="polite">
      <div className="zeno-stage">
        <img key={step} className="zeno-img" src={src(current.mood)} alt="" width={260} height={260} draggable={false} />
      </div>
      <p key={`t${step}`} className="zeno-caption">
        {current.text}
      </p>
    </div>
  );
}
