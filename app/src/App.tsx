import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Mood } from './components/Character';
import logo from '../assets/icon.svg';
import { Onboarding } from './components/Questionnaire';
import { Shell } from './components/Dashboard';
import { buildProfile, buildRoadmap, isEarly, writeLetter, type Job, type LinkedIn, type Session } from './services/aiClient';
import { findJobs } from './services/jobSearch';
import { setSounds, speak } from './services/sound';
import { dayKey, profileStage, todayTask } from './services/today';
import './App.css';

export const APP_NAME = 'Landit';
export const SEARCH_EVERY_HOURS = 6;
const RETRY_AFTER_MS = 15 * 60 * 1000;

export type View = 'today' | 'jobs' | 'letters' | 'plan' | 'linkedin' | 'profile' | 'settings';
export type Busy = null | 'profile' | 'search' | 'letter' | 'plan';

interface Settings { aiReady: boolean; ownKey: boolean; autoSearch: boolean; remind: boolean; autoStart: boolean; sounds: boolean }
export type Option = 'remind' | 'autoStart' | 'sounds';

interface Store {
  settings: Settings;
  session: Session;
  mood: Mood;
  line: string;
  busy: Busy;
  busyJobId: string | null;
  view: View;
  letterId: string | null;
  go(view: View): void;
  openLetter(jobId: string): void;
  connect(key: string): Promise<string | null>;
  setAutoSearch(on: boolean): void;
  setOption(name: Option, on: boolean): void;
  finishOnboarding(linkedin: LinkedIn): Promise<boolean>;
  saveLinkedIn(linkedin: LinkedIn): Promise<void>;
  tell(mood: Mood, line: string, after?: string): void;
  search(): Promise<void>;
  draftLetter(job: Job): Promise<void>;
  makePlan(): Promise<void>;
  toggleDone(key: string): void;
  setHired(hired: boolean): void;
  startOver(): Promise<void>;
}

const EMPTY: Session = { profile: null, linkedin: null, jobs: [], letters: [], roadmap: null, done: [], status: 'searching', lastSearchAt: null };

/** Uses the real reason when it is one the user can act on (a daily limit, the job boards being down). */
const trouble = (e: unknown, fallback: string) => (e instanceof Error && /limit|resting|job boards/i.test(e.message) ? e.message : fallback);

const StoreContext = createContext<Store>(null!);

/** The logo with the name beside it. */
export function Brand({ className }: { className: string }) {
  return (
    <div className={className}>
      <img src={logo} width="28" height="28" alt="" />
      {APP_NAME}
    </div>
  );
}
export const useStore = () => useContext(StoreContext);

export function App() {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>({ aiReady: false, ownKey: false, autoSearch: true, remind: true, autoStart: true, sounds: true });
  const [session, setSession] = useState<Session>(EMPTY);
  const [buddy, setBuddy] = useState<{ mood: Mood; line: string }>({ mood: 'idle', line: '' });
  const [busy, setBusyState] = useState<Busy>(null);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [view, setView] = useState<View>('today');
  const [letterId, setLetterId] = useState<string | null>(null);

  const sessionRef = useRef(session);
  const busyRef = useRef<Busy>(null);
  const calmTimer = useRef(0);
  const retryAt = useRef(0);

  const update = useCallback((patch: Partial<Session>) => {
    const next = { ...sessionRef.current, ...patch };
    sessionRef.current = next;
    setSession(next);
    void window.api.saveSession(next);
  }, []);

  const setBusy = useCallback((value: Busy) => { busyRef.current = value; setBusyState(value); }, []);

  /** Sets what the helper is doing. With `after`, it calms down to that line a few seconds later. */
  const say = useCallback((mood: Mood, line: string, after?: string) => {
    window.clearTimeout(calmTimer.current);
    setBuddy({ mood, line });
    if (after !== undefined) calmTimer.current = window.setTimeout(() => setBuddy({ mood: 'idle', line: after }), 7000);
  }, []);

  useEffect(() => {
    void window.api.load().then((saved) => {
      setSounds(saved.sounds);
      setSettings({ aiReady: saved.aiReady, ownKey: saved.ownKey, autoSearch: saved.autoSearch, remind: saved.remind, autoStart: saved.autoStart, sounds: saved.sounds });
      if (saved.session) {
        sessionRef.current = { ...EMPTY, ...saved.session };
        setSession(sessionRef.current);
        const name = sessionRef.current.profile?.name.split(' ')[0];
        if (name) setBuddy({ mood: 'idle', line: `Welcome back, ${name}.` });
      }
      setReady(true);
    });
    return () => window.clearTimeout(calmTimer.current);
  }, []);

  const search = useCallback(async () => {
    const profile = sessionRef.current.profile;
    if (!profile || busyRef.current) return;
    setBusy('search');
    say('running', 'Running through job boards here and abroad…');
    try {
      const jobs = await findJobs(profile, sessionRef.current.linkedin, (count) => say('thinking', `Reading ${count} job ads for you…`));
      update({ jobs, lastSearchAt: new Date().toISOString() });
      const strong = jobs.filter((job) => (job.fit ?? 0) >= 8).length;
      speak(!jobs.length ? 'nothing' : isEarly(profile, sessionRef.current.linkedin) ? 'foundEarly' : 'found');
      if (!jobs.length) say('tired', `Nothing for “${profile.target_role}” right now.`, `I'll look again in ${SEARCH_EVERY_HOURS} hours.`);
      else if (isEarly(profile, sessionRef.current.linkedin)) say('happy', `Found ${jobs.length} possible jobs.`, 'See what they ask for. You do not have to choose yet.');
      else if (strong) say('happy', `Found ${jobs.length} jobs. ${strong} ${strong === 1 ? 'looks' : 'look'} right for you.`, 'Pick one and I will write the letter.');
      else say('happy', `Found ${jobs.length} jobs. No perfect fit yet.`, `I'll look again in ${SEARCH_EVERY_HOURS} hours.`);
    } catch (e) {
      retryAt.current = Date.now() + RETRY_AFTER_MS;
      say('tired', trouble(e, 'The AI did not answer.'), "I'll try again in a few minutes.");
    } finally {
      setBusy(null);
    }
  }, [say, setBusy, update]);

  const makePlan = useCallback(async () => {
    const { profile, jobs, linkedin } = sessionRef.current;
    if (!profile || busyRef.current) return;
    setBusy('plan');
    say('thinking', 'Working out your next 90 days…');
    try {
      // A new plan has new tasks, so its ticks start again. Ticks of the profile guide stay.
      update({ roadmap: await buildRoadmap(profile, jobs[0], linkedin), done: sessionRef.current.done.filter((key) => key.startsWith('profile:')) });
      say('happy', 'Your 90-day plan is ready.', 'Start with the three quick wins.');
    } catch (e) {
      say('tired', trouble(e, "I couldn't finish the plan."), 'Try again from the Plan page.');
    } finally {
      setBusy(null);
    }
  }, [say, setBusy, update]);

  const draftLetter = useCallback(async (job: Job) => {
    const profile = sessionRef.current.profile;
    if (!profile || busyRef.current) return;
    setBusy('letter');
    setBusyJobId(job.id);
    say('typing', `Writing to ${job.company}…`);
    try {
      const text = await writeLetter(profile, job);
      const file = await window.api.saveLetter({ title: job.title, company: job.company, url: job.url, text });
      const letter = { jobId: job.id, title: job.title, company: job.company, url: job.url, text, file, at: new Date().toISOString() };
      update({ letters: [letter, ...sessionRef.current.letters.filter((l) => l.jobId !== job.id)] });
      setLetterId(job.id);
      setView('letters');
      speak('letter');
      say('happy', `The letter for ${job.company} is ready.`, 'Read it once before you send it.');
    } catch (e) {
      say('tired', trouble(e, `I couldn't finish the letter for ${job.company}.`), 'Try again in a minute.');
    } finally {
      setBusy(null);
      setBusyJobId(null);
    }
  }, [say, setBusy, update]);

  const finishOnboarding = useCallback(async (linkedin: LinkedIn) => {
    setBusy('profile');
    update({ linkedin });
    try {
      const profile = await buildProfile(linkedin);
      update({ profile });
      setBusy(null);
      // An almost empty profile comes first: open on the guide that says what to add before coming back.
      setView(profileStage(linkedin.profileSteps) === 'new' ? 'linkedin' : 'today');
      void (async () => {
        await search();
        if (!profile.job_ready && !sessionRef.current.roadmap) await makePlan();
      })();
      return true;
    } catch {
      setBusy(null);
      return false;
    }
  }, [makePlan, search, setBusy, update]);

  // Search on its own when the last one is old enough.
  useEffect(() => {
    if (!ready) return;
    const check = () => {
      const s = sessionRef.current;
      if (!settings.autoSearch || !settings.aiReady || !s.profile || s.status === 'hired' || busyRef.current) return;
      if (Date.now() < retryAt.current) return;
      const last = s.lastSearchAt ? new Date(s.lastSearchAt).getTime() : 0;
      if (Date.now() - last >= SEARCH_EVERY_HOURS * 3600 * 1000) void search();
    };
    const first = window.setTimeout(check, 1500);
    const every = window.setInterval(check, 60 * 1000);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, [ready, search, settings.autoSearch, settings.aiReady]);

  // One reminder a day: a system notice with today's task, and the helper says it too.
  useEffect(() => {
    if (!ready || !settings.remind) return;
    const check = async () => {
      const s = sessionRef.current;
      const task = s.profile && s.status !== 'hired' ? todayTask(s) : null;
      if (!task || busyRef.current) return; // wait until a search or a plan is finished, so its last words are not talked over
      if (await window.api.remind(dayKey(), { title: "Landit: your task for today", body: task.text })) {
        speak('task');
        say('idle', `Your task for today: ${task.short}.`.replace(/\.\.$/, '.'));
      }
    };
    const first = window.setTimeout(() => void check(), 4000);
    const every = window.setInterval(() => void check(), 60 * 1000);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, [ready, say, settings.remind]);

  const store = useMemo<Store>(() => ({
    settings, session, mood: buddy.mood, line: buddy.line, busy, busyJobId, view, letterId,
    go: setView,
    openLetter(jobId) { setLetterId(jobId); setView('letters'); },
    async connect(key) {
      const reply = await window.api.connect(key);
      if (!reply.ok) return reply.message;
      setSettings((s) => ({ ...s, aiReady: true, ownKey: true }));
      return null;
    },
    setAutoSearch(autoSearch) { setSettings((s) => ({ ...s, autoSearch })); void window.api.setSettings({ autoSearch }); },
    setOption(name, on) {
      if (name === 'sounds') setSounds(on);
      setSettings((s) => ({ ...s, [name]: on }));
      void window.api.setSettings({ [name]: on });
    },
    finishOnboarding, search, draftLetter, makePlan, tell: say,
    // Coming back after working on the profile: read again, build the profile again from what is there now, and search again.
    async saveLinkedIn(linkedin) {
      const filled = (read: LinkedIn | null) => (read?.profileSteps ?? []).filter((part) => part.done).length;
      const grew = filled(linkedin) - filled(sessionRef.current.linkedin);
      update({ linkedin });
      if (busyRef.current) return;
      setBusy('profile');
      say('thinking', 'Reading what changed on your profile…');
      try {
        update({ profile: await buildProfile(linkedin) });
        setBusy(null);
        await search();
        // Said last, after the search, so the search does not talk over it.
        if (grew > 0) say('happy', `${grew} more ${grew === 1 ? 'part is' : 'parts are'} on your profile now. Well done.`, 'Your jobs and advice now fit the new profile.');
      } catch (e) {
        setBusy(null);
        say('tired', trouble(e, 'I read your LinkedIn, but could not update your profile.'), 'Try Read again in a minute.');
      }
    },
    toggleDone(key) {
      const done = sessionRef.current.done;
      const ticked = !done.includes(key);
      update({ done: ticked ? [...done, key] : done.filter((k) => k !== key) });
      if (ticked && !busyRef.current) say('happy', 'One more done.', '');
    },
    setHired(hired) {
      update({ status: hired ? 'hired' : 'searching' });
      if (hired) speak('congrats');
      if (hired) say('celebrating', 'You got the job! I knew you would.', "I'm here when you want the next one.");
      else say('idle', 'Back on the hunt.');
    },
    async startOver() {
      await window.api.resetSession();
      window.clearTimeout(calmTimer.current);
      sessionRef.current = EMPTY;
      setSession(EMPTY);
      setBuddy({ mood: 'idle', line: '' });
      setView('today');
      setLetterId(null);
    },
  }), [settings, session, buddy, busy, busyJobId, view, letterId, finishOnboarding, search, draftLetter, makePlan, update, say]);

  if (!ready) return null;
  return (
    <StoreContext.Provider value={store}>
      {settings.aiReady && session.profile ? <Shell /> : <Onboarding />}
    </StoreContext.Provider>
  );
}
