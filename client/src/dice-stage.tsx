import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import type { Roll } from "./bootstrap";
import type { Copy } from "./copy";
import type { DiceThrow } from "./dice-scene";
import type { RollRefusal, Rolls } from "./rolls";

import { canAnimate, type RollResult, rollResult } from "../../src/dice-notation";
import { dieLabel, fill } from "./copy";
import { DICE_AREA_CLASS } from "./dice-area";
import { notationMessage, modifierLabel } from "./dice-labels";
import { dropDice3d, isDice3dDown } from "./dice-stage-fallback";
import { DieShape } from "./die-shape";
import { Icon } from "./icons";

// WARNING: A throw that never reports back must still reveal its result.
const GIVE_UP_MS = 12_000;
const GAP = 8;
const TOAST_HEIGHT = 36;
const ROW_MIN_WIDTH = 160;
const WIDE_BOARD_WIDTH = 1024;
const NAME_MIN_WIDTH = 56;
const NAME_CLASS = "min-w-0 shrink truncate text-xs font-medium text-foreground-secondary";
const RESTING_AFTER_MS = 4000;
const SHOWN_FOR_MS = 60_000;

type DiceStageProps = { copy: Copy; editorLayer: HTMLElement; rolls: Rolls };

const prefersStill = () => globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Overflow = "both" | "end" | "none" | "start";

function overflowOf(row: HTMLElement): Overflow {
  const hidden = row.scrollWidth - row.clientWidth;
  if (hidden < 1) return "none";
  const before = row.scrollLeft > 1;
  const after = row.scrollLeft < hidden - 1;
  if (before && after) return "both";
  return before ? "start" : "end";
}

const FADES: Record<Overflow, string> = {
  both: "mask-[linear-gradient(to_right,transparent,black_1rem,black_calc(100%-1rem),transparent)]",
  end: "mask-[linear-gradient(to_right,black_calc(100%-1rem),transparent)]",
  none: "",
  start: "mask-[linear-gradient(to_right,transparent,black_1rem)]",
};

type Place = {
  alignment: "below" | "beside" | "center";
  below: number;
  left: number;
  top: number;
  width: number;
};

const boxOf = (selector: string): DOMRect | null => {
  return (
    [...document.querySelectorAll(selector)]
      .map((element) => element.getBoundingClientRect())
      .find((box) => box.width > 0) ?? null
  );
};

function placeToast(height: number): Place {
  const zone = boxOf(".tlui-menu-zone") ?? new DOMRect();
  const button = boxOf("[data-testid='main-menu.button']") ?? zone;
  const publicControls = boxOf("[data-public-board-controls]");
  const sharing = boxOf("[data-board-sharing]");
  const viewportWidth = document.documentElement.clientWidth;
  const sideRight = Math.min(
    viewportWidth,
    ...[...document.querySelectorAll(".tlui-layout__top__right > *")]
      .map((element) => element.getBoundingClientRect())
      .filter((box) => box.width > 0)
      .map((box) => box.left),
  );
  const right = Math.min(sideRight, publicControls?.left ?? sideRight, sharing?.left ?? sideRight);
  const center = viewportWidth / 2;
  const centeredWidth = 2 * (Math.min(center - zone.right, right - center) - GAP);
  const centered = viewportWidth >= WIDE_BOARD_WIDTH && centeredWidth >= ROW_MIN_WIDTH;
  const besideWidth = right - zone.right - 2 * GAP;
  const beside = besideWidth >= ROW_MIN_WIDTH;
  const rowBottom = Math.max(zone.bottom, publicControls?.bottom ?? 0, sharing?.bottom ?? 0);
  const top = beside ? button.top + (button.height - height) / 2 : rowBottom + GAP;
  return {
    alignment: centered ? "center" : beside ? "beside" : "below",
    below: Math.max(rowBottom, top + height),
    left: centered ? center : beside ? zone.right + GAP : GAP,
    top: Math.round(top),
    width: centered ? centeredWidth : beside ? besideWidth : sideRight - 2 * GAP,
  };
}

const samePlace = (a: Place | null, b: Place) =>
  a !== null &&
  a.alignment === b.alignment &&
  a.left === b.left &&
  a.top === b.top &&
  a.width === b.width &&
  a.below === b.below;

const dropFrom = (place: Place): Keyframe[] => [
  { opacity: 0, transform: `translateY(${-Math.ceil(place.top + 24)}px)` },
  { opacity: 1, transform: "none" },
];

// WARNING: Measure dice and total independently of the name to avoid oscillating toast widths.
function nameFits(toast: HTMLElement, dice: HTMLElement, sum: HTMLElement | null, width: number) {
  const style = getComputedStyle(toast);
  const chrome = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
    .map((side) => Number.parseFloat(style[side as "paddingLeft"]))
    .reduce((all, one) => all + one, 0);
  const probe = document.createElement("span");
  probe.className = `${NAME_CLASS} invisible absolute`;
  probe.textContent = toast.dataset.roller ?? "";
  toast.append(probe);
  const name = probe.scrollWidth;
  probe.remove();
  const room = width - chrome - dice.scrollWidth - (sum === null ? 0 : sum.offsetWidth + GAP) - GAP;
  return room >= Math.min(name, NAME_MIN_WIDTH);
}

function needsTotal(dice: Roll["dice"], result: RollResult, modifier: number | null) {
  return (
    dice.length !== 1 ||
    modifier !== null ||
    result.kept[0] === false ||
    result.total !== dice[0]?.value
  );
}

function ResultToast({
  copy,
  onClose,
  onPlace,
  result,
  roll,
  settled,
  stackIndex,
}: {
  copy: Copy;
  onClose: () => void;
  onPlace: (below: number) => void;
  result: RollResult;
  roll: Roll;
  settled: boolean;
  stackIndex: number;
}) {
  const toast = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLSpanElement>(null);
  const sum = useRef<HTMLSpanElement>(null);
  const [named, setNamed] = useState(false);
  const exiting = useRef<Animation | null>(null);
  const lastPlace = useRef<Place | null>(null);
  const [overflow, setOverflow] = useState<Overflow>("none");
  const [place, setPlace] = useState<Place | null>(null);
  const [restedRoll, setRestedRoll] = useState<Roll | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const placed = place !== null;
  const resting = restedRoll === roll;
  const shown = settled || gaveUp;
  const modifier = result.notation?.modifier ?? null;

  useEffect(() => {
    if (shown) return;
    const timer = setTimeout(() => setGaveUp(true), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    exiting.current?.cancel();
    exiting.current = null;
    if (!shown || lastPlace.current === null) return;
    const timer = setTimeout(() => setRestedRoll(roll), RESTING_AFTER_MS);
    if (!prefersStill()) {
      toast.current?.animate(dropFrom(lastPlace.current), {
        duration: 180,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      });
    }
    return () => clearTimeout(timer);
  }, [roll, shown, placed]);

  useLayoutEffect(() => {
    const element = toast.current;
    const dice = row.current;
    if (element === null || dice === null) return;
    const measure = () => {
      const next = placeToast(element.offsetHeight);
      if (!samePlace(lastPlace.current, next)) {
        lastPlace.current = next;
        setPlace(next);
        onPlace(next.below);
      }
      setNamed(nameFits(element, dice, sum.current, next.width));
      setOverflow(overflowOf(dice));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(dice);
    for (const zone of document.querySelectorAll(
      ".tlui-menu-zone, .tlui-layout__top__right, [data-public-board-controls], [data-board-sharing]",
    )) {
      resized.observe(zone);
    }
    globalThis.addEventListener("resize", measure);
    return () => {
      resized.disconnect();
      globalThis.removeEventListener("resize", measure);
    };
  }, [onPlace, roll]);

  const close = () => {
    if (exiting.current !== null) return;
    if (toast.current === null || place === null || prefersStill()) {
      onClose();
      return;
    }
    const exit = toast.current.animate(dropFrom(place).toReversed(), {
      duration: 140,
      easing: "cubic-bezier(0.55, 0, 1, 0.45)",
      fill: "forwards",
    });
    exiting.current = exit;
    void exit.finished.then(
      () => exiting.current === exit && onClose(),
      () => null,
    );
  };

  const expire = useEffectEvent(close);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(expire, SHOWN_FOR_MS);
    return () => clearTimeout(timer);
  }, [roll, shown]);

  return (
    <button
      aria-label={copy.close}
      className={`group fixed z-60 flex h-9 items-center rounded-xl border border-border/60 bg-bg-secondary/90 px-2.5 text-foreground shadow-toast backdrop-blur-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus ${shown && placed ? "" : "invisible"}`}
      data-dice-toast={place?.alignment ?? "beside"}
      data-resting={resting ? "" : undefined}
      data-roller={roll.name}
      onClick={close}
      ref={toast}
      style={{
        left: place?.left ?? 0,
        maxWidth: place?.width,
        top: `calc(max(${place?.top ?? 0}px, env(safe-area-inset-top)) + ${stackIndex * (TOAST_HEIGHT + GAP)}px)`,
        translate: place?.alignment === "center" ? "-50%" : undefined,
        width: place?.alignment === "center" ? "max-content" : undefined,
      }}
      type="button"
    >
      <span className="flex min-w-0 items-center gap-2 transition-opacity duration-700 group-data-resting:opacity-70 motion-reduce:transition-none">
        {named && <span className={NAME_CLASS}>{roll.name}</span>}
        <span
          className={`flex min-w-0 gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] ${FADES[overflow]}`}
          onScroll={(event) => setOverflow(overflowOf(event.currentTarget))}
          ref={row}
        >
          {roll.dice.map((die, index) => (
            <DieShape
              color={roll.color}
              copy={copy}
              dropped={!result.kept[index]}
              fate={die.fate}
              key={index}
              mark={die.mark}
              sides={die.sides}
              size="xs"
              tone="soft"
              value={die.value}
            />
          ))}
        </span>
        {needsTotal(roll.dice, result, modifier) && (
          <span
            className="shrink-0 border-l border-border pl-2 text-base leading-none font-bold tabular-nums"
            ref={sum}
          >
            {modifier !== null && (
              <span className="mr-1 text-xs font-normal">{modifierLabel(modifier)} =</span>
            )}
            {result.total}
          </span>
        )}
      </span>
    </button>
  );
}

export function DiceStage({ copy, editorLayer, rolls }: DiceStageProps) {
  const host = useRef<HTMLDivElement>(null);
  const trash = useRef<HTMLDivElement>(null);
  const thrown = useRef<Promise<DiceThrow> | null>(null);
  const setHost = useCallback((element: HTMLDivElement | null) => {
    if (host.current === element) return;
    host.current = element;
    const previous = thrown.current;
    thrown.current = null;
    void previous?.then(
      (dice) => dice.dispose(),
      () => null,
    );
  }, []);
  const [settled, setSettled] = useState<Set<number>>(() => new Set());
  const [rowBottom, setRowBottom] = useState<number | null>(null);
  const [refusal, setRefusal] = useState<RollRefusal | null>(null);
  const [failed, setFailed] = useState(false);
  const still = useMemo(() => prefersStill(), []);
  const history = rolls.tray;
  const showTray =
    !still &&
    !failed &&
    !isDice3dDown() &&
    history !== null &&
    (history.base.dice.length > 0 || history.events.some(canAnimate));
  const { roll: onRoll } = rolls;

  useEffect(() => {
    const element = host.current;
    const zone = trash.current;
    if (!showTray || element === null || zone === null) return;
    const fail = (error: unknown) => {
      if (host.current !== element) return;
      dropDice3d(error);
      setFailed(true);
    };
    const finish = (id: number) => {
      if (host.current !== element) return;
      setSettled((previous) => new Set([...previous, id].slice(-50)));
    };
    thrown.current ??= import("./dice-scene").then(({ createDiceThrow }) =>
      createDiceThrow(element, zone, fail),
    );
    void thrown.current
      .then((dice) => {
        if (host.current !== element || !history) return;
        dice.sync(history, {
          settled: finish,
          receipts: rolls.log,
          failedId: rolls.failure?.id,
          nameDie: (sides) => fill(copy.rollDieAgain, { die: dieLabel(copy, sides) }),
          reroll: async (source, sides, aspect, launch) => {
            setRefusal(null);
            const reason = await onRoll({ aspect, dice: [sides], launch, rerollOf: source });
            if (reason !== null && host.current === element) setRefusal(reason);
            return reason === null;
          },
        });
      })
      .catch(fail);
  }, [copy, history, onRoll, rolls.log, rolls.failure, showTray]);

  return (
    <>
      {showTray &&
        createPortal(
          <div
            className={DICE_AREA_CLASS}
            ref={setHost}
            style={rowBottom === null ? undefined : { top: rowBottom + GAP }}
          >
            <div
              className="fixed right-(--board-right) -z-1 hidden h-24 items-center gap-1.5 rounded-xl border-2 border-dashed border-foreground-muted/45 px-3 text-sm font-medium whitespace-nowrap text-foreground-muted opacity-60 select-none data-held:flex data-over:border-foreground data-over:text-transparent data-over:opacity-75"
              data-dice-trash=""
              ref={trash}
              style={rowBottom === null ? undefined : { top: rowBottom + GAP }}
            >
              <Icon name="Trash" className="size-5 text-foreground-muted" />
              {copy.dropDie}
            </div>
          </div>,
          editorLayer,
        )}
      {rolls.active.map((roll, index) => (
        <ResultToast
          copy={copy}
          key={roll.id}
          onClose={() => rolls.settle(roll.id)}
          onPlace={setRowBottom}
          result={rollResult(roll)}
          roll={roll}
          settled={!showTray || !canAnimate(roll) || settled.has(roll.id)}
          stackIndex={index}
        />
      ))}
      {(refusal !== null || rolls.failure) && (
        <p
          className="pointer-events-none fixed z-60 rounded-lg bg-bg-secondary px-3 py-1.5 text-sm text-danger-text shadow-toast"
          role="status"
          style={{ left: GAP, top: (rowBottom ?? 48) + GAP }}
        >
          {rolls.failure
            ? rolls.failure.name +
              " · " +
              notationMessage(copy, rolls.failure.error, dieLabel(copy, 6) + "!")
            : refusal === "too-fast"
              ? copy.rollTooFast
              : copy.rollFailed}
        </p>
      )}
    </>
  );
}
