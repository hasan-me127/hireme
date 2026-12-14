import { rankJobs, type Job, type LinkedIn, type Profile } from './aiClient';

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The jobs LinkedIn picks for the person, read from their own job picks page. LinkedIn does not let apps fetch its jobs,
 * and a copied page holds no links, so each row opens a LinkedIn search for that job in the person's browser.
 */
function linkedInJobs(linkedin: LinkedIn | null): Job[] {
  return (linkedin?.jobPicks ?? []).map((pick) => ({
    id: `linkedin-${slug(pick.title)}-${slug(pick.company)}`,
    title: pick.title,
    company: pick.company,
    location: pick.location,
    remote: false,
    salary: '',
    url: `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(`${pick.title} ${pick.company}`.trim())}`,
    description: '',
    tags: [],
    source: 'LinkedIn',
    posted: '',
    deadline: '',
  }));
}

/** Asks the job boards (Bangladesh and worldwide), adds the LinkedIn picks, drops repeats, then lets the AI put the best fits first. */
export async function findJobs(profile: Profile, linkedin: LinkedIn | null, onFound: (count: number) => void): Promise<Job[]> {
  const boards = await window.api.searchBoards(profile.target_role, profile.location_preference.join(', '));
  if (!boards.ok) throw new Error("The job boards didn't answer.");

  const seen = new Set<string>();
  const unique = [...linkedInJobs(linkedin), ...boards.jobs].filter((job) => {
    const key = `${job.title}|${job.company}`.toLowerCase();
    if (!job.title || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!unique.length) return [];

  onFound(unique.length);
  const shortlist = unique.slice(0, 70);
  return (await rankJobs(profile, shortlist, linkedin)).concat(unique.slice(70));
}

export function ago(iso: string | null): string {
  const then = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(then)) return '';
  const minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
