import { useEffect, useRef, useState } from 'react';
import { useStore } from '../App';
import { isEarly, type Period } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import { Check, Empty } from './Elements';
import './Career.css';

export function Letters() {
  const { session, letterId, openLetter } = useStore();
  const [copy, setCopy] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle');
  const request = useRef(0);
  const letter = session.letters.find((l) => l.jobId === letterId) ?? session.letters[0];
  useEffect(() => {
    request.current++;
    setCopy('idle');
  }, [letter?.jobId]);
  if (!letter)
    return (
      <div className="view career-view">
        <header className="career-heading">
          <div>
            <span className="career-eyebrow">YOUR WORKSPACE</span>
            <h1>Letters</h1>
            <p className="sub">Thoughtful introductions, ready when you are.</p>
          </div>
        </header>
        <Empty title="No letters yet">
          Pick a job and press Write letter. I write it from your profile and the job ad.
        </Empty>
      </div>
    );
  const copyLetter = async () => {
    const id = ++request.current;
    setCopy('pending');
    const ok = await window.api.copyText(letter.text).catch(() => false);
    if (request.current === id) setCopy(ok ? 'done' : 'failed');
  };
  return (
    <div className="view career-view">
      <header className="career-heading">
        <div>
          <span className="career-eyebrow">YOUR WORKSPACE</span>
          <h1>Letters</h1>
          <p className="sub">Your introductions, all in one place.</p>
        </div>
        <span className="career-heading-count">
          {session.letters.length} {session.letters.length === 1 ? 'letter' : 'letters'}
        </span>
      </header>
      <div className="letter-layout">
        <aside className="letter-library">
          <div className="letter-library-title">
            <span>YOUR LETTERS</span>
            <span>{session.letters.length}</span>
          </div>
          <ul aria-label="Your letters">
            {session.letters.map((l) => (
              <li key={l.jobId}>
                <button
                  type="button"
                  aria-label={`${l.title} · ${l.company}`}
                  aria-current={l.jobId === letter.jobId ? 'true' : undefined}
                  onClick={() => openLetter(l.jobId)}
                >
                  <span className="letter-icon" aria-hidden="true">
                    ✉
                  </span>
                  <span className="letter-list-text">
                    <strong>{l.title}</strong>
                    <small>{l.company}</small>
                  </span>
                  <span className="letter-arrow" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <div className="letter-detail">
          <div className="letter-detail-head">
            <div>
              <span className="career-eyebrow">LETTER PREVIEW</span>
              <h2>{letter.title}</h2>
              <p className="sub">
                {letter.company} <span aria-hidden="true">·</span> Written {ago(letter.at)}
              </p>
            </div>
            <div className="career-actions">
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => void window.api.openUrl(letter.url)}
              >
                Open job ad
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={copy === 'pending'}
                onClick={() => void copyLetter()}
              >
                {copy === 'pending' ? 'Copying…' : copy === 'done' ? 'Copied' : 'Copy letter'}
              </button>
            </div>
          </div>
          {copy === 'failed' && (
            <p role="alert" className="error">
              Could not copy the letter. Try again or select the text below.
            </p>
          )}
          <article className="paper">{letter.text}</article>
        </div>
      </div>
    </div>
  );
}

const PERIODS = [
  ['week_1_2', 'Weeks 1 and 2'],
  ['week_3_4', 'Weeks 3 and 4'],
  ['month_2', 'Month 2'],
  ['month_3', 'Month 3'],
] as const;
export function Plan() {
  const { session, busy, makePlan } = useStore();
  const plan = session.roadmap;
  if (!plan)
    return (
      <div className="view career-view">
        <header className="career-heading">
          <div>
            <span className="career-eyebrow">YOUR ROADMAP</span>
            <h1>Your 90-day plan</h1>
            <p className="sub">A little progress, every day.</p>
          </div>
        </header>
        <Empty title="No plan yet">
          I look at your skills, your gaps and the best job on your list, then lay out what to do week by
          week.
        </Empty>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void makePlan()}
          disabled={busy !== null}
        >
          {busy === 'plan' ? 'Planning…' : 'Make my plan'}
        </button>
      </div>
    );
  const tasks = PERIODS.flatMap(([key]) => (plan[key]?.tasks ?? []).map((_, i) => `${key}:${i}`)).concat(
    plan.quick_wins.map((_, i) => `quick:${i}`),
  );
  const finished = tasks.filter((id) => session.done.includes(id)).length;
  const percent = tasks.length ? Math.round((finished / tasks.length) * 100) : 0;
  return (
    <div className="view career-view plan-view">
      <header className="career-heading">
        <div>
          <span className="career-eyebrow">YOUR ROADMAP</span>
          <h1>Your 90-day plan</h1>
          <p className="sub">A clear path from where you are to where you want to be.</p>
        </div>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => void makePlan()}
          disabled={busy !== null}
        >
          {busy === 'plan' ? 'Planning…' : 'Make a new plan'}
        </button>
      </header>
      <div className="plan-overview">
        <div>
          <span className="career-eyebrow">THE BIG PICTURE</span>
          <p>{plan.summary}</p>
          {plan.timeline_to_ready && (
            <span className="plan-timeline">Ready in about {plan.timeline_to_ready}</span>
          )}
        </div>
        <div className="plan-progress">
          <div className="plan-progress-top">
            <span>YOUR PROGRESS</span>
            <strong>{percent}%</strong>
          </div>
          <div
            className="plan-track"
            role="progressbar"
            aria-label="Plan progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
          <p className="plan-count">
            <strong className="num">
              {finished} of {tasks.length}
            </strong>{' '}
            tasks done
          </p>
        </div>
      </div>
      <div className="plan-section-heading">
        <div>
          <span className="career-eyebrow">YOUR NEXT STEPS</span>
          <h2>Make it happen</h2>
        </div>
        <span className="sub">One step at a time</span>
      </div>
      <div className="plan-stages">
        {plan.quick_wins.length > 0 && (
          <section className="plan-stage">
            <div className="stage-number stage-quick">✦</div>
            <div className="stage-content">
              <div className="stage-heading">
                <div>
                  <span className="career-eyebrow">START HERE</span>
                  <h2>Do today</h2>
                </div>
                <span className="stage-count">
                  {plan.quick_wins.filter((_, i) => session.done.includes(`quick:${i}`)).length} /{' '}
                  {plan.quick_wins.length}
                </span>
              </div>
              <ul className="rows">
                {plan.quick_wins.map((win, i) => (
                  <Check key={i} id={`quick:${i}`}>
                    {win}
                  </Check>
                ))}
              </ul>
            </div>
          </section>
        )}
        {PERIODS.map(([key, label], index) => {
          const period: Period | undefined = plan[key];
          if (!period || !period.tasks.length) return null;
          return (
            <section className="plan-stage" key={key}>
              <div className="stage-number">{String(index + 1).padStart(2, '0')}</div>
              <div className="stage-content">
                <div className="stage-heading">
                  <div>
                    <span className="career-eyebrow">STAGE {index + 1}</span>
                    <h2>{label}</h2>
                    {period.focus && <p className="sub">{period.focus}</p>}
                  </div>
                  <span className="stage-count">
                    {period.tasks.filter((_, i) => session.done.includes(`${key}:${i}`)).length} /{' '}
                    {period.tasks.length}
                  </span>
                </div>
                <ul className="rows">
                  {period.tasks.map((task, i) => (
                    <Check key={i} id={`${key}:${i}`}>
                      {task}
                    </Check>
                  ))}
                </ul>
                {period.resources.length > 0 && (
                  <p className="stage-resources">
                    <strong>Resources</strong> {period.resources.join(' · ')}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {plan.portfolio_projects.length > 0 && (
        <section className="portfolio-card">
          <span className="career-eyebrow">PUT IT INTO PRACTICE</span>
          <h2>Build these to show your skills</h2>
          <ul className="plain">
            {plan.portfolio_projects.map((project) => (
              <li key={project}>{project}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function Profile() {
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
    <div className="view career-view profile-view">
      <span className="career-eyebrow">YOUR PROFILE</span>
      <header className="profile-intro">
        <div className="profile-avatar" aria-hidden="true">
          {profile.name
            .split(' ')
            .filter(Boolean)
            .slice(0, 2)
            .map((n) => n[0])
            .join('')
            .toUpperCase()}
        </div>
        <div>
          <h1>{profile.name}</h1>
          <p className="profile-headline">{profile.headline}</p>
        </div>
      </header>
      <div className="profile-grid">
        <div className="profile-main">
          <section className="profile-card">
            <span className="career-eyebrow">A LITTLE ABOUT YOU</span>
            <h2>Professional summary</h2>
            <p className="profile-summary">{profile.summary}</p>
          </section>
          <section className="profile-card">
            <span className="career-eyebrow">WHAT YOU BRING</span>
            <h2>Skills</h2>
            <ul className="profile-tags">
              {profile.skills.map((skill) => (
                <li key={skill}>{skill}</li>
              ))}
            </ul>
          </section>
          {profile.strengths.length > 0 && (
            <section className="profile-card">
              <span className="career-eyebrow">YOUR ADVANTAGE</span>
              <h2>Strong points</h2>
              <ul className="profile-list">
                {profile.strengths.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </section>
          )}
          {profile.gaps.length > 0 && (
            <section className="profile-card">
              <span className="career-eyebrow">ROOM TO GROW</span>
              <h2>Gaps to close</h2>
              <ul className="profile-list">
                {profile.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <aside className="profile-card profile-details">
          <span className="career-eyebrow">AT A GLANCE</span>
          <h2>Details</h2>
          <dl>
            {rows
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
        </aside>
      </div>
    </div>
  );
}
