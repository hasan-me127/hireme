import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { soundFor } from '../services/sound';
import './Character.css';

export type Mood = 'idle' | 'looking' | 'scrolling' | 'running' | 'thinking' | 'typing' | 'tired' | 'happy' | 'celebrating';
export const MOODS: Mood[] = ['idle', 'looking', 'scrolling', 'running', 'thinking', 'typing', 'tired', 'happy', 'celebrating'];

const INK = '#273934';
const SKIN = '#CF8C62';
const SKIN_FAR = '#A25B40';
const HAIR = '#232D29';
const SHIRT = '#FFF1D8';
const SLEEVE = '#478377';
const SLEEVE_FAR = '#37675D';
const TROUSER = '#354A47';
const TROUSER_FAR = '#2A3A37';
const SHOE = '#273532';
const TIE = '#D8623F';
const TIE_KNOT = '#B84D34';
const MOUTH = '#642E25';
const TONGUE = '#D87967';
const DESK = '#E1E8DA';
const DESK_LEG = '#486B62';
const CARD_PITCH = 30; // one job card on the big phone, and how far one swipe moves the list
const CARD_MARKS = [TIE, '#79A18D', '#E8B759']; // the list repeats every three cards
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
  const [dx, dy] = turn(near ? -8 : 17, -52, s.lean);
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
const PART_NAMES = ['shadow', 'armFU', 'armFL', 'legFT', 'legFS', 'legFF', 'torso', 'legNT', 'legNS', 'legNF', 'tie', 'head', 'face', 'eyes', 'avatarHead', 'avatarFace', 'avatarEyes', 'armNU', 'armNL', 'fx', 'scroll'];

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
  const [tieX, tieY] = onTorso(5, -60);
  place('tie', tieX, tieY, -p.tie);

  const [nsx, nsy] = onTorso(-8, -52);
  const [fsx, fsy] = onTorso(17, -52);
  limb('armNU', 'armNL', nsx, nsy, p.nU, p.nL, UPPER);
  limb('armFU', 'armFL', fsx, fsy, p.fU, p.fL, UPPER);

  const [nkx, nky] = limb('legNT', 'legNS', hx + 2, hy, p.nT, p.nS, THIGH);
  place('legNF', nkx + SHIN * sin(p.nS * RAD), nky + SHIN * cos(p.nS * RAD), p.nF);
  const [fkx, fky] = limb('legFT', 'legFS', hx - 2, hy, p.fT, p.fS, THIGH);
  place('legFF', fkx + SHIN * sin(p.fS * RAD), fky + SHIN * cos(p.fS * RAD), p.fF);

  parts.face.setAttribute('transform', `translate(${p.lookX.toFixed(2)} ${p.lookY.toFixed(2)})`);
  parts.eyes.setAttribute('transform', `translate(0 -1) scale(1 ${(1 - 0.9 * p.blink).toFixed(3)}) translate(0 1)`);
  const avatarTilt = max(-6, min(6, p.head * 0.34));
  parts.avatarHead.setAttribute('transform', `rotate(${avatarTilt.toFixed(2)} 0 24)`);
  parts.avatarFace.setAttribute('transform', `translate(${(p.lookX * .35).toFixed(2)} ${(p.lookY * .35).toFixed(2)})`);
  parts.avatarEyes.setAttribute('transform', `translate(0 -1) scale(1 ${(1 - 0.9 * p.blink).toFixed(3)}) translate(0 1)`);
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
  flat: ['M-10 -13 Q-4 -16 3 -13', 'M13 -13 Q19 -16 24 -12'],
  up: ['M-10 -16 Q-4 -20 3 -16', 'M13 -16 Q19 -20 25 -15'],
  set: ['M-10 -16 Q-4 -15 3 -12', 'M13 -12 Q19 -15 25 -16'],
  sad: ['M-10 -12 Q-3 -12 3 -17', 'M13 -17 Q19 -12 25 -12'],
  cock: ['M-10 -13 Q-4 -16 3 -13', 'M13 -16 Q19 -21 25 -17'],
};
const BROW_FOR: Record<Mood, string> = {
  idle: 'flat', looking: 'up', scrolling: 'up', running: 'set', thinking: 'cock', typing: 'flat', tired: 'sad', happy: 'up', celebrating: 'up',
};

function Face({ mood, avatar = false }: { mood: Mood; avatar?: boolean }) {
  const [browL, browR] = BROWS[BROW_FOR[mood]];
  const joyful = mood === 'happy' || mood === 'celebrating';
  return (
    <>
      <g data-p={avatar ? 'avatarFace' : 'face'}>
        <path d={browL} {...stroke(2.3, HAIR)} />
        <path d={browR} {...stroke(2.3, HAIR)} />
        <g data-p={avatar ? 'avatarEyes' : 'eyes'}>
          {joyful && <path d="M-9 -1 Q-4 -7 1 -1 M14 -1 Q19 -7 23 -1" {...stroke(2.5)} />}
          {mood === 'tired' && <path d="M-9 -2 Q-4 2 1 -1 M14 -1 Q19 2 23 -2" {...stroke(2.5)} />}
          {!joyful && mood !== 'tired' && (
            <>
              <ellipse cx="-3.2" cy="-1.4" rx="5.5" ry="5.6" fill="#F8E5CC" />
              <ellipse cx="19" cy="-1.4" rx="4.8" ry="5.4" fill="#F8E5CC" />
              <ellipse cx="-1.5" cy="-1.4" rx="2.9" ry="4" fill={HAIR} />
              <ellipse cx="20.3" cy="-1.4" rx="2.6" ry="3.9" fill={HAIR} />
              <circle cx="-2.4" cy="-2.8" r="0.9" fill="#FFFFFF" />
              <circle cx="19.3" cy="-2.8" r="0.8" fill="#FFFFFF" />
            </>
          )}
        </g>
      </g>
      <path d="M-24 -3 L-13 -4 M7 -5 Q9 -7 11 -5" {...stroke(1.9, HAIR)} />
      <circle cx="-3.5" cy="-2" r="10.3" fill="#FFF1D8" fillOpacity=".08" stroke={HAIR} strokeWidth="2.2" />
      <ellipse cx="19" cy="-2" rx="8.8" ry="10.3" fill="#FFF1D8" fillOpacity=".08" stroke={HAIR} strokeWidth="2.2" />
      <path d="M-9 -8 l3 -2 M14 -8 l2 -2" {...stroke(1.3, '#FFF1D8')} opacity=".75" />
      <path d="M9 -2 Q10 4 13 6 Q12 9 8 8" {...stroke(1.5, SKIN_FAR)} />
      <ellipse cx="-10" cy="10" rx="5.5" ry="2.6" fill="#C75D46" opacity=".42" />
      <ellipse cx="23" cy="10" rx="3.2" ry="2" fill="#C75D46" opacity=".4" />
      {mood === 'idle' && <path d="M1 13 Q9 21 18 12" {...stroke(2, MOUTH)} />}
      {mood === 'looking' && <ellipse cx="12" cy="15" rx="3" ry="3.3" fill={MOUTH} />}
      {mood === 'running' && <path d="M3 11 Q11 15 20 11 Q13 24 3 11Z" fill={MOUTH} />}
      {mood === 'thinking' && <path d="M5 15 Q12 17 18 12" {...stroke(2, MOUTH)} />}
      {(mood === 'typing' || mood === 'scrolling') && <path d="M5 14 Q12 15 18 12" {...stroke(2, MOUTH)} />}
      {mood === 'tired' && (
        <>
          <path d="M-8 6 q4 3 8 1 M15 7 q4 2 8 -1" {...stroke(1.3, SKIN_FAR)} />
          <ellipse cx="12" cy="16" rx="4.6" ry="5.6" fill={MOUTH} />
          <ellipse cx="12" cy="18" rx="2.8" ry="2" fill={TONGUE} />
        </>
      )}
      {joyful && (
        <>
          <path d="M0 10 Q10 14 21 9 Q14 28 3 19 Z" fill={MOUTH} />
          <path d="M1 11 Q10 14 20 10 L17 14 Q10 17 4 14Z" fill="#FFF1D8" />
          <path d="M6 19 Q11 15 16 19 Q11 23 6 19Z" fill={TONGUE} />
        </>
      )}
    </>
  );
}

function Head({ mood, avatar = false }: { mood: Mood; avatar?: boolean }) {
  return (
    <>
      <path d="M-23 7 C-31 -4 -31 -20 -20 -28 C-8 -36 15 -35 24 -23 C29 -14 26 -5 29 4 C32 15 22 28 11 30 C-2 32 -16 25 -23 7Z" fill={SKIN_FAR} />
      <path d="M-14 -24 C-3 -33 16 -30 23 -20 C27 -12 23 -5 28 5 C29 17 19 27 11 28 C1 29 -8 24 -15 16 C-20 7 -22 -11 -14 -24Z" fill={SKIN} />
      <path d="M-22 -26 C-8 -37 16 -32 24 -20 L25 -12 C15 -14 8 -19 1 -23 L-13 -13 L-19 0Z" fill={SKIN_FAR} opacity=".45" />
      <path d="M-22 -6 C-32 -13 -34 -1 -29 7 C-25 14 -19 10 -19 4Z" fill={SKIN} />
      <path d="M-27 -3 Q-22 -5 -23 3 L-26 5" {...stroke(1.5, SKIN_FAR)} />
      <path d="M-24 -7 C-36 -12 -36 -28 -28 -37 C-20 -49 -7 -48 5 -44 C17 -47 30 -40 31 -30 C37 -26 34 -14 25 -12 C19 -13 13 -18 6 -22 C-4 -16 -12 -19 -17 -7 L-19 0 L-23 -1 Z" fill={HAIR} />
      <path d="M-30 -25 C-32 -35 -23 -44 -13 -44 C4 -46 10 -32 26 -29 C27 -21 18 -22 11 -28 C-3 -39 -11 -33 -17 -29 C-22 -24 -26 -21 -30 -25Z" fill="#38443D" />
      <path d="M-23 -35 C-14 -42 -6 -40 4 -34 Q16 -25 25 -27 M-24 -26 Q-16 -36 -3 -33 M-31 -30 Q-29 -37 -24 -39" {...stroke(1.3, '#657069')} />
      <path d="M-24 -9 Q-19 -15 -17 -21" {...stroke(2.2, '#657069')} opacity=".8" />
      <Face mood={mood} avatar={avatar} />
    </>
  );
}

const CONFETTI = [
  [22, '#FFF8E7', 0], [54, TIE, 0.5], [86, '#E8B759', 0.15], [112, '#FFF8E7', 0.8], [150, '#9CBAA6', 0.3],
  [176, TIE, 0.65], [204, '#E8B759', 0.05], [232, '#FFF8E7', 0.45], [258, '#9CBAA6', 0.9], [70, '#9CBAA6', 1.1],
  [190, '#FFF8E7', 1.2], [130, '#E8B759', 0.95],
] as const;

function Arm({ part, sleeve, skin }: { part: string; sleeve: string; skin: string }) {
  return (
    <>
      <g data-p={`${part}U`}>
        <path d={`M0 0 V${UPPER}`} {...stroke(16, sleeve)} />
        <path d="M-4 1 Q-6 16 -4 27" {...stroke(1.5, '#76A093')} opacity=".6" />
      </g>
      <g data-p={`${part}L`}>
        <path d="M0 0 V21" {...stroke(14, sleeve)} />
        <path d="M-6 20 L6 20 L5 24 L-5 24Z" fill={SHIRT} />
        <path d="M-4 23 L4 23 Q7 27 6 32 Q4 37 -1 37 Q-6 37 -6 31 L-7 27 Q-6 25 -4 23Z" fill={skin} />
        <path d="M-3 29 Q0 28 2 31 L1 34" {...stroke(1.1, SKIN_FAR)} />
        {part === 'armN' && (
          <g data-prop="finger">
            <path d="M-3 31 Q-2 36 -1 41 Q0 43 2 41 L3 31Z" fill={skin} />
            <path d="M0 33 V39" {...stroke(.85, SKIN_FAR)} />
          </g>
        )}
        <circle cx="-3" cy="17.8" r="1" fill="#D6B07D" />
        {part === 'armN' && (
          <g data-prop="lens">
            <path d={`M1 ${FORE + 2} V${FORE + 17}`} {...stroke(5, '#79523E')} />
            <circle cx="1" cy={FORE + 31} r="15" fill="#F2EBCA" fillOpacity=".26" stroke={INK} strokeWidth="4" />
            <circle cx="1" cy={FORE + 31} r="13" fill="none" stroke="#E2B76C" strokeWidth="1.4" />
            <path d={`M-7 ${FORE + 29} q3 -7 10 -7`} {...stroke(2, '#FFF1D8')} opacity=".9" />
          </g>
        )}
      </g>
    </>
  );
}

function Leg({ part, color }: { part: string; color: string }) {
  return (
    <>
      <g data-p={`${part}T`}><path d={`M0 0 V${THIGH}`} {...stroke(20, color)} /></g>
      <g data-p={`${part}S`}>
        <path d={`M0 0 V${SHIN - 4}`} {...stroke(16, color)} />
        <path d="M-7 34 Q0 36 7 34" {...stroke(1.2, '#71857A')} />
      </g>
      <g data-p={`${part}F`}>
        <path d="M-7 -5 H5 C8 -1 15 -1 19 3 Q22 7 19 9 H-8 Q-10 5 -7 -5Z" fill={SHOE} />
        <path d="M-8 7 H19" {...stroke(2.6, '#E9CFAC')} />
        <path d="M4 -1 L8 0 M8 1 L12 2" {...stroke(1.1, '#A89B87')} />
      </g>
    </>
  );
}

function Jacket() {
  return (
    <>
      <path d="M-6 -78 H9 L12 -62 L-8 -62Z" fill={SKIN_FAR} />
      <path d="M-23 -49 Q-24 -66 -10 -69 L5 -62 L19 -69 Q30 -66 29 -45 L25 -13 Q3 -5 -20 -13Z" fill={SHIRT} />
      <path d="M-10 -69 L-20 -66 Q-28 -59 -26 -47 L-22 -9 Q-11 -5 -3 -11 L-3 -44Z" fill={SLEEVE} />
      <path d="M19 -69 Q30 -64 30 -52 L24 -9 Q14 -7 10 -13 L14 -47Z" fill={SLEEVE} />
      <path d="M-10 -69 L-2 -51 L-9 -47 L-5 -22 L-17 -47 L-13 -54 L-18 -59Z" fill="#31665D" />
      <path d="M20 -69 L12 -51 L19 -46 L13 -23 L25 -47 L21 -54 L26 -59Z" fill="#31665D" />
      <path d="M-8 -67 L2 -61 L-2 -53 L-13 -62Z M17 -67 L7 -61 L12 -54 L22 -62Z" fill="#FFF8E8" />
      <path d="M-18 -26 L-8 -25 M16 -25 L24 -26" {...stroke(1.4, '#A0B9A7')} />
      <path d="M17 -42 L24 -43 L24 -38 L17 -38Z" fill="#2D5A53" />
      <path d="M18 -43 L19 -46 L23 -44 L23 -42Z" fill={TIE} />
      <path d="M-22 -11 Q0 -6 25 -11 L24 -5 Q23 8 4 9 Q-18 10 -22 -5Z" fill={TROUSER} />
      <path d="M-19 -10 Q2 -7 22 -10" {...stroke(2.1, '#243532')} />
      <rect x="-1.5" y="-11" width="6" height="5" rx="1" fill="#AE9068" />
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

  const screenId = useId();
  const gx = ORIGIN.x;
  const gy = ORIGIN.y;
  return (
    <svg ref={svgRef} className="buddy" data-mood={mood} viewBox="0 0 280 300" role="img" aria-label={`Your helper is ${mood}`}>
      <g className="buddy-scene">
        <rect x="0" y="246" width="280" height="54" className="buddy-floor" />

        <g data-prop="dashes">
          <path d="M0 262 h26" /><path d="M0 276 h40" /><path d="M0 290 h18" /><path d="M0 269 h14" />
        </g>

        <g data-p="shadow"><ellipse cx="0" cy="0" rx="42" ry="6" fill="#365E4E" opacity=".22" /></g>

        <g data-prop="seat">
          <path d={`M${gx - 44} ${gy + 86} L${gx - 40} ${gy + 38} M${gx - 2} ${gy + 86} L${gx - 6} ${gy + 38}`} {...stroke(5, DESK_LEG)} />
          <rect x={gx - 46} y={gy + 33} width="46" height="7" rx="3.5" fill={DESK} />
        </g>

        <Arm part="armF" sleeve={SLEEVE_FAR} skin={SKIN_FAR} />
        <Leg part="legF" color={TROUSER_FAR} />

        <g data-p="torso">
          <Jacket />
        </g>

        <Leg part="legN" color={TROUSER} />

        <g data-p="tie">
          <path d="M-2.8 3 H2.8 L5 22 L0 28 L-5 22Z" fill={TIE} />
          <path d="M-1.3 6 L0 22" {...stroke(1.1, '#EC9975')} />
          <path d="M-4.2 -3.5 H4.2 L3.2 3.5 H-3.2 Z" fill={TIE_KNOT} />
        </g>

        <g data-prop="desk">
          <path d={`M${gx + 96} ${gy - 10} V${gy + 86}`} {...stroke(5, DESK_LEG)} />
          <rect x={gx + 20} y={gy - 16} width="88" height="7" rx="3.5" fill={DESK} />
          <rect x={gx + 26} y={gy - 20} width="34" height="4" rx="2" fill="#FFF1D8" />
          <g transform={`translate(${gx + 56} ${gy - 19})`}>
            <path d="M-30 0 H12 L27 -37 H-14Z" fill="#547C70" stroke="#2E534A" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M-11 -33 H23 L10 -3 H-24Z" fill="#BBD6C5" />
            <path d="M-9 -26 H15 M-12 -19 H9 M-16 -12 H11" {...stroke(2, '#628C78')} />
            <rect x="-34" y="0" width="48" height="3.5" rx="1.5" fill="#374E45" />
          </g>
        </g>

        <g data-prop="phone" transform={`translate(${gx + PHONE_X} ${gy - 62})`}>
          <rect width="60" height="146" rx="10" fill={INK} />
          <rect x="5" y="10" width="50" height="124" rx="4" fill={DESK} />
          <clipPath id={screenId}><rect x="5" y="10" width="50" height="124" rx="4" /></clipPath>
          <g clipPath={`url(#${screenId})`}>
            <g data-p="scroll">
              {Array.from({ length: 8 }, (_, i) => (
                <g key={i} transform={`translate(8 ${13 + i * CARD_PITCH})`}>
                  <rect width="44" height={CARD_PITCH - 5} rx="4" fill="#FFF8E7" />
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
              <rect x="19" y="-18" width="22" height="15" rx="3" fill="#FFF8E7" />
              <rect x="22" y="-15" width="5" height="5" rx="1.5" fill={CARD_MARKS[i]} />
              <path d="M30 -12.5 h8 M22 -7 h15" {...stroke(2, SLEEVE_FAR)} />
            </g>
          ))}
        </g>

        <g data-p="head">
          <g transform={`translate(${HEAD_OFFSET.x} ${HEAD_OFFSET.y}) scale(0.94)`}>
            <Head mood={mood} />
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
      </g>
      <g className="buddy-portrait">
        <circle cx="140" cy="150" r="140" fill="#DFEEE4" />
        <circle cx="140" cy="150" r="124" fill="none" stroke="#B8D5C5" strokeWidth="2" />
        <g transform="translate(139 142) scale(2.45)">
          <path d="M-56 65 Q-57 36 -21 28 L-12 25 L10 25 L24 32 Q53 36 56 65Z" fill={SLEEVE} />
          <path d="M-13 22 L-15 37 Q0 49 14 33 L9 21Z" fill={SKIN_FAR} />
          <path d="M-14 34 Q0 46 14 33 L17 65 H-15Z" fill={SHIRT} />
          <path d="M-18 29 L-30 34 L-20 47 L-27 51 L-14 65 L-7 65Z M19 29 L31 34 L22 47 L29 51 L16 65 L9 65Z" fill="#31665D" />
          <path d="M29 52 L40 53 L39 57 H29Z" fill={TIE} />
          <g data-p="avatarHead">
            <Head mood={mood} avatar />
          </g>
        </g>
      </g>
    </svg>
  );
}
