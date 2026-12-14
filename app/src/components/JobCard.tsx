import { useStore } from '../App';
import { isEarly, type Job } from '../services/aiClient';
import { ago } from '../services/jobSearch';
import './JobCard.css';

const STRONG_FIT = 8;

/** Long region lists are cut to the first two. */
function place(location: string) {
  const parts = location.split(',').map((part) => part.trim()).filter(Boolean);
  return parts.length > 3 ? `${parts.slice(0, 2).join(', ')} +${parts.length - 2} more` : parts.join(', ');
}

/** One job as a list row. Strong fits get a pen ring, like a circled newspaper ad. */
export function JobRow({ job }: { job: Job }) {
  const { session, busy, busyJobId, draftLetter, openLetter } = useStore();
  const hasLetter = session.letters.some((letter) => letter.jobId === job.id);
  const writing = busy === 'letter' && busyJobId === job.id;
  const early = isEarly(session.profile, session.linkedin); // nothing is a "best fit" yet, so no job gets the pen ring
  const where = job.remote ? `Remote: ${place(job.location)}` : place(job.location);
  const facts = [job.company, where, job.salary, job.deadline ? `Apply by ${job.deadline}` : ago(job.posted), job.source].filter(Boolean).join(' · ');

  return (
    <li className="job">
      <div className="job-fit" aria-label={job.fit ? `${early ? 'Within reach' : 'Fit'} ${job.fit} out of 10` : 'Not rated'}>
        {job.fit ? <span className="num">{job.fit}</span> : <span className="job-fit-none">–</span>}
        {!early && (job.fit ?? 0) >= STRONG_FIT && (
          <svg className="job-ring" viewBox="0 0 48 48" aria-hidden="true">
            <path pathLength="1" d="M35 8.5C24 2 7 8 6 23.5C5 39 21 46 33 41.5C45 37 46.5 19 35 9.5C31 6.5 25 5.5 19.5 7.5" />
          </svg>
        )}
      </div>

      <div className="job-main">
        <button type="button" className="job-title" onClick={() => void window.api.openUrl(job.url)} title="Open the job ad">{job.title}</button>
        <p className="meta">{facts}</p>
        {job.why && <p className="job-why">{job.why}</p>}
      </div>

      {hasLetter ? (
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => openLetter(job.id)}>Read letter</button>
      ) : (
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => void draftLetter(job)} disabled={busy !== null}>
          {writing ? 'Writing…' : 'Write letter'}
        </button>
      )}
    </li>
  );
}
