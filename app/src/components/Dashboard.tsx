import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Character } from './Character';
import { JobRow } from './JobCard';
import { LinkedInPage } from './LinkedIn';
import { Settings } from './Setup';
import { Brand, SEARCH_EVERY_HOURS, useStore, type View } from '../App';
import { isEarly } from '../services/aiClient';
import { Jobs } from './Jobs';
import { Plan, Profile, Letters } from './Career';
import { Landscape } from './Landscape';
import { Check, Empty } from './Elements';
import { ago } from '../services/jobSearch';
import { profileStage, profileStepId, todayTask } from '../services/today';
import './Dashboard.css';

const STRONG_FIT = 8;

const icon = (children: ReactNode) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

const NAV: { view: View; label: string; icon: ReactNode }[] = [
  {
    view: 'today',
    label: 'Today',
    icon: icon(
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800" />
      </>,
    ),
  },
  {
    view: 'jobs',
    label: 'Jobs',
    icon: icon(
      <>
        <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
        <path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3 13h18" />
      </>,
    ),
  },
  {
    view: 'letters',
    label: 'Letters',
    icon: icon(
      <>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="m3.5 7.5 8.5 6 8.5-6" />
      </>,
    ),
  },
  { view: 'plan', label: 'Plan', icon: icon(<path d="M5 21V4h12l-2.5 4.5L17 13H5" />) },
  {
    view: 'linkedin',
    label: 'LinkedIn',
    icon: icon(
      <>
        <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
        <circle cx="9" cy="10.5" r="2" />
        <path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M15 9.5h3M15 13h3" />
      </>,
    ),
  },
  {
    view: 'profile',
    label: 'Profile',
    icon: icon(
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20.5c.8-3.800 3.800-6 7.5-6s6.700 2.200 7.5 6" />
      </>,
    ),
  },
];
const SETTINGS_ICON = icon(
  <>
    <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
    <circle cx="16" cy="7" r="2.5" />
    <circle cx="8" cy="17" r="2.5" />
  </>,
);

export function Shell() {
  const { view, go, session, reminderTarget } = useStore();
  const person = session.profile;
  const initials = person?.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join('')
    .toUpperCase();
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const title = page.current?.querySelector('h1');
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
  }, [view]);
  useEffect(() => {
    page.current?.scrollTo(0, 0);
  }, [view, session.status]);
  useEffect(() => {
    if (!reminderTarget) return;
    const tasks = page.current?.querySelectorAll<HTMLInputElement>('[data-task-id]');
    const target = Array.from(tasks ?? []).find((item) => item.dataset.taskId === reminderTarget.id);
    target?.focus();
    target?.scrollIntoView({ block: 'center' });
  }, [reminderTarget]);
  return (
    <div className="shell">
      <button type="button" className="skip" onClick={() => page.current?.focus()}>
        Skip to content
      </button>
      <nav className="rail" aria-label="Main">
        <Brand className="brand" />
        <span className="rail-label">Workspace</span>
        {NAV.map((item) => (
          <button
            key={item.view}
            aria-label={item.label}
            type="button"
            className="rail-item"
            aria-current={view === item.view ? 'page' : undefined}
            onClick={() => go(item.view)}
          >
            {item.icon}
            {item.label}
            {item.view === 'letters' && session.letters.length > 0 && (
              <span className="rail-count num">{session.letters.length}</span>
            )}
          </button>
        ))}
        <button
          type="button"
          title="Settings"
          className="rail-item rail-last"
          aria-current={view === 'settings' ? 'page' : undefined}
          onClick={() => go('settings')}
        >
          {SETTINGS_ICON}
          Settings
        </button>
        <div className="identity">
          <b aria-hidden="true">{initials}</b>
          <div>
            <strong>{person?.name}</strong>
            <small>{person?.target_role}</small>
          </div>
        </div>
      </nav>

      <Helper />
      <main tabIndex={-1} className="main" ref={page}>
        {view === 'today' && <Today />}
        {view === 'jobs' && <Jobs />}
        {view === 'letters' && <Letters />}
        {view === 'plan' && <Plan />}
        {view === 'linkedin' && <LinkedInPage />}
        {view === 'profile' && <Profile />}
        {view === 'settings' && <Settings />}
      </main>
    </div>
  );
}

function Helper() {
  const { mood, line, busy, session, settings, search, retryAt } = useStore();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const hired = session.status === 'hired';
  const last = session.lastSearchAt ? new Date(session.lastSearchAt).getTime() : 0;
  const hoursLeft = Math.max(1, Math.ceil((last + SEARCH_EVERY_HOURS * 3600 * 1000 - Date.now()) / 3600000));
  let when = '';
  if (hired) when = 'Search is paused.';
  else if (busy === 'search') when = '';
  else if (!settings.autoSearch)
    when = last ? `Last search ${ago(session.lastSearchAt)}. Auto search is off.` : 'Auto search is off.';
  else if (retryAt > Math.max(Date.now(), last + SEARCH_EVERY_HOURS * 3600000)) {
    when = `Next automatic attempt after ${new Date(retryAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`;
  } else if (!last) when = session.jobs.length ? 'Showing saved jobs.' : 'No search yet.';
  else when = `Last search ${ago(session.lastSearchAt)}. Next one in about ${hoursLeft} h.`;

  return (
    <aside className="helper" aria-label="Your helper">
      <div className="stage">
        <Character mood={mood} />
      </div>
      <div>
        <p className="helper-line" aria-live="polite">
          {line || (hired ? 'Enjoy the new job.' : "I'm keeping watch.")}
        </p>
        {when && <p className="meta">{when}</p>}
      </div>
      <button
        type="button"
        className="btn btn-primary helper-go"
        onClick={() => void search()}
        disabled={busy !== null || hired}
      >
        {icon(
          <>
            <circle cx="10" cy="10" r="6.5" />
            <path d="M15 15l6 6" />
          </>,
        )}
        {busy === 'search' ? 'Searching…' : 'Search now'}
      </button>
    </aside>
  );
}

function Today() {
  const { session, busy, go, makePlan, setHired } = useStore();
  const name = session.profile?.name.split(' ')[0] ?? '';
  const hour = new Date().getHours();
  const hello =
    hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
  const top = session.jobs.slice(0, 4);
  const task = todayTask(session);
  const wins = session.roadmap?.quick_wins ?? [];
  const steps = session.linkedin?.profileSteps ?? [];
  const nextStep = steps.find((step) => !step.done && !session.done.includes(profileStepId(step.part)));

  const hired = session.status === 'hired';
  const early = isEarly(session.profile, session.linkedin);

  const strong = session.jobs.filter((job) => (job.fit ?? 0) >= STRONG_FIT).length;
  const completed = wins.filter((_, i) => session.done.includes(`quick:${i}`)).length;
  return (
    <div className="view today">
      <header className="greeting">
        <Landscape />
        <time>
          {new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </time>
        <h1>{hired ? `You got the job, ${name}.` : `${hello}, ${name}.`}</h1>
        <p className="sub lead">
          {hired
            ? 'The search is paused. Your jobs, letters and plan are still here.'
            : busy === 'search'
              ? 'I am out looking. Results in a moment.'
              : profileStage(steps) === 'new'
                ? 'Start with your LinkedIn profile. When it is filled in, come back and let me read it again: then I find better jobs for you.'
                : session.jobs.length && early
                  ? `${session.jobs.length} possible jobs to look at. You are at the start, so you do not have to choose yet.`
                  : session.jobs.length
                    ? `${session.jobs.length} job${session.jobs.length === 1 ? '' : 's'} on your list for ${session.profile?.target_role}.`
                    : 'No jobs on your list yet.'}
        </p>
      </header>
      <dl className="metrics">
        <div>
          <dt>
            <span aria-hidden="true">{NAV[1].icon}</span>Jobs found
          </dt>
          <dd className="num">{session.jobs.length}</dd>
        </div>
        <div>
          <dt>
            <span aria-hidden="true">{NAV[0].icon}</span>
            {early ? 'Within reach' : 'Strong fits'}
          </dt>
          <dd className="num">{strong}</dd>
        </div>
        <div>
          <dt>
            <span aria-hidden="true">{NAV[2].icon}</span>Letters written
          </dt>
          <dd className="num">{session.letters.length}</dd>
        </div>
        <div>
          <dt>
            <span aria-hidden="true">{NAV[3].icon}</span>Readiness
          </dt>
          <dd className="num">{session.profile?.readiness_score ?? 0}/10</dd>
        </div>
      </dl>
      <div className="daily-grid">
        <section>
          <div className="section-head">
            <h2>{early ? 'Possible job opportunities' : 'Best fits'}</h2>
            {session.jobs.length > 0 && (
              <button type="button" className="link" onClick={() => go('jobs')}>
                All {session.jobs.length} jobs
              </button>
            )}
          </div>
          {top.length ? (
            <ul className="rows">
              {top.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </ul>
          ) : busy === 'search' ? (
            <Empty title="Looking…">I am running through job boards in Bangladesh and abroad.</Empty>
          ) : (
            <Empty title="Nothing here yet">
              {session.status === 'hired'
                ? 'Choose Keep searching on Today to resume.'
                : 'Press Search now and I will run through the job boards.'}
            </Empty>
          )}
        </section>

        <div className="daily-side">
          <section>
            <div className="section-head">
              <h2>Today’s focus</h2>
              {session.roadmap && (
                <button type="button" className="link" onClick={() => go('plan')}>
                  Whole plan
                </button>
              )}
            </div>
            {wins.length > 0 && (
              <div className="wins">
                <span>
                  {completed} of {wins.length} quick wins
                </span>
                <progress value={completed} max={wins.length} aria-label="Quick wins" />
              </div>
            )}
            {session.roadmap ? (
              <ul className="rows">
                {wins.map((win, i) => (
                  <Check key={i} id={`quick:${i}`}>
                    {win}
                  </Check>
                ))}
                {task?.from === 'plan' && !task.id.startsWith('quick:') && (
                  <Check key={task.id} id={task.id}>
                    {task.text}
                  </Check>
                )}
                {!task && <li>All plan tasks complete.</li>}
              </ul>
            ) : (
              <div className="empty">
                <p className="sub">A 90-day plan gives you three small things to do each day.</p>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => void makePlan()}
                  disabled={busy !== null}
                >
                  {busy === 'plan' ? 'Planning…' : 'Make my plan'}
                </button>
              </div>
            )}
          </section>

          {nextStep && !hired && (
            <section>
              <div className="section-head">
                <h2>LinkedIn task</h2>
                <button type="button" className="link" onClick={() => go('linkedin')}>
                  Profile guide
                </button>
              </div>
              <ul className="rows">
                <Check id={profileStepId(nextStep.part)}>
                  <strong>{nextStep.part}.</strong> {nextStep.do}
                </Check>
              </ul>
            </section>
          )}

          <p className="hired-ask">
            {hired ? 'Changed your mind? ' : 'Got an offer? '}
            <button type="button" className="link" onClick={() => setHired(!hired)}>
              {hired ? 'Keep searching' : 'I got the job'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
