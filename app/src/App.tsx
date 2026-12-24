import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Mood } from './components/Character';
import { Onboarding } from './components/Questionnaire';
import { Shell } from './components/Dashboard';
import { buildProfile, buildRoadmap, isEarly, isStrongMatch, writeLetter, type Job, type LinkedIn, type Session } from './services/aiClient';
import { useLocalSave } from './services/useLocalSave';
import { findJobs, restoreJobIds } from './services/jobSearch';
import { setSounds, speak } from './services/sound';
import { dayKey, profileStage, todayTask } from './services/today';
import './App.css';

export const APP_NAME = 'HireMe';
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
  saveLinkedIn(linkedin: LinkedIn): Promise<boolean>;
  tell(mood: Mood, line: string, after?: string): void;
  reminderTarget: { id: string } | null;
  retryAt: number;
  search(): Promise<boolean>;
  draftLetter(job: Job): Promise<void>;
  makePlan(): Promise<void>;
  toggleDone(key: string): void;
  setHired(hired: boolean): void;
  startOver(): Promise<void>;
}

const EMPTY: Session = { profile: null, linkedin: null, jobs: [], letters: [], roadmap: null, done: [], status: 'searching', lastSearchAt: null };

/** Uses the real reason when it is one the user can act on (a daily limit, the job boards being down). */
const trouble = (e: unknown, fallback: string) => (e instanceof Error && /limit|resting|job boards|keychain|AI key/i.test(e.message) ? e.message : fallback);

const StoreContext = createContext<Store>(null!);

/** The logo with the name beside it. */
export function Brand({ className }: { className: string }) {
  return (
    <div className={className}>
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
        <rect width="34" height="34" rx="10" fill="#126453"/>
        <path d="M9 25V10m0 12 16-13m-8 0h8v8" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
        <circle cx="24" cy="24" r="2.6" fill="#ffcc77"/>
      </svg>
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

  const { saveSession, saveOptions, unsaved, retry, reset } = useLocalSave();
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [reminderTarget, setReminderTarget] = useState<{ id: string } | null>(null);
  // Invalidate pending work synchronously, before reset waits for local writes.
  const epoch = useRef(0);
  const clearing = useRef(false);
  const sessionRef = useRef(session);
  const busyRef = useRef<Busy>(null);
  const calmTimer = useRef(0);
  const retryAt = useRef(0);
  const navigation = useRef(0);
  const searchRun = useRef(0);
  const automatic = useRef(false);

  const go = useCallback((next: View) => {
    navigation.current++;
    if (next === 'letters') setLetterId((id) => id ?? sessionRef.current.letters[0]?.jobId ?? null);
    setView(next);
  }, []);

  const update = useCallback((patch: Partial<Session>) => {
    const next = { ...sessionRef.current, ...patch };
    sessionRef.current = next;
    setSession(next);
    saveSession(next);
  }, [saveSession]);

  const setBusy = useCallback((value: Busy) => { busyRef.current = value; setBusyState(value); }, []);

  /** Sets what the helper is doing. With `after`, it calms down to that line a few seconds later. */
  const say = useCallback((mood: Mood, line: string, after?: string) => {
    window.clearTimeout(calmTimer.current);
    setBuddy({ mood, line });
    if (after !== undefined) calmTimer.current = window.setTimeout(() => setBuddy({ mood: 'idle', line: after }), 7000);
  }, []);

  useEffect(() => {
    let active = true;
    void window.api.load().then((saved) => {
      if (!active) return;
      setSounds(saved.sounds);
      setSettings({ aiReady: saved.aiReady, ownKey: saved.ownKey, autoSearch: saved.autoSearch, remind: saved.remind, autoStart: saved.autoStart, sounds: saved.sounds });
      if (saved.session) {
        sessionRef.current = restoreJobIds({ ...EMPTY, ...saved.session });
        setSession(sessionRef.current);
        const name = sessionRef.current.profile?.name.split(' ')[0];
        if (name) setBuddy({ mood: 'idle', line: `Welcome back, ${name}.` });
      }
      setReady(true);
    }).catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; window.clearTimeout(calmTimer.current); };
  }, [attempt]);

  useEffect(() => {
    return window.api.onReminderOpen?.((id) => {
      const s = sessionRef.current;
      if (clearing.current || !s.profile || s.status === 'hired' || todayTask(s)?.id !== id) return;
      go('today');
      setReminderTarget({ id });
    });
  }, [go]);

  // Pausing invalidates this specific search, even if the user resumes before the boards reply.
  const cancelSearch = useCallback(() => {
    if (busyRef.current !== 'search') return;
    searchRun.current++;
    void window.api.cancelSearch?.().catch(() => say('tired', 'Could not stop pending AI requests.'));
    setBusy(null);
  }, [say, setBusy]);

  const search = useCallback(async (background = false) => {
    const profile = sessionRef.current.profile;
    const run = epoch.current;
    if (!profile || busyRef.current || clearing.current || sessionRef.current.status === 'hired') return false;
    const request = ++searchRun.current;
    automatic.current = background;
    const current = () => run === epoch.current && request === searchRun.current;
    setBusy('search');
    say('running', 'Running through job boards here and abroad…');
    try {
      let partial = false;
      let quota = 0;
      const jobs = await findJobs(profile, sessionRef.current.linkedin, (count) => say('thinking', `Reading ${count} job ads for you…`),
        () => { partial = true; }, current, (until) => { quota = until; }, sessionRef.current.jobs);
      if (!current()) return false;
      if (partial && !jobs.length) throw new Error('Some job boards are unavailable. Your previous results are still here.');
      retryAt.current = Math.max(quota, retryAt.current);
      update({ jobs, lastSearchAt: new Date().toISOString() });
      if (partial || quota) {
        const missing = partial ? ' Some job boards were unavailable.' : '';
        const unrated = quota ? ' The daily AI limit left some jobs unrated.' : '';
        say('idle', `Found ${jobs.length} jobs.${missing}${unrated}`);
        return false;
      }
      const strong = jobs.filter(isStrongMatch).length;
      speak(!jobs.length ? 'nothing' : isEarly(profile, sessionRef.current.linkedin) ? 'foundEarly' : 'found');
      if (!jobs.length) say('tired', `Nothing for “${profile.target_role}” right now.`, 'You can search again anytime.');
      else if (jobs.some((job) => job.fit == null)) say('idle', `AI scored ${jobs.filter(job => job.fit != null).length} of ${jobs.length} jobs. The rest are unrated.`);
      else if (isEarly(profile, sessionRef.current.linkedin)) say('happy', `Found ${jobs.length} possible jobs.`, 'See what they ask for. You do not have to choose yet.');
      else if (strong) say('happy', `Found ${jobs.length} jobs. ${strong} ${strong === 1 ? 'looks' : 'look'} right for you.`, 'Pick one and I will write the letter.');
      else say('happy', `Found ${jobs.length} jobs. No perfect fit yet.`, 'You can search again anytime.');
      return true;
    } catch (e) {
      if (!current()) return false;
      const until = (e as { retryAt?: number })?.retryAt;
      const retry = until && Number.isFinite(until) && until > Date.now() ? until : Date.now() + RETRY_AFTER_MS;
      retryAt.current = Math.max(retryAt.current, retry);
      say('tired', trouble(e, 'The AI did not answer. Try searching again later.'));
      return false;
    } finally {
      if (current()) setBusy(null);
    }
  }, [say, setBusy, update]);

  const makePlan = useCallback(async () => {
    const { profile, jobs, linkedin } = sessionRef.current;
    if (!profile || busyRef.current || clearing.current) return;
    const run = epoch.current;
    setBusy('plan');
    say('thinking', 'Working out your next 90 days…');
    try {
      // A new plan has new tasks, so its ticks start again. Ticks of the profile guide stay.
      const roadmap = await buildRoadmap(profile, jobs.find(job => job.fit != null), linkedin);
      if (run !== epoch.current) return;
      update({ roadmap, done: sessionRef.current.done.filter((key) => key.startsWith('profile:')) });
      say('happy', 'Your 90-day plan is ready.', 'Start with the three quick wins.');
    } catch (e) {
      if (run !== epoch.current) return;
      say('tired', trouble(e, "I couldn't finish the plan."), 'Try again from the Plan page.');
    } finally {
      if (run === epoch.current) setBusy(null);
    }
  }, [say, setBusy, update]);

  const draftLetter = useCallback(async (job: Job) => {
    const profile = sessionRef.current.profile;
    if (!profile || busyRef.current || clearing.current) return;
    const run = epoch.current;
    const origin = navigation.current;
    setBusy('letter');
    setBusyJobId(job.id);
    say('typing', `Writing to ${job.company}…`);
    try {
      const text = await writeLetter(profile, job);
      if (run !== epoch.current) return;
      const file = await window.api.saveLetter({ title: job.title, company: job.company, url: job.url, text });
      if (run !== epoch.current) return;
      const letter = { jobId: job.id, title: job.title, company: job.company, url: job.url, text, file, at: new Date().toISOString() };
      update({ letters: [letter, ...sessionRef.current.letters.filter((l) => l.jobId !== job.id)] });
      // A completed draft belongs in Letters, but should never close another screen or form.
      if (origin === navigation.current) {
        setLetterId(job.id);
        setView('letters');
      }
      speak('letter');
      say('happy', `The letter for ${job.company} is ready.`, 'Read it once before you send it.');
    } catch (e) {
      if (run !== epoch.current) return;
      say('tired', trouble(e, `I couldn't finish the letter for ${job.company}.`), 'Try again in a minute.');
    } finally {
      if (run === epoch.current) { setBusy(null); setBusyJobId(null); }
    }
  }, [say, setBusy, update]);

  const finishOnboarding = useCallback(async (linkedin: LinkedIn) => {
    if (busyRef.current || clearing.current) return false;
    const run = epoch.current;
    setBusy('profile');
    try {
      const profile = await buildProfile(linkedin);
      if (run !== epoch.current) return false;
      update({ linkedin, profile });
      setBusy(null);
      // An almost empty profile comes first: open on the guide that says what to add before coming back.
      setView(profileStage(linkedin.profileSteps) === 'new' ? 'linkedin' : 'today');
      void (async () => {
        const nextSearch = searchRun.current + 1;
        await search();
        if (searchRun.current === nextSearch && run === epoch.current && sessionRef.current.status !== 'hired' && Date.now() >= retryAt.current && !profile.job_ready && !sessionRef.current.roadmap) await makePlan();
      })();
      return true;
    } catch {
      if (run === epoch.current) setBusy(null);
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
      if (Date.now() - last >= SEARCH_EVERY_HOURS * 3600 * 1000) void search(true);
    };
    const first = window.setTimeout(check, 1500);
    const every = window.setInterval(check, 60 * 1000);
    return () => { window.clearTimeout(first); window.clearInterval(every); };
  }, [ready, search, settings.autoSearch, settings.aiReady]);

  // One reminder a day: a system notice with today's task, and the helper says it too.
  useEffect(() => {
    if (!ready || !settings.remind || resetting) return;
    let active = true;
    const check = async () => {
      const s = sessionRef.current;
      const task = s.profile && s.status !== 'hired' ? todayTask(s) : null;
      if (!task || busyRef.current) return; // wait until a search or a plan is finished, so its last words are not talked over
      const run = epoch.current;
      if (await window.api.remind(dayKey(), { title: "HireMe: your task for today", body: task.text, taskId: task.id }).catch(() => false)) {
        if (!active || epoch.current !== run || busyRef.current || sessionRef.current !== s) return;
        speak('task');
        say('idle', `Your task for today: ${task.short}.`.replace(/\.\.$/, '.'));
      }
    };
    const first = window.setTimeout(() => void check(), 4000);
    const every = window.setInterval(() => void check(), 60 * 1000);
    return () => { active = false; window.clearTimeout(first); window.clearInterval(every); };
  }, [ready, resetting, say, settings.remind]);

  const store = useMemo<Store>(() => ({
    settings, session, mood: buddy.mood, line: buddy.line, busy, busyJobId, view, letterId,
    reminderTarget, go, retryAt: retryAt.current,
    openLetter(jobId) { setLetterId(jobId); go('letters'); },
    async connect(key) {
      const reply = await window.api.connect(key).catch(() => ({ ok: false, message: 'Could not save the key. Check local storage and try again.' }));
      if (!reply.ok) return reply.message;
      if (busyRef.current === 'search') {
        cancelSearch();
        say('idle', 'AI key updated. Search again to use it.');
      }
      retryAt.current = 0;
      setSettings((s) => ({ ...s, aiReady: true, ownKey: true }));
      return null;
    },
    setAutoSearch(autoSearch) {
      if (!autoSearch && automatic.current && busyRef.current === 'search') {
        cancelSearch();
        say('idle', 'Automatic search stopped.');
      }
      setSettings((s) => ({ ...s, autoSearch }));
      saveOptions({ autoSearch });
    },
    setOption(name, on) {
      if (name === 'sounds') setSounds(on);
      setSettings((s) => ({ ...s, [name]: on }));
      saveOptions({ [name]: on });
    },
    finishOnboarding, search, draftLetter, makePlan, tell: say,
    // Coming back after working on the profile: read again, build the profile again from what is there now, and search again.
    async saveLinkedIn(linkedin) {
      if (busyRef.current || clearing.current) return false;
      const run = epoch.current;
      setBusy('profile');
      say('thinking', 'Reading what changed on your profile…');
      try {
        const profile = await buildProfile(linkedin);
        if (run !== epoch.current) return false;
        update({ linkedin, profile });
        setBusy(null);
        if (sessionRef.current.status === 'hired') say('idle', 'Profile updated. Job search is paused.');
        else await search();
        return run === epoch.current;
      } catch (e) {
        if (run !== epoch.current) return false;
        setBusy(null);
        say('tired', trouble(e, 'Could not update your profile. Try reading it again.'));
        return false;
      }
    },
    toggleDone(key) {
      const done = sessionRef.current.done;
      const ticked = !done.includes(key);
      update({ done: ticked ? [...done, key] : done.filter((k) => k !== key) });
      if (ticked && !busyRef.current) say('happy', 'One more done.', '');
    },
    setHired(hired) {
      if (hired) cancelSearch();
      update({ status: hired ? 'hired' : 'searching' });
      if (hired) speak('congrats');
      if (hired) say('celebrating', 'You got the job! I knew you would.', "I'm here when you want the next one.");
      else say('idle', 'Back on the hunt.');
    },
    async startOver() {
      if (clearing.current) return;
      clearing.current = true;
      epoch.current++;
      setResetting(true);
      setBusy(null);
      setBusyJobId(null);
      try {
        await reset();
      } catch {
        say('tired', 'Could not clear your saved work. Check local storage and try again.');
        return;
      } finally {
        clearing.current = false;
        setResetting(false);
      }
      retryAt.current = 0;
      setReminderTarget(null);
      window.clearTimeout(calmTimer.current);
      sessionRef.current = EMPTY;
      setSession(EMPTY);
      setBuddy({ mood: 'idle', line: '' });
      setView('today');
      setLetterId(null);
    },
  }), [settings, session, buddy, busy, busyJobId, view, letterId, finishOnboarding, search, draftLetter, makePlan, update, say, reset, saveOptions, setBusy, reminderTarget, go, cancelSearch]);

  if (loadFailed) return <main className="main" role="alert">
    Could not read your saved work. Check your local files and permissions.
    <button className="btn btn-primary" onClick={() => { setLoadFailed(false); setAttempt(attempt + 1); }}>Retry loading</button>
  </main>;
  if (!ready || resetting) return null;
  return (
    <StoreContext.Provider value={store}>
      {unsaved && <div className="save-warning" role="alert">
        Changes are not saved. Keep HireMe open and check local storage.
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => void retry()}>Retry saving</button>
      </div>}
      {settings.aiReady && session.profile ? <Shell /> : <Onboarding />}
    </StoreContext.Provider>
  );
}
