import type { Job } from './aiClient';

// Bengali letters such as ড় can be encoded as one code point or a base letter plus nukta.
function searchText(text: string): string {
  return text.toLowerCase().normalize('NFC');
}

export function filterJobs(jobs: Job[], query: string, remoteOnly: boolean): Job[] {
  const terms = searchText(query).match(/\S+/g) ?? [];
  return jobs.filter((job) => {
    if (remoteOnly && !job.remote) return false;
    if (!terms.length) return true;
    const details = searchText([job.title, job.company, job.location].join(' '));
    return terms.every((term) => details.includes(term));
  });
}
