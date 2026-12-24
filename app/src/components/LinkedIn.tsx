import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Mood } from './Character';
import { useStore } from '../App';
import { readLinkedIn, type LinkedIn, type LinkedInPages, type PhoneGuide, type PhoneState, type ProfileStep } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import { profileLine, speak } from '../services/sound';
import { profileStage, profileStepId } from '../services/today';
import './LinkedIn.css';

const KEY = /Mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl';

const READING: Record<string, string> = {
  phone: 'Opening LinkedIn on your phone…',
  profile: 'Opening your profile…',
  applied: 'Reading the jobs you applied to…',
  picks: 'Reading the jobs LinkedIn picks for you…',
  ai: 'Making sense of what I read…',
};

/** The pages read on the phone, in order. */
const PHONE_PAGES = ['profile', 'applied', 'picks'];
const READING_WHAT: Record<string, string> = { profile: 'your profile', applied: 'the jobs you applied to', picks: 'the jobs LinkedIn picks for you' };

const FAILS: Record<string, [string, string]> = {
  closed: ['The LinkedIn window was closed.', 'Open it again when you are ready.'],
  blocked: ['LinkedIn did not show your pages.', 'Wait a few minutes, then try again.'],
  busy: ['A LinkedIn read is already in progress.', 'Wait for it to finish, then try again.'],
  cancelled: ['The read was cancelled.', 'Try again when you are ready.'],
  nothing: ['Nothing was copied.', 'Try again when you are ready.'],
  keychain: ['Your AI key is unavailable.', 'Unlock your system keychain and try again, or change your AI key in Settings or on the Start screen.'],
  ai: ['I could not make sense of what I read.', 'Try again in a minute.'],
  empty: ['I could not find your profile.', 'Check that LinkedIn on your phone shows your profile, then try again.'],
  tools: ['I could not get the phone tools.', 'Check your internet, then try again.'],
  gone: ['The phone is no longer connected.', 'The cable came out, or USB debugging was turned off. Plug it in again, then try again.'],
  locked: ['Your phone screen is locked.', 'Unlock it and keep it unlocked while I read, then try again.'],
  asleep: ['The phone screen turned off.', 'Wake the phone, unlock it and leave the screen on while I read, then try again.'],
  'other-app': ['Another app came in front on the phone.', 'Close it or go back to the home screen, and do not touch the phone while I read. Then try again.'],
  chooser: ['The phone is asking which app should open LinkedIn.', 'On the phone choose LinkedIn and tap Always, then try again.'],
  'cannot-read': ['I could not read the phone screen.', 'Unlock the phone, open LinkedIn and close the keyboard. Then try again.'],
  'no-linkedin': ['LinkedIn is not on this phone.', 'Install it from the Play Store and sign in, then try again.'],
  'signed-out': ['LinkedIn is not signed in on this phone.', 'Open LinkedIn on the phone, sign in, then try again.'],
  'phone-blocked': ['LinkedIn did not open the expected page.', 'Open LinkedIn on the phone, wait until your profile shows, then try again.'],
};

// How to switch USB debugging on, by phone maker.
const GUIDES: Record<PhoneGuide, string[]> = {
  xiaomi: [
    'Open Settings, then About phone.',
    'Tap “OS version” (on older phones “MIUI version”) 7 times, until it says you are a developer.',
    'Go back. Open Additional settings, then Developer options.',
    'Turn on USB debugging. Turn on “USB debugging (Security settings)” too, so I can scroll.',
  ],
  samsung: [
    'Open Settings, then About phone, then Software information.',
    'Tap “Build number” 7 times, until it says developer mode is on.',
    'Go back to Settings. Open Developer options at the bottom.',
    'Turn on USB debugging.',
  ],
  oppo: [
    'Open Settings, then About device, then Version.',
    'Tap “Build number” 7 times, until it says you are a developer.',
    'Go back. Open Additional settings (or System), then Developer options.',
    'Turn on USB debugging.',
  ],
  vivo: [
    'Open Settings, then More settings (or System management), then About phone.',
    'Tap “Software version” 7 times, until it says you are a developer.',
    'Go back one step. Open Developer options.',
    'Turn on USB debugging.',
  ],
  other: [
    'Open Settings, then About phone.',
    'Tap “Build number” 7 times, until it says you are a developer.',
    'Go back. Open System, then Developer options.',
    'Turn on USB debugging.',
  ],
};

type CopyPage = 'profile' | 'applied' | 'picks';
const COPY_ORDER: CopyPage[] = ['profile', 'applied', 'picks'];
const COPY: Record<CopyPage, { title: string; what: string; open: string }> = {
  profile: { title: 'First, your LinkedIn profile.', what: 'your LinkedIn profile', open: 'Open my profile' },
  applied: { title: 'Now the jobs you applied to.', what: 'the jobs you applied to', open: 'Open my applied jobs' },
  picks: { title: 'Last, the jobs LinkedIn picks for you.', what: 'the jobs LinkedIn picks for you', open: 'Open my job picks' },
};
type Stage =
  | { at: 'intro' }
  | { at: 'copy'; page: CopyPage; opened: boolean; got: Partial<Record<CopyPage, string[]>>; unsure?: boolean }
  | { at: 'signin' }
  | { at: 'phone'; phone: PhoneState | null; insist: boolean }
  | { at: 'reading'; step: string; onPhone?: boolean }
  | { at: 'done'; linkedin: LinkedIn; onPhone?: boolean; partial?: boolean }
  | { at: 'failed'; reason: string; onPhone?: boolean; page?: string; retry?: { pages: LinkedInPages; partial: boolean } };

/**
 * Runs one LinkedIn read from the user's Android phone on a USB cable: the app reads LinkedIn on the phone.
 * The owner made the phone the only way on 2026-12-14. The two older ways are still in this file and in
 * electron/linkedin.js, but no screen offers them: the user's own browser (they copy three pages) and a sign-in window inside the app.
 * On the first run the profile is all the app has to go on, so a read without one fails.
 */
export function useLinkedIn(first = false) {
  const [stage, setStage] = useState<Stage>({ at: 'intro' });
  const run = useRef(0);

  const understand = useCallback(async (pages: LinkedInPages, mine: number, phone?: { partial: boolean }) => {
    const show = (next: Stage) => { if (run.current === mine) setStage(next); };
    if (run.current !== mine) return;
    show({ at: 'reading', step: 'ai', onPhone: Boolean(phone) });
    try {
      const linkedin = await readLinkedIn(pages);
      const person = linkedin.name || linkedin.currentRole || linkedin.headline || linkedin.education || linkedin.skills.length;
      if ((first || phone) && !person) { show({ at: 'failed', reason: 'empty', onPhone: Boolean(phone) }); return; }
      const verdict = profileLine(linkedin.profileSteps ?? []);
      if (verdict && run.current === mine) speak(verdict); // "Your profile is blank", "Good profile"
      show({ at: 'done', linkedin, onPhone: Boolean(phone), partial: phone?.partial });
    } catch (error) {
      const locked = error instanceof Error && /keychain/i.test(error.message);
      // Keep the three pages only for an explicit retry on this screen.
      show({ at: 'failed', reason: locked ? 'keychain' : 'ai', onPhone: Boolean(phone),
        retry: phone ? { pages, partial: phone.partial } : undefined });
    }
  }, [first]);

  const retryAnalysis = () => {
    if (stage.at !== 'failed' || !stage.retry) return;
    const { pages, partial } = stage.retry;
    void understand(pages, ++run.current, { partial });
  };

  // ── Android phone on a USB cable ──
  const startPhone = useCallback(() => {
    run.current += 1;
    setStage({ at: 'phone', phone: null, insist: false });
  }, []);

  // While the cable screen is up, keep looking: no phone, debugging off, waiting for Allow, ready. It moves on by itself.
  const watchingPhone = stage.at === 'phone';
  useEffect(() => {
    if (!watchingPhone) return;
    let alive = true;
    let busy = false;
    const show = (phone: PhoneState) => {
      if (alive) setStage((now) => (now.at !== 'phone' || (now.phone?.step === phone.step && now.phone?.device === phone.device && now.phone?.name === phone.name && now.phone?.problem === phone.problem) ? now : { ...now, phone }));
    };
    const look = async () => {
      if (busy) return;
      busy = true;
      try {
        let phone = await window.api.phoneState();
        if (!alive) return;
        if (phone.step === 'tools') {
          show(phone);
          if (!(await window.api.phonePrepare())) { if (alive) setStage({ at: 'failed', reason: 'tools', onPhone: true }); return; }
          if (!alive) return;
          phone = await window.api.phoneState();
        }
        show(phone);
      } catch {
        if (alive) setStage({ at: 'failed', reason: 'gone', onPhone: true });
      } finally {
        busy = false;
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [watchingPhone]);

  const insistPhone = useCallback(() => setStage((now) => (now.at === 'phone' ? { ...now, insist: true } : now)), []);

  const readPhone = useCallback(async () => {
    if (stage.at !== 'phone' || stage.phone?.step !== 'ready' || stage.phone.problem || !stage.phone.device) return;
    const mine = run.current + 1;
    run.current = mine;
    const show = (next: Stage) => { if (run.current === mine) setStage(next); };
    show({ at: 'reading', step: 'phone', onPhone: true });
    const stop = window.api.onPhoneProgress((step) => show({ at: 'reading', step, onPhone: true }));
    try {
      const result = await window.api.phoneRead(stage.phone.device);
      if (run.current !== mine) return;
      if (!result.ok) { show({ at: 'failed', reason: result.reason === 'blocked' ? 'phone-blocked' : result.reason, onPhone: true, page: result.page }); return; }
      await understand(result.pages, mine, { partial: result.partial });
    } catch {
      show({ at: 'failed', reason: 'cannot-read', onPhone: true });
    } finally {
      stop();
    }
  }, [stage, understand]);

  // ── own browser ──
  const startCopy = useCallback(() => {
    run.current += 1;
    setStage({ at: 'copy', page: 'profile', opened: false, got: {} });
  }, []);

  const openPage = useCallback(async () => {
    if (stage.at !== 'copy') return;
    await window.api.linkedinOpenInBrowser(stage.page);
    setStage({ ...stage, opened: true });
  }, [stage]);

  const takePage = useCallback((lines: string[]) => {
    if (stage.at !== 'copy') return;
    void window.api.linkedinStopCopy();
    const got = { ...stage.got, [stage.page]: lines };
    const next = COPY_ORDER[COPY_ORDER.indexOf(stage.page) + 1];
    if (next) { setStage({ at: 'copy', page: next, opened: false, got }); return; }
    const pages: LinkedInPages = { profile: got.profile ?? [], applied: got.applied ?? [], archived: [], picks: got.picks ?? [] };
    if (!pages.profile.length && !pages.applied.length && !pages.picks.length) { setStage({ at: 'failed', reason: 'nothing' }); return; }
    void understand(pages, run.current);
  }, [stage, understand]);

  const waitingForCopy = stage.at === 'copy' && stage.opened;
  useEffect(() => {
    if (!waitingForCopy) return;
    let alive = true;
    const look = async () => {
      const copy = await window.api.linkedinCopied();
      if (!alive || !copy) return;
      if ('lines' in copy) takePage(copy.lines);
      else setStage((now) => (now.at === 'copy' && !now.unsure ? { ...now, unsure: true } : now));
    };
    const timer = window.setInterval(() => void look(), 800);
    window.addEventListener('focus', look);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('focus', look); };
  }, [waitingForCopy, takePage]);

  // A copy arrived that does not look like the page: the user can still say it is the right one.
  const takeAnyway = useCallback(async () => {
    const copy = await window.api.linkedinCopied(true);
    if (copy && 'lines' in copy) takePage(copy.lines);
  }, [takePage]);

  // ── sign-in window inside the app ──
  const start = useCallback(async () => {
    const mine = run.current + 1;
    run.current = mine;
    const show = (next: Stage) => { if (run.current === mine) setStage(next); };
    show({ at: 'signin' });
    const stop = window.api.onLinkedinProgress((step) => show(step === 'signin' ? { at: 'signin' } : { at: 'reading', step }));
    try {
      const result = await window.api.linkedinRead();
      if (!result.ok) { show({ at: 'failed', reason: result.reason }); return; }
      await understand(result.pages, mine);
    } catch {
      show({ at: 'failed', reason: 'ai' });
    } finally {
      stop();
    }
  }, [understand]);

  const cancel = useCallback(() => {
    run.current += 1; // whatever is still running is ignored from here on
    setStage({ at: 'intro' });
    void window.api.phoneCancel();
    void window.api.linkedinCancel();
    void window.api.linkedinStopCopy();
  }, []);

  useLayoutEffect(() => () => { run.current += 1; void window.api.phoneCancel(); void window.api.linkedinStopCopy(); }, []);
  return { stage, retryAnalysis, startPhone, insistPhone, readPhone, startCopy, openPage, takeAnyway, skipPage: () => takePage([]), start, cancel };
}

type Flow = ReturnType<typeof useLinkedIn>;
interface Button { label: string; run(): void }

function Guide({ guide }: { guide: PhoneGuide }) {
  return (
    <>
      <ol className="steps">{GUIDES[guide].map((step) => <li key={step}>{step}</li>)}</ol>
      <p className="meta">If you already see Developer options in Settings, start at step 3. I am watching: this moves on by itself.</p>
    </>
  );
}

/** The cable screen: what the helper says for what it sees on the USB port. */
function phoneView(flow: Flow, seen: PhoneState | null, insist: boolean): { mood: Mood; title: string; body: ReactNode } {
  if (!seen) return { mood: 'idle', title: 'Looking for your phone…', body: null };
  if (seen.step === 'tools') {
    return { mood: 'thinking', title: 'Getting the phone tools ready…', body: <p className="sub">One small download from Google, about 10 MB. Only the first time.</p> };
  }
  if (seen.step === 'ready' && seen.problem === 'locked') {
    return { mood: 'thinking', title: `Your ${seen.name} is connected, but its screen is locked.`, body: <p className="sub">Unlock the phone. I am watching: this moves on by itself.</p> };
  }
  if (seen.step === 'ready' && seen.problem === 'no-linkedin') {
    return { mood: 'thinking', title: `Your ${seen.name} is connected, but LinkedIn is not on it.`, body: <p className="sub">Install LinkedIn from the Play Store and sign in. I am watching: this moves on by itself.</p> };
  }
  if (seen.step === 'ready') {
    return {
      mood: 'happy',
      title: `Your ${seen.name} is connected.`,
      body: (
        <>
          <p className="sub">
            I open LinkedIn on the phone for about a minute and read your profile, the jobs you applied to and the jobs LinkedIn picks for you. Unlock the phone and leave it alone while I read.
          </p>
          <p className="meta">I only scroll. What I read goes to the AI, and is saved on this computer only.</p>
        </>
      ),
    };
  }
  if (seen.step === 'bridge-error') {
    return { mood: 'thinking', title: 'The Android connection service is unavailable.', body: <p className="sub">Close other Android tools and restart Android Debug Bridge (ADB) on this computer. HireMe will keep checking.</p> };
  }
  if (seen.step === 'usb-permission') {
    return { mood: 'thinking', title: 'This computer needs USB access.', body: <p className="sub">Check your system’s Android USB permissions, then reconnect the phone. HireMe will keep checking.</p> };
  }
  if (seen.step === 'offline') {
    return { mood: 'thinking', title: 'The USB connection is offline.', body: <p className="sub">Unlock the phone and reconnect the USB data cable. HireMe will check again automatically.</p> };
  }
  if (seen.step === 'select-usb') {
    return { mood: 'thinking', title: 'Connect one Android phone by USB.', body: <p className="sub">Disconnect other phones. I cannot read a wireless connection or an emulator. If only one phone is connected, update Android Platform Tools and try again.</p> };
  }
  if (seen.step === 'allow') {
    return { mood: 'looking', title: 'Look at your phone and tap Allow.', body: <p className="sub">Allow this computer only if you trust it. You can leave “Always allow” off.</p> };
  }
  if (seen.step === 'iphone') {
    return { mood: 'thinking', title: 'This is an iPhone.', body: <p className="sub">I can only read Android phones through the cable. Apple does not allow it on iPhones. Plug in an Android phone that has your LinkedIn. I am watching.</p> };
  }
  if (seen.step === 'debug-off') {
    return { mood: 'thinking', title: `I can see your ${seen.brand} phone. USB debugging is off.`, body: <Guide guide={seen.guide ?? 'other'} /> };
  }
  if (insist) return { mood: 'thinking', title: 'Then USB debugging is off, or the cable only charges.', body: <Guide guide="other" /> };
  return {
    mood: 'idle',
    title: 'Plug your Android phone into this computer.',
    body: (
      <>
        <p className="sub">Use its USB cable. I open LinkedIn on the phone and read it myself, so you copy nothing.</p>
        <p className="meta">
          Android phones only. Some cables only charge, so use the one that came with the phone.{' '}
          <button type="button" className="link" onClick={flow.insistPhone}>It is plugged in already</button>
        </p>
      </>
    ),
  };
}

/** What the helper says and shows at each point of the read. `first` is the first-run wording. */
export function linkedInView(flow: Flow, first = false): { mood: Mood; title: string; body: ReactNode } {
  const { stage } = flow;
  if (stage.at === 'phone') return phoneView(flow, stage.phone, stage.insist);
  if (stage.at === 'copy') {
    const { title, what } = COPY[stage.page];
    return {
      mood: stage.unsure ? 'thinking' : stage.opened ? 'looking' : 'idle',
      title,
      body: stage.opened ? (
        <>
          <ol className="steps">
            {stage.page === 'picks' && <li>In your browser, scroll the list of jobs down to its end, so every job is loaded.</li>}
            <li>{stage.page === 'picks' ? 'Click once on the page.' : 'In your browser, click once on the page.'}</li>
            <li>Press {KEY} + A, then {KEY} + C. That copies the page.</li>
            <li>Come back to this window.</li>
          </ol>
          <p className="meta" aria-live="polite">
            {stage.unsure
              ? `I see a copy, but it does not look like ${what}. Copy that page again, or press Use it anyway.`
              : 'I am watching. This moves on by itself when the copy arrives.'}
          </p>
        </>
      ) : (
        <p className="sub">I open {what} in your own browser, where you are already signed in. You copy the page, and I read the copy.</p>
      ),
    };
  }
  if (stage.at === 'signin') {
    return {
      mood: 'idle',
      title: 'Sign in to LinkedIn in the window that opened.',
      body: (
        <>
          <p className="sub">I wait here. When you are in, I start reading by myself. Your password goes to LinkedIn only. I never see it or save it.</p>
          <p className="meta">Google sign-in does not work in that window: Google refuses app windows. If you use Google for LinkedIn, press Cancel and choose Use my browser.</p>
        </>
      ),
    };
  }
  if (stage.at === 'reading') {
    // On the phone the helper swipes through a big phone while the real one is being read.
    const swiping = stage.onPhone && stage.step !== 'ai';
    const page = PHONE_PAGES.indexOf(stage.step) + 1;
    return {
      mood: swiping ? 'scrolling' : stage.onPhone ? 'thinking' : 'looking',
      title: 'Reading your LinkedIn…',
      body: (
        <p className="sub" aria-live="polite">
          {READING[stage.step] ?? READING.profile}{swiping && page > 0 && ` Page ${page} of ${PHONE_PAGES.length}.`}{swiping && ' Leave the phone alone for about a minute.'}
        </p>
      ),
    };
  }
  if (stage.at === 'failed') {
    const [title, text] = FAILS[stage.reason] ?? FAILS.ai;
    const during = stage.page && READING_WHAT[stage.page];
    return { mood: 'tired', title, body: <><p className="sub">{text}</p>
      {stage.retry && <p className="meta">You can unplug your phone. Retry analysis sends these pages to the AI again. Leaving this screen clears the import.</p>}
      {during && <p className="meta">It happened while I was reading {during}.</p>}</> };
  }
  if (stage.at === 'done') {
    const { applications, profileViews, jobPicks = [], name, currentRole, headline } = stage.linkedin;
    const identity = [name, currentRole || headline].filter(Boolean).join(' · ');
    const found = [
      applications.length ? `${applications.length} job ${applications.length === 1 ? 'application' : 'applications'}` : 'no job applications yet',
      profileViews === null ? '' : `${profileViews} profile ${profileViews === 1 ? 'view' : 'views'} in the last 7 days`,
      jobPicks.length ? `${jobPicks.length} ${jobPicks.length === 1 ? 'job' : 'jobs'} LinkedIn picks for you` : '',
    ].filter(Boolean);
    const last = found.pop();
    return {
      mood: 'happy',
      title: 'Got it.',
      body: (
        <>
          <p className="sub"><strong>{identity || 'Name and role unavailable'}</strong></p>
          <p className="sub">I found {found.length ? `${found.join(', ')} and ${last}` : last}.{stage.partial && ' I could only read the top of each page, because this phone does not let me scroll. On a Xiaomi, Redmi or Poco phone turn on “USB debugging (Security settings)” in Developer options, then read again.'}</p>
          {stage.onPhone && <p className="meta">Check that this is your profile before continuing. You can turn USB debugging off now.</p>}
        </>
      ),
    };
  }
  return {
    mood: 'idle',
    title: first ? 'All I need is your LinkedIn.' : 'Let me read your LinkedIn.',
    body: (
      <>
        <p className="sub">
          Plug in your Android phone with its USB cable. I open LinkedIn on the phone and read your profile, the jobs you applied to and the jobs LinkedIn picks for you. You type and copy nothing.
          {first ? ' From them I work out the job you want.' : ' Then my advice fits you, not just anyone.'}
        </p>
        <p className="meta">You need an Android phone with the LinkedIn app, and its USB cable. What I read goes to the AI, and is saved on this computer only.</p>
      </>
    ),
  };
}

/** The main button for the current point of the read, if there is one. */
export function linkedInAction(flow: Flow, onDone: (linkedin: LinkedIn) => void): Button | null {
  const { stage } = flow;
  if (stage.at === 'intro') return { label: 'Connect my phone', run: flow.startPhone };
  if (stage.at === 'phone') return stage.phone?.step === 'ready' && stage.phone.device && !stage.phone.problem ? { label: 'Read my LinkedIn', run: () => void flow.readPhone() } : null;
  if (stage.at === 'copy' && !stage.opened) return { label: COPY[stage.page].open, run: () => void flow.openPage() };
  if (stage.at === 'failed' && stage.retry) return { label: 'Retry analysis', run: flow.retryAnalysis };
  if (stage.at === 'failed') return { label: 'Try again', run: stage.onPhone ? flow.startPhone : flow.cancel };
  if (stage.at === 'done') return { label: 'Continue', run: () => onDone(stage.linkedin) };
  return null;
}

/** The quieter buttons beside the main one. On the first run the profile page cannot be skipped. */
export function linkedInExtras(flow: Flow, first = false): Button[] {
  const { stage } = flow;
  if ((stage.at === 'done' && stage.onPhone) || (stage.at === 'failed' && stage.retry)) {
    return [{ label: 'Discard import', run: flow.cancel }, { label: 'Read again', run: flow.startPhone }];
  }
  if (stage.at === 'signin' || stage.at === 'reading' || (!first && stage.at === 'phone')) return [{ label: 'Cancel', run: flow.cancel }];
  if (stage.at === 'copy') {
    const again: Button[] = stage.opened ? [{ label: 'Open it again', run: () => void flow.openPage() }] : [];
    const anyway: Button[] = stage.unsure ? [{ label: 'Use it anyway', run: () => void flow.takeAnyway() }] : [];
    const skip: Button[] = first && stage.page === 'profile' ? [] : [{ label: 'Skip this page', run: flow.skipPage }];
    return [...again, ...anyway, ...skip];
  }
  return [];
}

function ReadFlow({ onDone, onClose }: { onDone(linkedin: LinkedIn): Promise<void>; onClose?: () => void }) {
  const { tell, busy } = useStore();
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const flow = useLinkedIn();
  const view = linkedInView(flow);
  const action = linkedInAction(flow, async (linkedin) => {
    if (busy || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try { await onDone(linkedin); }
    finally { submitting.current = false; setSaving(false); }
  });
  const at = flow.stage.at;
  useEffect(() => tell(view.mood, view.title), [tell, view.mood, view.title]);
  return (
    <section className="read-flow">
      <h2 aria-live="polite">{view.title}</h2>
      {view.body}
      <div className="actions">
        {action && <button type="button" className="btn btn-primary" disabled={at === 'done' && (saving || Boolean(busy))} onClick={action.run}>{saving ? 'Updating…' : action.label}</button>}
        {at === 'done' && busy && !saving && <p role="status">Finish the current task before continuing.</p>}
        {linkedInExtras(flow).map((extra) => <button key={extra.label} type="button" className="btn btn-quiet" disabled={saving} onClick={extra.run}>{extra.label}</button>)}
        {onClose && (at === 'intro' || (flow.stage.at === 'failed' && !flow.stage.retry)) && <button type="button" className="btn btn-quiet" onClick={onClose}>Not now</button>}
      </div>
    </section>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Text to paste on LinkedIn, with a Copy button. */
function Paste({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    setStatus('copying');
    const ok = await window.api.copyText(text).catch(() => false);
    setStatus(ok ? 'copied' : 'failed');
  };
  return (
    <div className="guide-write">
      <div>
        <p>{text}</p>
        {status === 'failed' && <p role="alert" className="error">Could not copy. Select the text above and press {KEY} + C, or try again.</p>}
      </div>
      <button type="button" className="btn btn-quiet btn-sm" disabled={status === 'copying'} onClick={copy} aria-live="polite">
        {status === 'copied' ? 'Copied' : status === 'copying' ? 'Copying…' : 'Copy'}
      </button>
    </div>
  );
}

/** One part of the profile guide: tick it when it is done, and copy the text written for it. */
function GuideRow({ step }: { step: ProfileStep }) {
  const { session, toggleDone } = useStore();
  const id = profileStepId(step.part);
  const done = step.done || session.done.includes(id);
  return (
    <li className="guide">
      <label className="check">
        <input type="checkbox" checked={done} disabled={step.done} onChange={() => toggleDone(id)} />
        <span>{step.part}</span>
      </label>
      {step.done ? <p className="meta guide-more">Already on your profile.</p> : !done && (
        <div className="guide-more">
          <p className="sub">{step.do}</p>
          {step.write && <Paste key={step.write} text={step.write} />}
        </div>
      )}
    </li>
  );
}

const peopleSearch = (words: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(words)}`;
const companySearch = (name: string) => `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(name)}`;
const open = (url: string) => void window.api.openUrl(url);

interface Contact { who: string; why: string; links: [label: string, url: string][] }

/** One kind of person or one company to add to the network, with the LinkedIn searches that find them. */
function ContactRow({ contact }: { contact: Contact }) {
  return (
    <li className="applied">
      <div>
        <strong>{contact.who}</strong>
        <p className="meta">{contact.why}</p>
      </div>
      <div className="actions">
        {contact.links.map(([label, url]) => <button key={label} type="button" className="btn btn-quiet btn-sm" onClick={() => open(url)}>{label}</button>)}
      </div>
    </li>
  );
}

/**
 * Who to add to the network, worked out from what is known: the person's school, the companies on their job list
 * and the AI's ideas for their field. Every button opens LinkedIn's own search, so no name is made up here.
 */
function Network({ data }: { data: LinkedIn }) {
  const { session } = useStore();
  const role = session.profile?.target_role ?? '';
  const first = (session.profile?.name ?? data.name).split(' ')[0];
  const school = data.school ?? '';
  const field = data.field ?? '';

  const campus: Contact[] = school ? [
    { who: `Teachers at ${school}`, why: 'Pick professors and lecturers with a full profile and many followers. Their posts teach you, and their contacts open doors.', links: [['Find teachers', peopleSearch(`"${school}" (professor OR lecturer)`)]] },
    { who: `Seniors from ${school}`, why: `They walked your road a few years ago${field ? ` and now work in ${field}` : ''}. Ask one how they got the first job.`, links: [['Find seniors', peopleSearch(`"${school}" ${field || role}`.trim())]] },
    { who: `Batchmates and juniors at ${school}`, why: 'Grow together: share notes, projects and job news. Today\'s batchmate is tomorrow\'s referral.', links: [['Find batchmates', peopleSearch(`"${school}" student ${field}`.trim())]] },
  ] : [];

  // The companies with the best-fitting jobs on the list: at most five, each once.
  const companies: Contact[] = [];
  for (const job of session.jobs) {
    if (companies.length === 5 || (job.fit ?? 0) < 6) break;
    if (!job.company || companies.some((c) => c.who === job.company)) continue;
    companies.push({
      who: job.company,
      why: `Hiring for ${job.title} now. Follow the page for job news, and connect with people who work there.`,
      links: [['Company page', companySearch(job.company)], ['People there', peopleSearch(`"${job.company}"`)]],
    });
  }

  const ideas: Contact[] = (data.follow ?? []).map((idea) => ({ who: sentence(idea.who), why: idea.why, links: [['Find on LinkedIn', peopleSearch(idea.search)]] }));
  if (!campus.length && !companies.length && !ideas.length) return null;

  const from = school ? ` from ${school}${field ? ` (${field})` : ''}` : '';
  const aim = role ? ` I am aiming for ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role} role.` : '';
  const note = `Hello, I am ${first}${from}.${aim} I would be glad to connect and learn from your posts. Thank you.`;
  return (
    <section>
      <h2>Build your network</h2>
      <p className="sub">Jobs come through people. Each button opens real people or companies on LinkedIn. Follow or connect with two or three from each row.</p>
      {campus.length > 0 && (<><h3>From your campus</h3><ul className="rows">{campus.map((c) => <ContactRow key={c.who} contact={c} />)}</ul></>)}
      {companies.length > 0 && (<><h3>Companies hiring people like you</h3><ul className="rows">{companies.map((c) => <ContactRow key={c.who} contact={c} />)}</ul></>)}
      {ideas.length > 0 && (<><h3>In your field</h3><ul className="rows">{ideas.map((c) => <ContactRow key={c.who} contact={c} />)}</ul></>)}
      <h3>What to write when you connect</h3>
      <p className="sub">Personalize this note before sending your request.</p>
      <Paste key={note} text={note} />
    </section>
  );
}

export function LinkedInPage() {
  const { session, saveLinkedIn } = useStore();
  const [reading, setReading] = useState(false);
  const data = session.linkedin;

  if (!data || reading) {
    return (
      <div className="view">
        <h1>LinkedIn</h1>
        <ReadFlow onDone={async (linkedin) => { if (await saveLinkedIn(linkedin)) setReading(false); }} onClose={data ? () => setReading(false) : undefined} />
      </div>
    );
  }

  const steps = data.profileSteps ?? [];
  const stepsDone = steps.filter((step) => step.done || session.done.includes(profileStepId(step.part))).length;
  const closed = data.applications.filter((a) => /reject|not selected|closed|no longer/i.test(a.status)).length;
  const facts: [string, string][] = [
    ['Profile views, last 7 days', data.profileViews == null ? 'Not shown' : String(data.profileViews)],
    ['Search appearances', data.searchAppearances == null ? 'Not shown' : String(data.searchAppearances)],
    ['Jobs applied to', String(data.applications.length)],
    ['Jobs LinkedIn picks for you', String((data.jobPicks ?? []).length)],
    ['Not selected or closed', String(closed)],
  ];
  return (
    <div className="view linkedin-view">
      <header className="section-head">
        <div>
          <span className="page-label">Profile guide</span>
          <h1>LinkedIn</h1>
          <p className="sub">Last imported {ago(data.readAt)}.</p>
        </div>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setReading(true)}>Read again</button>
      </header>

      {profileStage(steps) === 'new' && (
        <section className="first-step">
          <h2>First, develop your profile</h2>
          <p className="sub">
            Complete the steps below on LinkedIn. Then reconnect your phone and import your updates for more accurate job matches.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => setReading(true)}>Import profile updates</button>
        </section>
      )}

      <dl className="read-facts">
        {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="num">{value}</dd></div>)}
      </dl>

      {steps.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Organize your profile</h2>
            <span className="sub"><strong className="num">{stepsDone} of {steps.length}</strong> done</span>
          </div>
          <p className="sub">Check off each step after you update it on LinkedIn.</p>
          <ul className="rows">{steps.map((step) => <GuideRow key={step.part} step={step} />)}</ul>
        </section>
      )}

      <Network data={data} />

      {steps.length === 0 && data.tips.length > 0 && (
        <section>
          <h2>Do these first</h2>
          <ol className="steps">{data.tips.map((tip) => <li key={tip}>{tip}</li>)}</ol>
        </section>
      )}

      {steps.length === 0 && data.missing.length > 0 && (
        <section>
          <h2>Missing on your profile</h2>
          <ul className="tags">{data.missing.map((part) => <li key={part}>{sentence(part)}</li>)}</ul>
        </section>
      )}

      <section>
        <h2>Jobs you applied to</h2>
        {data.applications.length ? (
          <ul className="rows">
            {data.applications.map((a, i) => (
              <li key={`${a.title}-${a.company}-${i}`} className="applied">
                <div>
                  <strong>{a.title}</strong>
                  <p className="meta">{[a.company, a.when].filter(Boolean).join(' · ')}</p>
                </div>
                <span className="sub">{sentence(a.status)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty"><p className="sub">LinkedIn shows no job applications yet. When you apply there, read again and I will track them.</p></div>
        )}
      </section>

    </div>
  );
}
