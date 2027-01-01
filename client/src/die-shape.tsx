import type { DiceMark, Die } from "../../src/dice-evaluation";
import type { Copy } from "./copy";

import { dieLabel, fill } from "./copy";

type Tone = "quiet" | "soft" | "solid";
type Size = "lg" | "md" | "sm" | "xs";

export type DieShapeProps = {
  color?: string;
  copy: Copy;
  dropped?: boolean;
  fate?: boolean;
  mark?: DiceMark;
  /** The name of the landed side, read aloud instead of its number. */
  name?: string;
  sides: number;
  size?: Size;
  tone?: Tone;
  /** The text on the shape; defaults to the die's face count, as on a button. */
  value?: number;
};

type Outline = {
  points?: string;
  text: { size: number; y: number };
  ticks?: string;
};

const OUTLINES: Record<number, Outline> = {
  2: {
    text: { size: 13, y: 16 },
    ticks: "M16 5.5a10.5 10.5 0 0 1 0 21a10.5 10.5 0 0 1 0-21",
  },
  4: { points: "16,3 29,26.5 3,26.5", text: { size: 12, y: 19 } },
  6: { text: { size: 14, y: 16.5 } },
  8: { points: "16,2 29.5,16 16,30 2.5,16", text: { size: 13, y: 16.5 } },
  10: { points: "16,2 29.5,12 16,30 2.5,12", text: { size: 12, y: 14.5 } },
  12: {
    points: "16,2.5 29.5,12.5 24.5,28 7.5,28 2.5,12.5",
    text: { size: 13, y: 17 },
  },
  20: { points: "16,2 29,9 29,23 16,30 3,23 3,9", text: { size: 13, y: 16.5 } },
  100: {
    points:
      "16.0,2.0 20.8,2.8 25.0,5.3 28.1,9.0 29.8,13.6 29.8,18.4 28.1,23.0 25.0,26.7 20.8,29.2 16.0,30.0 11.2,29.2 7.0,26.7 3.9,23.0 2.2,18.4 2.2,13.6 3.9,9.0 7.0,5.3 11.2,2.8",
    text: { size: 13, y: 16 },
    ticks:
      "M16.0 6.4L16.0 4.2M21.9 8.4L23.3 6.7M10.1 8.4L8.7 6.7M16.0 25.6L16.0 27.8M21.9 23.6L23.3 25.3M10.1 23.6L8.7 25.3",
  },
};

const FALLBACK = OUTLINES[20] as Outline;

const SIZES: Record<Size, string> = { lg: "h-9", md: "h-8", sm: "h-7", xs: "h-6" };

const TONES: Record<Tone, { shape: string; text: string; tick: string }> = {
  quiet: {
    shape: "fill-bg-tertiary stroke-foreground-muted",
    text: "fill-foreground",
    tick: "stroke-foreground-muted",
  },
  soft: {
    shape: "fill-primary-light stroke-primary",
    text: "fill-primary-strong",
    tick: "stroke-primary",
  },
  solid: {
    shape: "fill-primary stroke-primary",
    text: "fill-white",
    tick: "stroke-white/70",
  },
};

const MARK_LABEL: Record<DiceMark, keyof Copy> = {
  critical: "dieCrit",
  botch: "dieBotch",
  failure: "dieFailure",
  match: "dieMatch",
  success: "dieSuccess",
};

const OUTLINE_STROKE = "stroke-[2.5] [stroke-linejoin:round]";

function Silhouette({ className, sides }: { className: string; sides: number }) {
  if (sides === 6) {
    return <rect className={className} height="26" rx="6" width="26" x="3" y="3" />;
  }
  if (sides === 2) return <circle className={className} cx="16" cy="16" r="14" />;
  return <polygon className={className} points={(OUTLINES[sides] ?? FALLBACK).points} />;
}

function diePresentation({
  copy,
  dropped,
  fate,
  mark,
  name: side,
  sides,
  tone,
  value,
}: DieShapeProps) {
  const shown = fate ? String(value ?? 0).replace("-", "−") : String(value ?? sides);
  const name = fate ? dieLabel(copy, 0).replace("0", "F") : dieLabel(copy, sides);
  const marker = mark === undefined ? "" : " (" + copy[MARK_LABEL[mark]] + ")";
  const label = name + ": " + (side ?? shown) + marker;
  const colours =
    TONES[
      mark === "success" || mark === "critical" || mark === "match" ? "soft" : (tone ?? "solid")
    ];
  const stroke =
    mark === "failure" || mark === "botch" ? "fill-bg-tertiary stroke-danger-text" : colours.shape;
  const silhouetteSides = fate ? 6 : sides;
  const outline = OUTLINES[silhouetteSides] ?? FALLBACK;
  return {
    label: dropped ? fill(copy.droppedDie, { die: label }) : label,
    fontSize:
      shown.length > 2 ? Math.min(outline.text.size - 2.5, 40 / shown.length) : outline.text.size,
    shown,
    colours,
    stroke,
    silhouetteSides,
    outline,
  };
}

/**
 * A die's face count and value on its own flat silhouette, in the colours of
 * the theme. The name read aloud is "d20: 2"; only the number is drawn.
 */
export function DieShape({ dropped = false, size = "md", ...die }: DieShapeProps) {
  const { colours, fontSize, label, outline, shown, silhouetteSides, stroke } = diePresentation({
    ...die,
    dropped,
  });
  const { y } = outline.text;
  const ink = die.color === undefined ? undefined : "white";
  return (
    <svg
      aria-label={label}
      className={`${SIZES[size]} aspect-square shrink-0 data-dropped:opacity-60`}
      data-dropped={dropped ? "" : undefined}
      style={{ color: die.color }}
      role="img"
      viewBox="0 0 32 32"
    >
      <Silhouette
        className={`${stroke} ${OUTLINE_STROKE} ${die.color ? "fill-current!" : ""}`}
        sides={silhouetteSides}
      />
      {outline.ticks !== undefined && (
        <path
          className={`${colours.tick} fill-none stroke-[1.5]`}
          style={{ stroke: ink }}
          d={outline.ticks}
          strokeLinecap="round"
        />
      )}
      <text
        className={`${colours.text} font-bold tabular-nums`}
        style={{ fill: ink }}
        dy="0.35em"
        fontSize={fontSize}
        textAnchor="middle"
        x="16"
        y={y}
      >
        {shown}
      </text>
      {dropped && (
        <path className="stroke-foreground stroke-2" d={`M7 ${y}h18`} strokeLinecap="round" />
      )}
    </svg>
  );
}

/** A landed die in a roll, followed by the name of its side when the notation gave it one. */
export function RolledDie({
  die: { fate, mark, name, sides, value },
  ...shape
}: Pick<DieShapeProps, "color" | "copy" | "dropped" | "tone"> & { die: Die }) {
  const landed = <DieShape {...shape} {...{ fate, mark, name, sides, value }} size="xs" />;
  if (name === undefined) return landed;
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {landed}
      <span
        aria-hidden="true"
        className={`text-sm font-semibold ${shape.dropped ? "line-through opacity-60" : ""}`}
      >
        {name}
      </span>
    </span>
  );
}
