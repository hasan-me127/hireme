import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Mood } from './Character';
import { useStore } from '../App';
import { readLinkedIn, type LinkedIn, type LinkedInPages } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import './LinkedIn.css';

const KEY = /Mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl';

const READING: Record<string, string> = {
  profile: 'Opening your profile…',
  applied: 'Reading the jobs you applied to…',
  archived: 'Checking the jobs that closed…',
  picks: 'Reading the jobs LinkedIn picks for you…',
  ai: 'Making sense of what I read…',
};

const FAILS: Record<string, [string, string]> = {
  closed: ['The LinkedIn window was closed.', 'Open it again when you are ready.'],
  blocked: ['LinkedIn did not show your pages.', 'Wait a few minutes, then try again.'],
  busy: ['The LinkedIn window is already open.', 'Finish there, or close it and try again.'],
  nothing: ['Nothing was copied.', 'Try again when you are ready.'],
  ai: ['I could not make sense of what I read.', 'Try again in a minute.'],
  empty: ['I could not find your profile in that copy.', 'Sign in to LinkedIn in your browser, then copy your profile page again.'],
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
  | { at: 'reading'; step: string }
  | { at: 'done'; linkedin: LinkedIn }
  | { at: 'failed'; reason: string };

/**
 * Runs one LinkedIn read. Two ways in: the user's own browser (they copy three pages, the app reads the copies),
 * or a sign-in window inside the app (the app reads the pages by itself).
 * On the first run the profile is all the app has to go on, so a read without one fails.
 */
export function useLinkedIn(first = false) {
  const [stage, setStage] = useState<Stage>({ at: 'intro' });
  const run = useRef(0);

  const understand = useCallback(async (pages: LinkedInPages, mine: number) => {
    const show = (next: Stage) => { if (run.current === mine) setStage(next); };
    show({ at: 'reading', step: 'ai' });
    try {
      const linkedin = await readLinkedIn(pages);
      const person = linkedin.name || linkedin.currentRole || linkedin.headline || linkedin.education || linkedin.skills.length;
      show(first && !person ? { at: 'failed', reason: 'empty' } : { at: 'done', linkedin });
    } catch {
      show({ at: 'failed', reason: 'ai' });
    }
  }, [first]);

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
    void window.api.linkedinCancel();
    void window.api.linkedinStopCopy();
  }, []);

  useEffect(() => () => { run.current += 1; void window.api.linkedinStopCopy(); }, []);
  return { stage, startCopy, openPage, takeAnyway, skipPage: () => takePage([]), start, cancel };
}

type Flow = ReturnType<typeof useLinkedIn>;
interface Button { label: string; run(): void }

/** What the helper says and shows at each point of the read. `first` is the first-run wording. */
export function linkedInView({ stage }: Flow, first = false): { mood: Mood; title: string; body: ReactNode } {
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
    return { mood: 'looking', title: 'Reading your LinkedIn…', body: <p className="sub" aria-live="polite">{READING[stage.step] ?? READING.profile}</p> };
  }
  if (stage.at === 'failed') {
    const [title, text] = FAILS[stage.reason] ?? FAILS.ai;
    return { mood: 'tired', title, body: <p className="sub">{text}</p> };
  }
  if (stage.at === 'done') {
    const { applications, profileViews, jobPicks = [] } = stage.linkedin;
    const found = [
      applications.length ? `${applications.length} job ${applications.length === 1 ? 'application' : 'applications'}` : 'no job applications yet',
      profileViews === null ? '' : `${profileViews} profile ${profileViews === 1 ? 'view' : 'views'} in the last 7 days`,
      jobPicks.length ? `${jobPicks.length} ${jobPicks.length === 1 ? 'job' : 'jobs'} LinkedIn picks for you` : '',
    ].filter(Boolean);
    const last = found.pop();
    return { mood: 'happy', title: 'Got it.', body: <p className="sub">I found {found.length ? `${found.join(', ')} and ${last}` : last}.</p> };
  }
  return {
    mood: 'idle',
    title: first ? 'All I need is your LinkedIn.' : 'Let me read your LinkedIn.',
    body: (
      <>
        <p className="sub">
          The easy way: I open LinkedIn in your own browser, where you are already signed in, also with Google. You copy three pages and I read them: your profile, the jobs you applied to and the jobs LinkedIn picks for you.
          {first ? ' From them I work out the job you want.' : ' Then my advice fits you, not just anyone.'}
        </p>
        <p className="meta">What I read goes to the AI, and is saved on this computer only.</p>
      </>
    ),
  };
}

/** The main button for the current point of the read, if there is one. */
export function linkedInAction(flow: Flow, onDone: (linkedin: LinkedIn) => void): Button | null {
  const { stage } = flow;
  if (stage.at === 'intro') return { label: 'Use my browser', run: flow.startCopy };
  if (stage.at === 'copy' && !stage.opened) return { label: COPY[stage.page].open, run: () => void flow.openPage() };
  if (stage.at === 'failed') return { label: 'Try again', run: flow.cancel };
  if (stage.at === 'done') return { label: 'Continue', run: () => onDone(stage.linkedin) };
  return null;
}

/** The quieter buttons beside the main one. On the first run the profile page cannot be skipped. */
export function linkedInExtras(flow: Flow, first = false): Button[] {
  const { stage } = flow;
  if (stage.at === 'intro') return [{ label: 'Sign in here instead', run: () => void flow.start() }];
  if (stage.at === 'signin') return [{ label: 'Cancel', run: flow.cancel }];
  if (stage.at === 'copy') {
    const again: Button[] = stage.opened ? [{ label: 'Open it again', run: () => void flow.openPage() }] : [];
    const anyway: Button[] = stage.unsure ? [{ label: 'Use it anyway', run: () => void flow.takeAnyway() }] : [];
    const skip: Button[] = first && stage.page === 'profile' ? [] : [{ label: 'Skip this page', run: flow.skipPage }];
    return [...again, ...anyway, ...skip];
  }
  return [];
}

function ReadFlow({ onDone, onClose }: { onDone(linkedin: LinkedIn): void; onClose?: () => void }) {
  const { tell } = useStore();
  const flow = useLinkedIn();
  const view = linkedInView(flow);
  const action = linkedInAction(flow, onDone);
  const at = flow.stage.at;
  useEffect(() => tell(view.mood, view.title), [tell, view.mood, view.title]);
  return (
    <section className="read-flow">
      <h2>{view.title}</h2>
      {view.body}
      <div className="actions">
        {action && <button type="button" className="btn btn-primary" onClick={action.run}>{action.label}</button>}
        {linkedInExtras(flow).map((extra) => <button key={extra.label} type="button" className="btn btn-quiet" onClick={extra.run}>{extra.label}</button>)}
        {onClose && (at === 'intro' || at === 'failed') && <button type="button" className="btn btn-quiet" onClick={onClose}>Not now</button>}
      </div>
    </section>
  );
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function LinkedInPage() {
  const { session, saveLinkedIn } = useStore();
  const [reading, setReading] = useState(false);
  const data = session.linkedin;

  if (!data || reading) {
    return (
      <div className="view">
        <h1>LinkedIn</h1>
        <ReadFlow onDone={(linkedin) => { saveLinkedIn(linkedin); setReading(false); }} onClose={data ? () => setReading(false) : undefined} />
      </div>
    );
  }

  const closed = data.applications.filter((a) => /reject|not selected|closed|no longer/i.test(a.status)).length;
  const facts: [string, string][] = [
    ['Profile views, last 7 days', data.profileViews === null ? 'Not shown' : String(data.profileViews)],
    ['Search appearances', data.searchAppearances === null ? 'Not shown' : String(data.searchAppearances)],
    ['Jobs applied to', String(data.applications.length)],
    ['Jobs LinkedIn picks for you', String((data.jobPicks ?? []).length)],
    ['Not selected or closed', String(closed)],
  ];
  return (
    <div className="view">
      <h1>LinkedIn</h1>
      <p className="sub lead">Read from your LinkedIn {ago(data.readAt)}.</p>

      <dl className="facts facts-wide read-facts">
        {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="num">{value}</dd></div>)}
      </dl>

      {data.tips.length > 0 && (
        <section>
          <h2>Do these first</h2>
          <ol className="steps">{data.tips.map((tip) => <li key={tip}>{tip}</li>)}</ol>
        </section>
      )}

      {data.missing.length > 0 && (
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

      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setReading(true)}>Read again</button>
    </div>
  );
}
