import { useRef, useState } from 'react';
import { useStore } from '../App';
import { isEarly } from '../services/aiClient';
import { filterJobs } from '../services/jobFilters.mjs';
import { ago } from '../services/jobSearch';
import { JobRow } from './JobCard';
import './Jobs.css';

export function Jobs() {
  const { session, busy } = useStore();
  const [query, setQuery] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [sort, setSort] = useState('recommended');
  const searchInput = useRef<HTMLInputElement>(null);
  const jobs = session.jobs;
  const scored = jobs.filter(job => job.fit != null).length;
  const filtered = filterJobs(jobs, query, remoteOnly);
  const visibleJobs = sort === 'fit' ? [...filtered].sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1)) : filtered;
  const early = isEarly(session.profile, session.linkedin);

  function clearFilters() {
    setQuery('');
    setRemoteOnly(false);
    searchInput.current?.focus();
  }

  return (
    <div className="view jobs-view">
      <header className="jobs-heading">
        <div>
          <p className="jobs-eyebrow">YOUR OPPORTUNITIES</p>
          <h1>Jobs</h1>
          <p className="jobs-intro">Discover roles worth a closer look.</p>
        </div>
        <div className="jobs-updated">
          <span className="jobs-updated-dot" />
          {session.lastSearchAt ? `Last searched ${ago(session.lastSearchAt)}` : 'Your saved opportunities'}
        </div>
      </header>
      {jobs.length > 0 ? (
        <div className="job-results">
          <div className="jobs-summary">
            <div>
              <span className="jobs-summary-number">{jobs.length}</span>
              <span> {jobs.length === 1 ? 'opportunity' : 'opportunities'} found</span>
            </div>
            <p>
              {early ? 'Scores estimate reachability within a year. Jobs scoring 8/10 or higher are within reach.' : 'Fit scores are out of 10, based on your profile.'}
              {scored < jobs.length && ` AI scored ${scored} of ${jobs.length} jobs.`}
            </p>
          </div>
          <div className="job-filters" role="search" aria-label="Filter jobs">
            <label className="job-search">
              Search by title, company or location
              <input
                ref={searchInput}
                className="input"
                type="search"
                placeholder="Try a title, company or location"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="job-filter-actions">
              <label className="job-remote">
                <input
                  type="checkbox"
                  checked={remoteOnly}
                  onChange={(event) => setRemoteOnly(event.target.checked)}
                />
                Remote only
              </label>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={clearFilters}
                disabled={!query && !remoteOnly}
              >
                Clear filters
              </button>
            </div>
          </div>
          <div className="jobs-list-heading">
            <div>
              <h2>All opportunities</h2>
              <p className="sub" role="status">
                Showing {visibleJobs.length} of {jobs.length} {jobs.length === 1 ? 'job' : 'jobs'}
              </p>
            </div>
            <label className="jobs-sort">
              Sort by{' '}
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="recommended">Recommended</option>
                <option value="fit">Highest fit</option>
              </select>
            </label>
          </div>
          {visibleJobs.length > 0 ? (
            <ul className="rows jobs-list">
              {visibleJobs.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <h2>No matching jobs</h2>
              <p className="sub">Try another search or clear the filters.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="empty jobs-empty">
          <h2>{busy === 'search' ? 'Looking…' : 'No jobs yet'}</h2>
          <p className="sub">
            {busy === 'search'
              ? 'I am running through job boards in Bangladesh and abroad.'
              : session.status === 'hired'
                ? 'Choose Keep searching on Today to resume.'
                : 'Press Search now and I will run through the job boards.'}
          </p>
        </div>
      )}
    </div>
  );
}
