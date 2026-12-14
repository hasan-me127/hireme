import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Character } from './Character';
import { JobRow } from './JobCard';
import { LinkedInPage } from './LinkedIn';
import { Settings } from './Setup';
import { Brand, SEARCH_EVERY_HOURS, useStore, type View } from '../App';
import { isEarly, type Period } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import { profileStage, profileStepId } from '../services/today';
import './Dashboard.css';

const STRONG_FIT = 8;

const icon = (children: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

const NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'today', label: 'Today', icon: icon(<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800" /></>) },
  { view: 'jobs', label: 'Jobs', icon: icon(<><rect x="3" y="7.5" width="18" height="12.5" rx="2.5" /><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3 13h18" /></>) },
  { view: 'letters', label: 'Letters', icon: icon(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m3.5 7.5 8.5 6 8.5-6" /></>) },
  { view: 'plan', label: 'Plan', icon: icon(<path d="M5 21V4h12l-2.5 4.5L17 13H5" />) },
  { view: 'linkedin', label: 'LinkedIn', icon: icon(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="9" cy="10.5" r="2" /><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M15 9.5h3M15 13h3" /></>) },
  { view: 'profile', label: 'Profile', icon: icon(<><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c.8-3.800 3.800-6 7.5-6s6.700 2.200 7.5 6" /></>) },
];
const SETTINGS_ICON = icon(<><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>);

export function Shell() {
  const { view, go, session } = useStore();
  const letters = session.letters.length;
  const page = useRef<HTMLElement>(null);
  useEffect(() => { page.current?.scrollTo(0, 0); }, [view, session.status]);
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <Brand className="brand" />
        {NAV.map((item) => (
          <button key={item.view} type="button" className="rail-item" aria-current={view === item.view ? 'page' : undefined} onClick={() => go(item.view)}>
            {item.icon}
            {item.label}
            {item.view === 'letters' && letters > 0 && <span className="rail-count num">{letters}</span>}
          </button>
        ))}
        <button type="button" className="rail-item rail-last" aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>
          {SETTINGS_ICON}
          Settings
        </button>
      </nav>

      <main className="main" ref={page}>
        {view === 'today' && <Today />}
        {view === 'jobs' && <Jobs />}
        {view === 'letters' && <Letters />}
        {view === 'plan' && <Plan />}
        {view === 'linkedin' && <LinkedInPage />}
        {view === 'profile' && <Profile />}
        {view === 'settings' && <Settings />}
      </main>

      <Helper />
    </div>
  );
}

/** The right-hand column: the character, what it is doing, and the search button. */
function Helper() {
  const { mood, line, busy, session, settings, search } = useStore();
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
  else if (!last) when = 'No search yet.';
  else when = `Last search ${ago(session.lastSearchAt)}. ${settings.autoSearch ? `Next one in about ${hoursLeft} h.` : 'Auto search is off.'}`;

  const strong = session.jobs.filter((job) => (job.fit ?? 0) >= STRONG_FIT).length;
  const early = isEarly(session.profile, session.linkedin);
  return (
    <aside className="helper" aria-label="Your helper">
      <div className="stage"><Character mood={mood} /></div>
      <p className="helper-line" aria-live="polite">{line || (hired ? 'Enjoy the new job.' : "I'm keeping watch.")}</p>
      {when && <p className="meta">{when}</p>}
      <button type="button" className="btn btn-primary helper-go" onClick={() => void search()} disabled={busy !== null || hired}>
        {busy === 'search' ? 'Searching…' : 'Search now'}
      </button>
      <dl className="facts">
        <div><dt>Jobs found</dt><dd className="num">{session.jobs.length}</dd></div>
        <div><dt>{early ? 'Within reach' : 'Strong fits'}</dt><dd className="num">{strong}</dd></div>
        <div><dt>Letters written</dt><dd className="num">{session.letters.length}</dd></div>
        <div><dt>Readiness</dt><dd className="num">{session.profile?.readiness_score ?? 0}/10</dd></div>
      </dl>
    </aside>
  );
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p className="sub">{children}</p>
    </div>
  );
}

function Check({ id, children }: { id: string; children: ReactNode }) {
  const { session, toggleDone } = useStore();
  return (
    <li>
      <label className="check">
        <input type="checkbox" checked={session.done.includes(id)} onChange={() => toggleDone(id)} />
        <span>{children}</span>
      </label>
    </li>
  );
}

function Today() {
  const { session, busy, go, makePlan, setHired } = useStore();
  const name = session.profile?.name.split(' ')[0] ?? '';
  const hour = new Date().getHours();
  const hello = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
  const top = session.jobs.slice(0, 4);
  const wins = session.roadmap?.quick_wins ?? [];
  const steps = session.linkedin?.profileSteps ?? [];
  const nextStep = steps.find((step) => !step.done && !session.done.includes(profileStepId(step.part)));

  const hired = session.status === 'hired';
  const early = isEarly(session.profile, session.linkedin);

  return (
    <div className="view">
      <h1>{hired ? `You got the job, ${name}.` : `${hello}, ${name}.`}</h1>
      <p className="sub lead">
        {hired ? 'The search is paused. Your jobs, letters and plan are still here.'
          : busy === 'search' ? 'I am out looking. Results in a moment.'
          : profileStage(steps) === 'new' ? 'Start with your LinkedIn profile. When it is filled in, come back and let me read it again: then I find better jobs for you.'
          : session.jobs.length && early ? `${session.jobs.length} possible jobs to look at. You are at the start, so you do not have to choose yet.`
          : session.jobs.length ? `${session.jobs.length} jobs on your list for ${session.profile?.target_role}.`
          : 'No jobs on your list yet.'}
      </p>

      {nextStep && !hired && (
        <section>
          <div className="section-head">
            <h2>Your LinkedIn task for today</h2>
            <button type="button" className="link" onClick={() => go('linkedin')}>Whole profile guide</button>
          </div>
          <ul className="rows"><Check id={profileStepId(nextStep.part)}><strong>{nextStep.part}.</strong> {nextStep.do}</Check></ul>
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>{early ? 'Possible job opportunities' : 'Best fits'}</h2>
          {session.jobs.length > top.length && <button type="button" className="link" onClick={() => go('jobs')}>All {session.jobs.length} jobs</button>}
        </div>
        {top.length ? <ul className="rows">{top.map((job) => <JobRow key={job.id} job={job} />)}</ul>
          : busy === 'search' ? <Empty title="Looking…">I am running through job boards in Bangladesh and abroad.</Empty>
          : <Empty title="Nothing here yet">Press Search now and I will run through the job boards.</Empty>}
      </section>

      <section>
        <div className="section-head">
          <h2>Do today</h2>
          {wins.length > 0 && <button type="button" className="link" onClick={() => go('plan')}>Whole plan</button>}
        </div>
        {wins.length ? <ul className="rows">{wins.map((win, i) => <Check key={win} id={`quick:${i}`}>{win}</Check>)}</ul> : (
          <div className="empty">
            <p className="sub">A 90-day plan gives you three small things to do each day.</p>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void makePlan()} disabled={busy !== null}>{busy === 'plan' ? 'Planning…' : 'Make my plan'}</button>
          </div>
        )}
      </section>

      <p className="hired-ask">
        {hired ? 'Changed your mind? ' : 'Got an offer? '}
        <button type="button" className="link" onClick={() => setHired(!hired)}>{hired ? 'Keep searching' : 'I got the job'}</button>
      </p>
    </div>
  );
}

function Jobs() {
  const { session, busy } = useStore();
  return (
    <div className="view">
      <h1>Jobs</h1>
      <p className="sub lead">
        {session.jobs.length} found in Bangladesh and worldwide{session.lastSearchAt ? `, searched ${ago(session.lastSearchAt)}` : ''}.{' '}
        {isEarly(session.profile, session.linkedin) ? 'These are possibilities, not a choice you must make now. The easiest to reach come first.' : 'Best fit first.'}
      </p>
      {session.jobs.length ? <ul className="rows">{session.jobs.map((job) => <JobRow key={job.id} job={job} />)}</ul>
        : busy === 'search' ? <Empty title="Looking…">I am running through job boards in Bangladesh and abroad.</Empty>
        : <Empty title="No jobs yet">Press Search now and I will run through the job boards.</Empty>}
    </div>
  );
}

function Letters() {
  const { session, letterId, openLetter } = useStore();
  const [copied, setCopied] = useState(false);
  const letter = session.letters.find((l) => l.jobId === letterId) ?? session.letters[0];
  useEffect(() => setCopied(false), [letter?.jobId]);

  if (!letter) {
    return (
      <div className="view">
        <h1>Letters</h1>
        <Empty title="No letters yet">Pick a job and press Write letter. I write it from your profile and the job ad.</Empty>
      </div>
    );
  }

  const copy = async () => setCopied(await window.api.copyText(letter.text).catch(() => false));

  return (
    <div className="view">
      <h1>Letters</h1>
      <ul className="tabs" aria-label="Your letters">
        {session.letters.map((l) => (
          <li key={l.jobId}>
            <button type="button" aria-current={l.jobId === letter.jobId ? 'true' : undefined} onClick={() => openLetter(l.jobId)}>{l.company}</button>
          </li>
        ))}
      </ul>
      <div className="section-head">
        <p className="sub">{letter.title} at {letter.company}, written {ago(letter.at)}</p>
        <div className="actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy letter'}</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void window.api.openUrl(letter.url)}>Open job ad</button>
        </div>
      </div>
      <article className="paper">{letter.text}</article>
    </div>
  );
}

const PERIODS = [['week_1_2', 'Weeks 1 and 2'], ['week_3_4', 'Weeks 3 and 4'], ['month_2', 'Month 2'], ['month_3', 'Month 3']] as const;

function Plan() {
  const { session, busy, makePlan } = useStore();
  const plan = session.roadmap;

  if (!plan) {
    return (
      <div className="view">
        <h1>Your 90-day plan</h1>
        <Empty title="No plan yet">I look at your skills, your gaps and the best job on your list, then lay out what to do week by week.</Empty>
        <button type="button" className="btn btn-primary" onClick={() => void makePlan()} disabled={busy !== null}>{busy === 'plan' ? 'Planning…' : 'Make my plan'}</button>
      </div>
    );
  }

  const tasks = PERIODS.flatMap(([key]) => (plan[key]?.tasks ?? []).map((_, i) => `${key}:${i}`)).concat(plan.quick_wins.map((_, i) => `quick:${i}`));
  const finished = tasks.filter((id) => session.done.includes(id)).length;
  return (
    <div className="view">
      <h1>Your 90-day plan</h1>
      <p className="sub lead">{plan.summary}</p>
      <p className="plan-count"><strong className="num">{finished} of {tasks.length}</strong> done{plan.timeline_to_ready && `. Ready in about ${plan.timeline_to_ready}.`}</p>

      {plan.quick_wins.length > 0 && (
        <section>
          <h2>Do today</h2>
          <ul className="rows">{plan.quick_wins.map((win, i) => <Check key={win} id={`quick:${i}`}>{win}</Check>)}</ul>
        </section>
      )}

      {PERIODS.map(([key, label]) => {
        const period: Period | undefined = plan[key];
        if (!period || !period.tasks.length) return null;
        return (
          <section key={key}>
            <div>
              <h2>{label}</h2>
              {period.focus && <p className="sub">{period.focus}</p>}
            </div>
            <ul className="rows">{period.tasks.map((task, i) => <Check key={task} id={`${key}:${i}`}>{task}</Check>)}</ul>
            {period.resources.length > 0 && <p className="meta plan-more">Use: {period.resources.join(' · ')}</p>}
          </section>
        );
      })}

      {plan.portfolio_projects.length > 0 && (
        <section>
          <h2>Build these to show your skills</h2>
          <ul className="plain">{plan.portfolio_projects.map((project) => <li key={project}>{project}</li>)}</ul>
        </section>
      )}

      <button type="button" className="btn btn-quiet btn-sm" onClick={() => void makePlan()} disabled={busy !== null}>{busy === 'plan' ? 'Planning…' : 'Make a new plan'}</button>
    </div>
  );
}

function Profile() {
  const { session } = useStore();
  const profile = session.profile;
  if (!profile) return null;
  const rows: [string, string][] = [
    [isEarly(profile, session.linkedin) ? 'A possible goal' : 'Aiming for', profile.target_role],
    ['Now', profile.current_role],
    ['Experience', `${profile.experience_years} ${profile.experience_years === 1 ? 'year' : 'years'}`],
    ['Education', profile.education],
    ['Work type', profile.work_preference.charAt(0).toUpperCase() + profile.work_preference.slice(1)],
    ['Regions', profile.location_preference.join(', ')],
    ['Readiness', `${profile.readiness_score}/10`],
  ];
  return (
    <div className="view">
      <h1>{profile.name}</h1>
      <p className="profile-headline">{profile.headline}</p>
      <p className="sub lead">{profile.summary}</p>

      <dl className="facts facts-wide">
        {rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>

      <section>
        <h2>Skills</h2>
        <ul className="tags">{profile.skills.map((skill) => <li key={skill}>{skill}</li>)}</ul>
      </section>
      {profile.strengths.length > 0 && (
        <section>
          <h2>Strong points</h2>
          <ul className="plain">{profile.strengths.map((s) => <li key={s}>{s}</li>)}</ul>
        </section>
      )}
      {profile.gaps.length > 0 && (
        <section>
          <h2>Gaps to close</h2>
          <ul className="plain">{profile.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
