// The helper's voice: a few short spoken lines at moments that matter.
// The lines are small sound files in assets/voice, spoken by the open "joe" voice of the Piper project (CC0):
//   wait1        "Still working on it. Give me a moment."                              a search or a plan has run for 15 seconds
//   wait2        "This one is taking a while. I am still on it."                       ... for 45 seconds
//   profileNew   "Your profile is just getting started. Let's build it step by step."  LinkedIn read: almost empty
//   profileSome  "You have made a good start. A few parts are still missing."          LinkedIn read: partly filled
//   profileGood  "This is a strong profile. Well done."                                LinkedIn read: filled in
//   found        "I found some jobs for you."                                          a search brought jobs
//   foundEarly   "Here are some jobs you could aim for."                               the same, for someone at the very start
//   nothing      "Nothing new right now. I will check again later."                    a search brought nothing
//   letter       "Your letter is ready."
//   congrats     "Congratulations! You got the job. I am proud of you."
//   task         "Here is one small task for today."                                   the daily reminder

import type { Mood } from '../components/Character';
import congrats from '../../assets/voice/congrats.ogg';
import found from '../../assets/voice/found.ogg';
import foundEarly from '../../assets/voice/foundEarly.ogg';
import letter from '../../assets/voice/letter.ogg';
import nothing from '../../assets/voice/nothing.ogg';
import profileGood from '../../assets/voice/profileGood.ogg';
import profileNew from '../../assets/voice/profileNew.ogg';
import profileSome from '../../assets/voice/profileSome.ogg';
import task from '../../assets/voice/task.ogg';
import wait1 from '../../assets/voice/wait1.ogg';
import wait2 from '../../assets/voice/wait2.ogg';

const FILES = { congrats, found, foundEarly, letter, nothing, profileGood, profileNew, profileSome, task, wait1, wait2 };
export type Line = keyof typeof FILES;

let on = true;
let playing: HTMLAudioElement | null = null;
let waiting: number[] = [];

export function setSounds(value: boolean) {
  on = value;
  if (!value) playing?.pause();
}

/** Says one line. A line that is still being said is cut off, so two never talk over each other. */
export function speak(line: Line) {
  if (!on) return;
  playing?.pause();
  playing = new Audio(FILES[line]);
  void playing.play().catch(() => { /* no sound on this computer */ });
}

/** What to say about a LinkedIn profile that was just read, from how many of its parts are filled in. */
export function profileLine(parts: { done: boolean }[]): Line | null {
  if (parts.length < 5) return null;
  const open = parts.filter((part) => !part.done).length;
  if (open >= parts.length - 2) return 'profileNew';
  return open <= 1 ? 'profileGood' : 'profileSome';
}

// While the helper keeps searching it says so, twice at most.
const SEARCHING: Mood[] = ['looking', 'scrolling', 'running', 'thinking'];
const PATIENCE: [afterSeconds: number, line: Line][] = [[15, 'wait1'], [45, 'wait2']];

/** Called when the helper starts doing something new. Only a long search makes it speak. */
export function soundFor(mood: Mood) {
  waiting.forEach((timer) => window.clearTimeout(timer));
  waiting = SEARCHING.includes(mood) ? PATIENCE.map(([after, line]) => window.setTimeout(() => speak(line), after * 1000)) : [];
}
