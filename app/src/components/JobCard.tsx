import { useStore } from '../App';
import { isEarly, isStrongMatch, type Job } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import './JobCard.css';

function place(location: string) {
  const parts = location
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 3 ? `${parts.slice(0, 2).join(', ')} +${parts.length - 2} more` : parts.join(', ');
}

export function JobRow({ job }: { job: Job }) {
  const { session, busy, busyJobId, draftLetter, openLetter } = useStore();
  const hasLetter = session.letters.some((letter) => letter.jobId === job.id);
  const writing = busy === 'letter' && busyJobId === job.id;
  const early = isEarly(session.profile, session.linkedin);
  const location = place(job.location);
  const where =
    job.remote && !/\bremote\b/i.test(location) ? ['Remote', location].filter(Boolean).join(' · ') : location;
  const strong = isStrongMatch(job);
  const scoreLabel = early
    ? strong ? 'Within reach' : 'Reachability'
    : strong ? 'Strong fit' : 'Fit score';
  const initials =
    job.company
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  const tone = Array.from(job.company).reduce((n, ch) => n + ch.charCodeAt(0), 0) % 4;
  return (
    <li className="job">
      <div className={`job-monogram tone-${tone}`} aria-hidden="true">
        {initials}
      </div>
      <div className="job-main">
        <div className="job-company">{job.company}</div>
        <button
          type="button"
          className="job-title"
          onClick={() => void window.api.openUrl(job.url)}
          title="Open the job ad"
        >
          {job.title}
        </button>
        <div className="job-details">
          {where && <span>{where}</span>}
          {job.salary && <span>{job.salary}</span>}
          {(job.deadline || job.posted) && (
            <span>{job.deadline ? `Apply by ${job.deadline}` : ago(job.posted)}</span>
          )}
          {job.source && <span>{job.source}</span>}
        </div>
        {job.why && <p className="job-why">{job.why}</p>}
      </div>
      <div className="job-side">
        <div
          className={strong ? 'job-fit strong' : 'job-fit'}
          aria-label={
            job.fit != null ? `${scoreLabel} ${job.fit} out of 10` : 'Not rated'
          }
        >
          <span>
            {job.fit ?? '–'}
            <small>/10</small>
          </span>
          <em>{job.fit == null ? 'Not rated' : scoreLabel}</em>
        </div>
        {hasLetter ? (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => openLetter(job.id)}>
            Read letter
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => void draftLetter(job)}
            disabled={busy !== null}
          >
            {writing ? 'Writing…' : 'Write letter'}
          </button>
        )}
      </div>
    </li>
  );
}
