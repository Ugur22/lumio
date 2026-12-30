import { useState, type CSSProperties } from "react";

interface Scene {
  name: string;
  lines: string[];
  washes: { d: string; color: string; opacity: number }[];
}

const circle = (x: number, y: number, r: number) => `M${x - r} ${y} a${r} ${r} 0 1 1 ${2 * r} 0 a${r} ${r} 0 1 1 ${-2 * r} 0`;
const SUN = "var(--caution)";
const INK = "var(--accent)";
const RIDGE = "M-4 86 L28 52 L46 71 L62 57 L84 77 L98 66 L124 88";
const HILL = "M-4 94 Q36 76 70 90 T124 86";
const ROCK = "M-4 102 Q30 84 62 89 T124 100";
const TOWER = "M54 88 L57 54 H67 L70 90";
const HULL = "M54 78 H84 L78 86 H60 Z";
const SAIL = "M69 78 V43 L85 75 Z";

// Everything that matters sits in the middle, because each picture shape crops a different part of the square.
const SCENES: Scene[] = [
  {
    name: "mountains",
    lines: [RIDGE, HILL, circle(74, 44, 8)],
    washes: [
      { d: circle(74, 44, 8), color: SUN, opacity: 0.55 },
      { d: `${RIDGE} V124 H-4 Z`, color: INK, opacity: 0.22 },
      { d: `${HILL} V124 H-4 Z`, color: INK, opacity: 0.4 },
    ],
  },
  {
    name: "boat",
    lines: ["M-4 72 H124", SAIL, HULL, "M30 92 q6 -4 12 0 t12 0 t12 0", "M58 101 q6 -4 12 0 t12 0"],
    washes: [
      { d: circle(44, 56, 9), color: SUN, opacity: 0.55 },
      { d: "M-4 72 H124 V124 H-4 Z", color: INK, opacity: 0.25 },
      { d: `${SAIL} ${HULL}`, color: INK, opacity: 0.5 },
    ],
  },
  {
    name: "lighthouse",
    lines: [ROCK, TOWER, "M55 54 H69 M58 54 V45 H66 V54 M56 45 L62 38 L68 45 Z", "M56 66 H68 M55 77 H69"],
    washes: [
      { d: "M66 49 L124 32 V66 Z M58 49 L-4 32 V66 Z", color: SUN, opacity: 0.35 },
      { d: `${TOWER} Z M56 45 L62 38 L68 45 Z`, color: INK, opacity: 0.3 },
      { d: `${ROCK} V124 H-4 Z`, color: INK, opacity: 0.42 },
    ],
  },
];

const LINE_START = 0.15;
const LINE_STAGGER = 0.32;
const WASH_STAGGER = 0.38;

const after = (seconds: number) => ({ animationDelay: `${seconds.toFixed(2)}s` }) as CSSProperties;

// Stands in for a picture that is being made: sketched in pencil, washed with colour, then on to the next scene.
// The timing lives in index.css; with reduced motion the first scene is simply there, finished.
export function DrawingScene({ stroke }: { stroke: number }) {
  const [turn, setTurn] = useState(0);
  const scene = SCENES[turn % SCENES.length]!;
  // Washes begin right as the final stroke nears completion, keeping each scene's cadence balanced.
  const washStart = LINE_START + Math.max(0, scene.lines.length - 1) * LINE_STAGGER + 1.15;
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 72% 24%, color-mix(in srgb, var(--caution) 10%, transparent), transparent 56%), radial-gradient(circle at 24% 88%, color-mix(in srgb, var(--accent) 9%, transparent), transparent 58%)",
        }}
      />
      <svg viewBox="0 4 120 120" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        <g key={turn} data-scene={scene.name} className="scene" onAnimationEnd={(e) => e.target === e.currentTarget && setTurn(turn + 1)}>
          {scene.washes.map(({ d, color, opacity }, i) => (
            <g key={d} opacity={opacity}>
              <path d={d} fill={color} className="scene-wash" style={after(washStart + i * WASH_STAGGER)} />
            </g>
          ))}
          {scene.lines.map((d, i) => (
            <path key={d} d={d} pathLength={1} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
              className="scene-line" style={after(LINE_START + i * LINE_STAGGER)} />
          ))}
        </g>
      </svg>
    </div>
  );
}
