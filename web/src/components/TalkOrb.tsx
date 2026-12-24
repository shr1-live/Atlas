import { useEffect, useRef, useState } from "react";
import { startOrb, type Mood } from "./orb";

const RINGS = [34, 48, 62, 76, 90];

/** One closed contour line: a circle with a slow wobble, a little different for each ring. `push` is how loud it is. */
function ring(r: number, i: number, t = 0, push = 0): string {
  const p: string[] = [];
  const size = r * (1 + push * (0.05 + i * 0.012));
  for (let a = 0; a < 360; a += 6) {
    const x = (a * Math.PI) / 180;
    const w = size * (1 + (0.055 + push * 0.09) * Math.sin(3 * x + i * 0.9 + t) + (0.035 + push * 0.05) * Math.sin(5 * x - i * 1.3 - t * 1.4));
    p.push(`${(w * Math.cos(x)).toFixed(1)} ${(w * Math.sin(x)).toFixed(1)}`);
  }
  return `M${p.join("L")}Z`;
}

/** The turning rings with the voice in them. Where the browser cannot draw it, the older rings: they follow the voice too. */
export function TalkOrb({ level, big, mood = "calm" }: { level: () => number; big: boolean; mood?: Mood }) {
  const box = useRef<HTMLSpanElement>(null);
  const get = useRef({ level, mood });
  get.current = { level, mood };
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    if (plain || !box.current) return;
    const canvas = document.createElement("canvas"); // a new one for each start: the old one gives its graphics memory back
    box.current.append(canvas);
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || typeof requestAnimationFrame !== "function";
    let stop: (() => void) | null = null;
    try {
      stop = startOrb(canvas, () => get.current.level(), () => get.current.mood, still, () => setPlain(true));
    } catch {
      /* a broken graphics driver: the rings then */
    }
    if (!stop) setPlain(true);
    return () => {
      stop?.();
      canvas.remove();
    };
  }, [plain, big]);
  if (plain) return <Rings level={level} big={big} />;
  return <span ref={box} className="talk-orb talk-globe" aria-hidden="true" />;
}

function Rings({ level, big }: { level: () => number; big: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const get = useRef(level);
  get.current = level;
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || typeof requestAnimationFrame !== "function") return;
    const paths = [...(svg.current?.querySelectorAll("path") ?? [])];
    const past: number[] = [];
    let smooth = 0;
    let frame = 0;
    let id = requestAnimationFrame(function draw(now) {
      id = requestAnimationFrame(draw);
      const v = get.current();
      smooth += (v - smooth) * (v > smooth ? 0.5 : 0.12); // up fast, down slowly
      past.unshift(smooth);
      past.length = Math.min(past.length, 40);
      const live = smooth > 0.012;
      svg.current?.classList.toggle("is-live", live);
      if (!live && frame++ % 2) return; // half the work while it is quiet
      // The outer lines come a moment later, so a word runs outwards like a wave
      paths.forEach((p, i) => p.setAttribute("d", ring(RINGS[i], i, now / 1400, past[Math.min(past.length - 1, i * 3)] ?? 0)));
      svg.current?.querySelector("circle")?.setAttribute("r", (15 + smooth * 7).toFixed(1));
    });
    return () => cancelAnimationFrame(id);
  }, [big]);
  return (
    <svg ref={svg} className="talk-orb" viewBox="-116 -116 232 232" aria-hidden="true">
      {RINGS.map((r, i) => (
        <path key={r} d={ring(r, i)} />
      ))}
      <circle r="15" />
    </svg>
  );
}
