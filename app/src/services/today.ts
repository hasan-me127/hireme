import type { Session } from './aiClient';

const PERIODS = ['week_1_2', 'week_3_4', 'month_2', 'month_3'] as const;

/** The key under which a ticked step of the profile guide is kept in the list of done things. */
export const profileStepId = (part: string) => `profile:${part.toLowerCase()}`;

/**
 * How far along a LinkedIn profile is, from how many parts of the guide are filled in:
 * "new" is almost empty (develop it first, then come back), "some" is partly there, "good" is filled in.
 */
export function profileStage(parts: { done: boolean }[] | undefined): 'new' | 'some' | 'good' | null {
  if (!parts || parts.length < 5) return null;
  const open = parts.filter((part) => !part.done).length;
  if (open >= parts.length - 2) return 'new';
  return open <= 1 ? 'good' : 'some';
}

/** `short` is the task in a few words, for the helper's line. */
export interface TodayTask { id: string; text: string; short: string; from: 'profile' | 'plan' }

/** The one thing to do today: the next open step of the profile guide, then the next open task of the 90-day plan. */
export function todayTask(session: Session): TodayTask | null {
  const open = (id: string) => !session.done.includes(id);
  const step = (session.linkedin?.profileSteps ?? []).find((s) => !s.done && open(profileStepId(s.part)));
  if (step) return { id: profileStepId(step.part), text: `${step.part} on LinkedIn: ${step.do}`, short: `${step.part.toLowerCase()} on LinkedIn`, from: 'profile' };

  const plan = session.roadmap;
  if (!plan) return null;
  const tasks: [string, string][] = plan.quick_wins.map((text, i): [string, string] => [`quick:${i}`, text]);
  for (const key of PERIODS) (plan[key]?.tasks ?? []).forEach((text, i) => tasks.push([`${key}:${i}`, text]));
  const next = tasks.find(([id]) => open(id));
  return next ? { id: next[0], text: next[1], short: next[1].length > 64 ? `${next[1].slice(0, 62).trimEnd()}…` : next[1], from: 'plan' } : null;
}

/** Today's date on this computer's clock, as 2026-12-14. */
export const dayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
