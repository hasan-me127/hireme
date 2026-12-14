import { useEffect, useRef, type CSSProperties } from 'react';
import { soundFor } from '../services/sound';
import './Character.css';

export type Mood = 'idle' | 'looking' | 'scrolling' | 'running' | 'thinking' | 'typing' | 'tired' | 'happy' | 'celebrating';
export const MOODS: Mood[] = ['idle', 'looking', 'scrolling', 'running', 'thinking', 'typing', 'tired', 'happy', 'celebrating'];

const INK = '#141A2A';
const SKIN = '#C98B5F';
const SKIN_FAR = '#A66E45';
const HAIR = '#111624';
const SHIRT = '#E6EDF8';
const SLEEVE = '#FFFFFF';
const SLEEVE_FAR = '#B9C6DD';
const TROUSER = '#16264A';
const TROUSER_FAR = '#0F1B38';
const SHOE = '#0A1124';
const TIE = '#FF7452';
const TIE_KNOT = '#E2583A';
const MOUTH = '#4A1A14';
const TONGUE = '#F08A75';
const DESK = '#DCE8FF';
const DESK_LEG = '#143074';
const CARD_PITCH = 30; // one job card on the big phone, and how far one swipe moves the list
const CARD_MARKS = [TIE, '#4D9FFF', '#FFC857']; // the list repeats every three cards
const PHONE_X = 38; // left edge of the big phone, from the standing hip

// ── The rig ──────────────────────────────────────────────────
// One side-on figure facing right. Every angle is in degrees from
// "hanging straight down", positive towards the front of the body.

const THIGH = 40;
const SHIN = 40;
const UPPER = 33;
const FORE = 30;
const GROUND = 78; // ankle height below the standing hip
const ORIGIN = { x: 132, y: 180 }; // the standing hip, in stage units
const HEAD_OFFSET = { x: 5, y: -30 }; // head centre from the neck
const RAD = Math.PI / 180;
const { sin, cos, abs, max, min, PI } = Math;

type Point = [number, number];
type Arm = { a: Point } | { to: Point };

interface Spec {
  x: number; y: number; lean: number; head: number;
  armN: Arm; armF: Arm;
  legN: Point; legF: Point;
  footN?: number; footF?: number;
  tie?: number; lookX?: number; lookY?: number; blink?: number;
  scroll?: number; // how far the list on the big phone has moved
}

const KEYS = ['x', 'y', 'lean', 'head', 'nU', 'nL', 'fU', 'fL', 'nT', 'nS', 'nF', 'fT', 'fS', 'fF', 'tie', 'lookX', 'lookY', 'blink', 'scroll'] as const;
type Pose = Record<(typeof KEYS)[number], number>;

const turn = (vx: number, vy: number, deg: number): Point => {
  const r = deg * RAD;
  return [vx * cos(r) - vy * sin(r), vx * sin(r) + vy * cos(r)];
};

/** Two-bone reach from a joint to a target. bend +1 pushes the middle joint forward (knees), -1 back (elbows). */
function reach(jx: number, jy: number, tx: number, ty: number, l1: number, l2: number, bend: number): Point {
  const base = Math.atan2(tx - jx, ty - jy);
  const d = min(max(Math.hypot(tx - jx, ty - jy), abs(l1 - l2) + 0.5), l1 + l2 - 0.5);
  const first = base + bend * Math.acos((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d));
  const mx = jx + l1 * sin(first);
  const my = jy + l1 * cos(first);
  const second = Math.atan2(jx + d * sin(base) - mx, jy + d * cos(base) - my);
  return [first / RAD, second / RAD];
}

const hipOf = (s: { x: number; y: number }, near: boolean): Point => [s.x + (near ? 2 : -2), s.y];
const shoulderOf = (s: { x: number; y: number; lean: number }, near: boolean): Point => {
  const [dx, dy] = turn(near ? 0 : 5, -52, s.lean);
  return [s.x + dx, s.y + dy];
};
const headOf = (s: { x: number; y: number; lean: number; head: number }): Point => {
  const [nx, ny] = turn(2, -64, s.lean);
  const [hx, hy] = turn(HEAD_OFFSET.x, HEAD_OFFSET.y, s.head);
  return [s.x + nx + hx, s.y + ny + hy];
};
const kneeOf = (hip: Point, foot: Point): Point => {
  const [thigh] = reach(hip[0], hip[1], foot[0], foot[1], THIGH, SHIN, 1);
  return [hip[0] + THIGH * sin(thigh * RAD), hip[1] + THIGH * cos(thigh * RAD)];
};

function blinkAt(t: number) {
  const u = t % 3.7;
  return u < 0.13 ? sin((PI * u) / 0.13) : 0;
}

function resolve(s: Spec, t: number): Pose {
  const arm = (a: Arm, near: boolean): Point => {
    if ('a' in a) return a.a;
    const [sx, sy] = shoulderOf(s, near);
    return reach(sx, sy, a.to[0], a.to[1], UPPER, FORE, -1);
  };
  const leg = (foot: Point, near: boolean): Point => {
    const [hx, hy] = hipOf(s, near);
    return reach(hx, hy, foot[0], foot[1], THIGH, SHIN, 1);
  };
  const [nU, nL] = arm(s.armN, true);
  const [fU, fL] = arm(s.armF, false);
  const [nT, nS] = leg(s.legN, true);
  const [fT, fS] = leg(s.legF, false);
  return {
    x: s.x, y: s.y, lean: s.lean, head: s.head,
    nU, nL, fU, fL, nT, nS, nF: s.footN ?? 0, fT, fS, fF: s.footF ?? 0,
    tie: s.tie ?? 0, lookX: s.lookX ?? 0, lookY: s.lookY ?? 0, blink: s.blink ?? blinkAt(t), scroll: s.scroll ?? 0,
  };
}

/** One foot of a walk or run: planted for `duty` of the cycle, then lifted and swung forward. */
function step(phase: number, stride: number, lift: number, duty: number): [number, number, number] {
  const u = (((phase / (2 * PI)) % 1) + 1) % 1;
  if (u < duty) return [stride * (1 - (2 * u) / duty), GROUND, 0];
  const k = (u - duty) / (1 - duty);
  const ease = k * k * (3 - 2 * k);
  return [stride * (2 * ease - 1), GROUND - lift * sin(PI * k), 34 * sin(PI * k) * (1 - k)];
}

const SPECS: Record<Mood, (t: number) => Spec> = {
  idle(t) {
    const breath = sin(t * 1.7);
    const u = t % 6.5;
    const glance = u > 4.6 && u < 5.8 ? -2.5 * sin((PI * (u - 4.6)) / 1.2) : 0;
    return {
      x: 0, y: breath * 0.8, lean: 1.5, head: -1 + sin(t * 0.55) * 2,
      armN: { a: [4 + breath, 14 + breath] }, armF: { a: [-9 - breath, 1] },
      legN: [8, GROUND], legF: [-7, GROUND],
      tie: 1.5 * breath, lookX: glance,
    };
  },

  looking(t) {
    const p = t * 5.2;
    const [nx, ny, nf] = step(p, 15, 9, 0.6);
    const [fx, fy, ff] = step(p + PI, 15, 9, 0.6);
    const scan = sin(t * 1.4);
    const swing = (18 * nx) / 15;
    return {
      x: -8, y: -1.5 * abs(sin(p)), lean: 5, head: -2 + 4 * scan,
      armN: { to: [38 + 3 * scan, -62 - 2 * scan] }, armF: { a: [swing - 2, swing + 16] },
      legN: [nx - 6, ny], legF: [fx - 10, fy], footN: nf, footF: ff,
      tie: -4 + 3 * sin(p), lookX: 2.5 * scan,
    };
  },

  // Searching on a big phone: the finger drags the list up one card, lifts, comes back down and drags again.
  scrolling(t) {
    const breath = sin(t * 1.7);
    const u = (t / 1.1) % 1;
    const dragging = u < 0.42;
    const k = dragging ? u / 0.42 : (u - 0.42) / 0.58;
    const ease = k * k * (3 - 2 * k);
    const up = dragging ? ease : 1 - ease; // 0 = finger low on the glass, 1 = one card higher
    const off = dragging ? 0 : sin(PI * k); // finger lifted off the glass on the way back
    return {
      x: PHONE_X - 46, y: breath * 0.7, lean: 8, head: 11 - 4 * up,
      armN: { to: [PHONE_X + 20 - 8 * off, -26 - CARD_PITCH * up] }, armF: { a: [-10 - breath, 2] },
      legN: [PHONE_X - 36, GROUND], legF: [PHONE_X - 54, GROUND], footF: -11 * max(0, sin(t * 5.7)),
      tie: 4 + breath, lookX: 2.5, lookY: 2.5 - 2.5 * up,
      scroll: ((Math.floor(t / 1.1) % CARD_MARKS.length) + (dragging ? ease : 1)) * CARD_PITCH,
    };
  },

  running(t) {
    const p = t * 11.5;
    const [nx, ny, nf] = step(p, 30, 30, 0.36);
    const [fx, fy, ff] = step(p + PI, 30, 30, 0.36);
    const pump = (38 * nx) / 30;
    return {
      x: 0, y: -3 - 6 * cos(2 * p - 5.4), lean: 15, head: 6 + 2 * sin(2 * p),
      armN: { a: [-pump, 82 - pump] }, armF: { a: [pump, 82 + pump] },
      legN: [nx + 2, ny], legF: [fx - 2, fy], footN: nf, footF: ff,
      tie: -52 + 8 * sin(2 * p), lookX: 1,
    };
  },

  thinking(t) {
    const breath = sin(t * 1.5);
    const body = { x: -4, y: breath * 0.7, lean: -3, head: -9 + 1.5 * sin(t * 0.9) };
    const [hx, hy] = headOf(body);
    return {
      ...body,
      armN: { to: [hx + 15, hy + 31] }, armF: { to: [14, -34] },
      legN: [5, GROUND], legF: [-11, GROUND], footN: -12 * max(0, sin(t * 5.5)),
      tie: 2, lookX: 2, lookY: -2.5,
    };
  },

  typing(t) {
    const k = t * 15;
    return {
      x: -14, y: 22, lean: 9, head: 7 + 1.5 * sin(t * 0.8),
      armN: { to: [42, -21 - 2.5 * max(0, sin(k))] }, armF: { to: [33, -21 - 2.5 * max(0, sin(k + 2))] },
      legN: [24, GROUND], legF: [13, GROUND],
      tie: 3, lookX: 1.5, lookY: 2,
    };
  },

  tired(t) {
    const breath = sin(t * 2.8);
    const body = { x: -26, y: 16 + breath * 1.4, lean: 58 + breath * 2.5, head: 42 + breath * 2 };
    const footN: Point = [-12, GROUND];
    const footF: Point = [-34, GROUND];
    const [knx, kny] = kneeOf(hipOf(body, true), footN);
    const [kfx, kfy] = kneeOf(hipOf(body, false), footF);
    return {
      ...body,
      armN: { to: [knx + 2, kny - 5] }, armF: { to: [kfx + 4, kfy - 5] },
      legN: footN, legF: footF,
      tie: 3 * breath, lookY: 1.5, blink: 0,
    };
  },

  happy(t) {
    const p = t * 7.5;
    const hop = abs(sin(p));
    const pump = 9 * sin(2 * p);
    return {
      x: 0, y: 1 - 11 * hop, lean: -4, head: -6,
      armN: { a: [108 + pump, 140 + pump] }, armF: { a: [-24, 40] },
      legN: [8, GROUND - 9 * hop], legF: [-7, GROUND - 9 * hop], footN: 14 * hop, footF: 14 * hop,
      tie: -6 * cos(p), blink: 0,
    };
  },

  celebrating(t) {
    const u = (t / 0.95) % 1;
    const crouch = u < 0.22 ? sin((PI * u) / 0.22) : 0;
    const air = u < 0.22 ? 0 : sin((PI * (u - 0.22)) / 0.78);
    const up = min(1, air * 2.2);
    const mix = (a: number, b: number) => a + (b - a) * up;
    return {
      x: 0, y: 12 * crouch - 46 * air, lean: 8 * crouch - 4 * up, head: 6 * crouch - 8 * up,
      armN: { a: [mix(-30, 118), mix(-8, 142)] }, armF: { a: [mix(-42, 135), mix(-24, 155)] },
      legN: [8 + 10 * up, GROUND - 46 * air * 0.78 - 8 * up], legF: [-7 - 9 * up, GROUND - 46 * air * 0.7 - 4 * up],
      footN: 22 * up, footF: 26 * up,
      tie: u < 0.22 ? 0 : 34 * cos((PI * (u - 0.22)) / 0.78), blink: 0,
    };
  },
};

type Parts = Record<string, SVGGElement>;
const PART_NAMES = ['shadow', 'armFU', 'armFL', 'legFT', 'legFS', 'legFF', 'torso', 'legNT', 'legNS', 'legNF', 'tie', 'head', 'face', 'eyes', 'armNU', 'armNL', 'fx', 'scroll'];

function draw(parts: Parts, p: Pose) {
  const place = (name: string, x: number, y: number, deg: number) =>
    parts[name].setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${deg.toFixed(2)})`);
  const hx = ORIGIN.x + p.x;
  const hy = ORIGIN.y + p.y;
  const onTorso = (vx: number, vy: number): Point => {
    const [dx, dy] = turn(vx, vy, p.lean);
    return [hx + dx, hy + dy];
  };
  const limb = (first: string, second: string, jx: number, jy: number, a1: number, a2: number, length: number): Point => {
    place(first, jx, jy, -a1);
    const mx = jx + length * sin(a1 * RAD);
    const my = jy + length * cos(a1 * RAD);
    place(second, mx, my, -a2);
    return [mx, my];
  };

  place('torso', hx, hy, p.lean);
  const [neckX, neckY] = onTorso(2, -64);
  place('head', neckX, neckY, p.head);
  const [tieX, tieY] = onTorso(13, -60);
  place('tie', tieX, tieY, -p.tie);

  const [nsx, nsy] = onTorso(0, -52);
  const [fsx, fsy] = onTorso(5, -52);
  limb('armNU', 'armNL', nsx, nsy, p.nU, p.nL, UPPER);
  limb('armFU', 'armFL', fsx, fsy, p.fU, p.fL, UPPER);

  const [nkx, nky] = limb('legNT', 'legNS', hx + 2, hy, p.nT, p.nS, THIGH);
  place('legNF', nkx + SHIN * sin(p.nS * RAD), nky + SHIN * cos(p.nS * RAD), p.nF);
  const [fkx, fky] = limb('legFT', 'legFS', hx - 2, hy, p.fT, p.fS, THIGH);
  place('legFF', fkx + SHIN * sin(p.fS * RAD), fky + SHIN * cos(p.fS * RAD), p.fF);

  parts.face.setAttribute('transform', `translate(${p.lookX.toFixed(2)} ${p.lookY.toFixed(2)})`);
  parts.eyes.setAttribute('transform', `translate(0 -1) scale(1 ${(1 - 0.9 * p.blink).toFixed(3)}) translate(0 1)`);
  parts.scroll.setAttribute('transform', `translate(0 ${(-(p.scroll % (CARD_PITCH * CARD_MARKS.length))).toFixed(2)})`);
  const [hcx, hcy] = turn(HEAD_OFFSET.x, HEAD_OFFSET.y, p.head);
  parts.fx.setAttribute('transform', `translate(${(neckX + hcx).toFixed(2)} ${(neckY + hcy).toFixed(2)})`);
  const lift = min(1, max(0, -p.y / 50));
  parts.shadow.setAttribute('transform', `translate(${hx.toFixed(2)} ${ORIGIN.y + GROUND + 7}) scale(${(1 - 0.4 * lift).toFixed(3)} 1)`);
}

/** Runs the figure inside an already rendered svg. Returns the controls the component needs. */
function startRig(svg: SVGSVGElement, first: Mood) {
  const parts: Parts = {};
  for (const name of PART_NAMES) parts[name] = svg.querySelector(`[data-p="${name}"]`) as SVGGElement;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let mood = first;
  let from: Pose | null = null;
  let changedAt = 0;
  let last: Pose | null = null;
  let frame = 0;

  const render = (now: number) => {
    const t = still ? 0.4 : now / 1000;
    let pose = resolve(SPECS[mood](t), t);
    if (from && !still) {
      const k = min(1, (now - changedAt) / 340);
      const ease = k * k * (3 - 2 * k);
      if (k < 1) {
        const blended = {} as Pose;
        for (const key of KEYS) blended[key] = from[key] + (pose[key] - from[key]) * ease;
        pose = blended;
      } else from = null;
    }
    draw(parts, pose);
    last = pose;
    if (!still) frame = requestAnimationFrame(render);
  };
  frame = requestAnimationFrame(render);

  return {
    setMood(next: Mood) {
      if (next === mood) return;
      from = last;
      changedAt = performance.now();
      mood = next;
      if (still) requestAnimationFrame(render);
    },
    stop() { cancelAnimationFrame(frame); },
  };
}

// ── The drawing ──────────────────────────────────────────────

const stroke = (width: number, color = INK) => ({ fill: 'none', stroke: color, strokeWidth: width, strokeLinecap: 'round' as const });

const BROWS: Record<string, [string, string]> = {
  flat: ['M5 -11.5 Q9 -13.5 13 -12', 'M19 -12 Q23 -13.5 27 -11.5'],
  up: ['M5 -14 Q9 -17 13 -15', 'M19 -15 Q23 -17 27 -14'],
  set: ['M5 -14.5 L13 -11', 'M19 -11 L27 -14.5'],
  sad: ['M5 -10 L13 -13', 'M19 -13 L27 -10'],
  cock: ['M5 -11.5 Q9 -13.5 13 -12', 'M19 -15 Q23 -18 27 -14.5'],
};
const BROW_FOR: Record<Mood, string> = {
  idle: 'flat', looking: 'up', scrolling: 'up', running: 'set', thinking: 'cock', typing: 'flat', tired: 'sad', happy: 'up', celebrating: 'up',
};

function Face({ mood }: { mood: Mood }) {
  const [browL, browR] = BROWS[BROW_FOR[mood]];
  const joyful = mood === 'happy' || mood === 'celebrating';
  return (
    <g data-p="face">
      <ellipse cx="2" cy="10" rx="5.5" ry="3.4" fill="#E8795E" opacity=".3" />
      <path d={browL} {...stroke(2.6, HAIR)} />
      <path d={browR} {...stroke(2.6, HAIR)} />
      <g data-p="eyes">
        {joyful && <path d="M5.5 0.5 Q9 -5 12.5 0.5 M19.5 0.5 Q23 -5 26.5 0.5" {...stroke(2.6)} />}
        {mood === 'tired' && (
          <>
            <path d="M5.5 -1.5 Q9 1.8 12.5 -0.5 M19.5 -0.5 Q23 1.8 26.5 -1.5" {...stroke(2.6)} />
            <path d="M6.5 4.5 Q9 6 11.5 5 M20.5 5 Q23 6 25.5 4.5" {...stroke(1.4, SKIN_FAR)} />
          </>
        )}
        {!joyful && mood !== 'tired' && (
          <>
            <ellipse cx="9" cy="-1" rx="3.1" ry="4.3" fill={INK} />
            <ellipse cx="23" cy="-1" rx="3.1" ry="4.3" fill={INK} />
          </>
        )}
      </g>
      {mood === 'idle' && <path d="M10 11 Q17 18 24 11" {...stroke(2.6)} />}
      {mood === 'looking' && <ellipse cx="18" cy="14" rx="2.7" ry="3.1" fill={MOUTH} />}
      {mood === 'running' && <path d="M11 10.5 Q17.5 19.5 24 10.5 Z" fill={MOUTH} />}
      {mood === 'thinking' && <path d="M12 14.5 Q18 15.5 23 11.5" {...stroke(2.6)} />}
      {(mood === 'typing' || mood === 'scrolling') && (
        <>
          <path d="M19.5 13.5 q2.6 5.2 5.2 0 Z" fill={TONGUE} />
          <path d="M11 13.5 H25" {...stroke(2.6)} />
        </>
      )}
      {mood === 'tired' && (
        <>
          <ellipse cx="17" cy="15.5" rx="4.6" ry="5.6" fill={MOUTH} />
          <ellipse cx="17" cy="18.6" rx="3" ry="2.3" fill={TONGUE} />
        </>
      )}
      {mood === 'happy' && <path d="M9 9.5 Q17 21 25 9.5 Z" fill={MOUTH} />}
      {mood === 'celebrating' && (
        <>
          <path d="M8 8 Q17 27 26 8 Z" fill={MOUTH} />
          <path d="M12.5 14.5 Q17 12.5 21.5 14.5 Q17 21.5 12.5 14.5 Z" fill={TONGUE} />
        </>
      )}
    </g>
  );
}

const CONFETTI = [
  [22, '#FFFFFF', 0], [54, TIE, 0.5], [86, '#FFC857', 0.15], [112, '#FFFFFF', 0.8], [150, '#9CC7FF', 0.3],
  [176, TIE, 0.65], [204, '#FFC857', 0.05], [232, '#FFFFFF', 0.45], [258, '#9CC7FF', 0.9], [70, '#9CC7FF', 1.1],
  [190, '#FFFFFF', 1.2], [130, '#FFC857', 0.95],
] as const;

function Arm({ part, sleeve, skin }: { part: string; sleeve: string; skin: string }) {
  return (
    <>
      <g data-p={`${part}U`}>
        <path d={`M0 0 V${UPPER}`} {...stroke(12.5, skin)} />
        <path d="M0 0 V15" {...stroke(16, sleeve)} />
      </g>
      <g data-p={`${part}L`}>
        <path d={`M0 0 V${FORE - 3}`} {...stroke(11.5, skin)} />
        <circle cx="0" cy={FORE} r="7.6" fill={skin} />
        {part === 'armN' && (
          <g data-prop="lens">
            <path d={`M0 ${FORE + 4} V${FORE + 17}`} {...stroke(5, INK)} />
            <circle cx="0" cy={FORE + 32} r="15" fill="#FFFFFF" fillOpacity=".22" stroke="#F2F6FC" strokeWidth="4.5" />
            <path d={`M-7 ${FORE + 26} q5 -6 10 -3`} {...stroke(2.2, '#FFFFFF')} opacity=".8" />
          </g>
        )}
      </g>
    </>
  );
}

function Leg({ part, color }: { part: string; color: string }) {
  return (
    <>
      <g data-p={`${part}T`}><path d={`M0 0 V${THIGH}`} {...stroke(18, color)} /></g>
      <g data-p={`${part}S`}><path d={`M0 0 V${SHIN - 2}`} {...stroke(15.5, color)} /></g>
      <g data-p={`${part}F`}>
        <path d="M-8 -4 H3 C13 -4 19 1 19 7 V8 H-8 Z" fill={SHOE} />
        <path d="M-8 8 H19" {...stroke(2.4, '#F2F6FC')} />
      </g>
    </>
  );
}

export function Character({ mood }: { mood: Mood }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const rigRef = useRef<ReturnType<typeof startRig> | null>(null);

  useEffect(() => {
    const rig = startRig(svgRef.current!, mood);
    rigRef.current = rig;
    return () => rig.stop();
    // The rig is started once; later moods go through setMood below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    rigRef.current?.setMood(mood);
    soundFor(mood);
  }, [mood]);

  const gx = ORIGIN.x;
  const gy = ORIGIN.y;
  return (
    <svg ref={svgRef} className="buddy" data-mood={mood} viewBox="0 0 280 300" role="img" aria-label={`Your helper is ${mood}`}>
      <rect x="0" y="246" width="280" height="54" className="buddy-floor" />

      <g data-prop="dashes">
        <path d="M0 262 h26" /><path d="M0 276 h40" /><path d="M0 290 h18" /><path d="M0 269 h14" />
      </g>

      <g data-p="shadow"><ellipse cx="0" cy="0" rx="42" ry="6" fill="#06142B" opacity=".32" /></g>

      <g data-prop="seat">
        <path d={`M${gx - 44} ${gy + 86} L${gx - 40} ${gy + 38} M${gx - 2} ${gy + 86} L${gx - 6} ${gy + 38}`} {...stroke(5, DESK_LEG)} />
        <rect x={gx - 46} y={gy + 33} width="46" height="7" rx="3.5" fill={DESK} />
      </g>

      <Arm part="armF" sleeve={SLEEVE_FAR} skin={SKIN_FAR} />
      <Leg part="legF" color={TROUSER_FAR} />

      <g data-p="torso">
        <rect x="-5" y="-78" width="14" height="16" rx="5" fill={SKIN_FAR} />
        <rect x="-19" y="-70" width="43" height="74" rx="17" fill={SHIRT} />
        <path d="M-19 -14 H24 V-6 Q24 11 2.5 11 Q-19 11 -19 -6 Z" fill={TROUSER} />
        <path d="M-19 -14 H24" stroke={SHOE} strokeWidth="3.4" />
        <path d="M3 -70 H19 L15 -58 L9 -63 Z" fill={SLEEVE} />
      </g>

      <Leg part="legN" color={TROUSER} />

      <g data-p="tie">
        <path d="M-3.4 3 H3.4 L6.4 29 L0 37 L-6.4 29 Z" fill={TIE} />
        <path d="M-4.2 -3.5 H4.2 L3.2 3.5 H-3.2 Z" fill={TIE_KNOT} />
      </g>

      <g data-prop="desk">
        <path d={`M${gx + 96} ${gy - 10} V${gy + 86}`} {...stroke(5, DESK_LEG)} />
        <rect x={gx + 20} y={gy - 16} width="88" height="7" rx="3.5" fill={DESK} />
        <rect x={gx + 26} y={gy - 20} width="34" height="4" rx="2" fill="#F2F6FC" />
        <path d={`M${gx + 58} ${gy - 19} L${gx + 71} ${gy - 54}`} {...stroke(4.5, '#F2F6FC')} />
        <path d={`M${gx + 55.5} ${gy - 21} L${gx + 67.5} ${gy - 53}`} {...stroke(2, '#9CC7FF')} />
      </g>

      <g data-prop="phone" transform={`translate(${gx + PHONE_X} ${gy - 62})`}>
        <rect width="60" height="146" rx="10" fill={INK} />
        <rect x="5" y="10" width="50" height="124" rx="4" fill={DESK} />
        <clipPath id="buddy-screen"><rect x="5" y="10" width="50" height="124" rx="4" /></clipPath>
        <g clipPath="url(#buddy-screen)">
          <g data-p="scroll">
            {Array.from({ length: 8 }, (_, i) => (
              <g key={i} transform={`translate(8 ${13 + i * CARD_PITCH})`}>
                <rect width="44" height={CARD_PITCH - 5} rx="4" fill="#FFFFFF" />
                <rect x="4" y="5" width="9" height="9" rx="2" fill={CARD_MARKS[i % CARD_MARKS.length]} />
                <path d="M17 7.5 H38" {...stroke(3, TROUSER)} />
                <path d={`M17 13.5 H${i % 2 ? 31 : 35} M4 19.5 H${i % 2 ? 36 : 27}`} {...stroke(2.4, SLEEVE_FAR)} />
              </g>
            ))}
          </g>
        </g>
        <rect x="22" y="4" width="16" height="3" rx="1.5" fill={TROUSER} />
        {[-13, 3, 17].map((drift, i) => (
          <g key={drift} className="buddy-found" style={{ '--drift': `${drift}px`, animationDelay: `${i * 0.9}s` } as CSSProperties}>
            <rect x="19" y="-18" width="22" height="15" rx="3" fill="#FFFFFF" />
            <rect x="22" y="-15" width="5" height="5" rx="1.5" fill={CARD_MARKS[i]} />
            <path d="M30 -12.5 h8 M22 -7 h15" {...stroke(2, SLEEVE_FAR)} />
          </g>
        ))}
      </g>

      <g data-p="head">
        <g transform={`translate(${HEAD_OFFSET.x} ${HEAD_OFFSET.y}) scale(0.94)`}>
          <ellipse cx="0" cy="0" rx="31" ry="30" fill={SKIN} />
          <circle cx="30.5" cy="5.5" r="5" fill={SKIN} />
          <path d="M26 -14 C33 -27 22 -43 3 -39 C-21 -40 -38 -22 -33 2 C-32 9 -30 14 -27 17 C-25 10 -24 5 -20 -1 C-17 -7 -19 -13 -11 -16 C0 -20 14 -12 26 -14 Z" fill={HAIR} />
          <ellipse cx="-16.5" cy="5" rx="5.4" ry="7.4" fill={SKIN} />
          <path d="M-18 3 q3.5 2 1.5 6" {...stroke(1.6, SKIN_FAR)} />
          <Face mood={mood} />
        </g>
      </g>

      <Arm part="armN" sleeve={SLEEVE} skin={SKIN} />

      <g data-p="fx">
        <g data-prop="sweat">
          <path d="M-10 -40 q-4 7 0 9 q4 -2 0 -9 Z" /><path d="M8 -46 q-4 7 0 9 q4 -2 0 -9 Z" /><path d="M-30 -22 q-4 7 0 9 q4 -2 0 -9 Z" />
        </g>
        <g data-prop="dots">
          <circle cx="38" cy="-30" r="3.2" /><circle cx="50" cy="-44" r="5" /><circle cx="68" cy="-60" r="8.5" />
        </g>
        <g data-prop="sparks">
          <path d="M-44 -34 l-9 -7" /><path d="M-30 -48 l-4 -11" /><path d="M44 -30 l10 -5" />
        </g>
      </g>

      <g data-prop="confetti">
        {CONFETTI.map(([x, color, delay], i) => (
          <rect key={i} x={x} y="-12" width="7" height="11" rx="1.5" fill={color} style={{ animationDelay: `${delay}s`, animationDuration: `${1.5 + (i % 4) * 0.22}s` }} />
        ))}
      </g>
    </svg>
  );
}
