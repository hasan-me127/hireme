import { rankJobs, type Job, type LinkedIn, type Profile, type Session } from './aiClient.ts';

const key = (...fields: string[]) => JSON.stringify(fields.map((field) => field.trim().toLowerCase().normalize('NFC')));
const linkedInId = (pick: Pick<Job, 'title' | 'company' | 'location'>) =>
  'linkedin:' + key(pick.title, pick.company, pick.location);
const remoteLocation = (location: string) => /(?:^remote$|\(remote\)$)/i.test(location.trim());

/** Older LinkedIn IDs dropped punctuation and non-ASCII letters. Match using the letter's
 * original details too. Unmatched or ambiguous letters remain available in Letters. */
export function restoreJobIds(session: Session): Session {
  const replacements = new Map<string, string | null>();
  const jobs = session.jobs.map((job) => {
    if (!job.id.startsWith('linkedin-') || typeof job.company !== 'string') return job;
    const id = linkedInId(job);
    const old = key(job.id, job.title, job.company);
    replacements.set(old, replacements.has(old) ? null : id);
    return { ...job, id, remote: job.remote || remoteLocation(job.location) };
  });
  const letters = session.letters.map((letter) => {
    if (!letter.jobId.startsWith('linkedin-') || typeof letter.title !== 'string' || typeof letter.company !== 'string') return letter;
    const jobId = replacements.get(key(letter.jobId, letter.title, letter.company));
    return jobId ? { ...letter, jobId } : letter;
  });
  return { ...session, jobs, letters };
}

/**
 * The jobs LinkedIn picks for the person, read from their own job picks page. LinkedIn does not let apps fetch its jobs,
 * and a copied page holds no links, so each row opens a LinkedIn search for that job in the person's browser.
 */
function linkedInJobs(linkedin: LinkedIn | null): Job[] {
  return (linkedin?.jobPicks ?? []).map((pick) => ({
    id: linkedInId(pick),
    title: pick.title,
    company: pick.company,
    location: pick.location,
    remote: remoteLocation(pick.location),
    salary: '',
    url: `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(`${pick.title} ${pick.company}`.trim())}`,
    description: '',
    tags: [],
    source: 'LinkedIn',
    posted: '',
    deadline: '',
  }));
}

// Give relevant jobs priority and keep batch membership stable across board reorderings.
// Treat punctuation in C++ and C# as meaningful and resolve ties by provider ID.
function prioritize(profile: Profile, jobs: Job[]) {
  const terms = (text: string) => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}+#]+/gu) ?? [];
  const target = new Set(terms(profile.target_role).filter(t => !/^(entry|level|junior|jr|fresher|new|graduate)$/.test(t)));
  const software = target.has('software') && (target.has('engineer') || target.has('developer'));
  const skills = profile.skills.map(skill => terms(skill).join(' ')).filter(skill => skill.length >= 2);
  const entry = /\b(entry[ -]level|junior|jr|fresher|new grad(?:uate)?)\b/i.test(profile.target_role);
  const weight = (job: Job) => {
    const title = new Set(terms(job.title));
    let score = 0;
    for (const word of target) if (title.has(word)) score += word === 'engineer' || word === 'manager' ? 1 : 3;
    if (software && /\b(developer|programmer|web development|software development)\b/i.test(job.title)
      && !/\b(business|sales|real estate)\b/i.test(job.title)) score += 3;
    const evidence = ' ' + terms([job.title, ...(job.tags ?? []), job.description].join(' ')).join(' ') + ' ';
    if (skills.some(skill => evidence.includes(' ' + skill + ' '))) score += 2;
    if (entry && score && /\b(junior|jr|intern|internship|trainee|graduate|fresher)\b/i.test(job.title)) score++;
    if (entry && /\b(senior|sr|principal|staff engineer)\b/i.test(job.title)) score -= 4;
    return score;
  };
  return jobs.map(job => ({ job, score: weight(job) })).sort((a, b) =>
    b.score - a.score || (a.job.id < b.job.id ? -1 : a.job.id > b.job.id ? 1 : 0)).map(row => row.job);
}

/** Asks the job boards (Bangladesh and worldwide), adds the LinkedIn picks, drops repeats, then lets the AI put the best fits first. */
export async function findJobs(
  profile: Profile, linkedin: LinkedIn | null, onFound: (count: number) => void,
  onPartial?: () => void, isCurrent: () => boolean = () => true,
  onQuota?: (until: number) => void, previousJobs: Job[] = [],
): Promise<Job[]> {
  const boards = await window.api.searchBoards(profile.target_role, profile.location_preference.join(', '));
  if (!isCurrent()) return [];
  if (!boards.ok) throw new Error("The job boards didn't answer.");
  if (boards.partial) onPartial?.();

  // Keep separate locations and work arrangements. Prefer a direct ad over a
  // LinkedIn search result for the same listing, keeping its original position.
  const listings = new Map<string, Job>();
  // A promoted ad can also appear in the regular results with different metadata.
  // Job rows and saved letters both use the provider's ID.
  const seenIds = new Set<string>();
  for (const job of [...linkedInJobs(linkedin), ...boards.jobs]) {
    if (!job.title.trim() || !job.id || seenIds.has(job.id)) continue;
    seenIds.add(job.id);
    const location = job.remote ? job.location.replace(/\s*\(remote\)$/i, '') : job.location;
    const identity = key(job.title, job.company, location, job.remote ? 'remote' : 'local');
    const previous = listings.get(identity);
    if (!previous || previous.source === 'LinkedIn') listings.set(identity, job);
  }
  const unique = [...listings.values()];
  if (!unique.length) return [];

  onFound(unique.length);
  const ranked = await rankJobs(profile, prioritize(profile, unique), linkedin, onQuota, previousJobs, isCurrent);
  if (!isCurrent()) return [];
  // Preserve original board order when there is no ranking at all.
  if (ranked.every(job => job.fit == null)) {
    const byId = new Map(ranked.map(job => [job.id, job]));
    return unique.map(job => byId.get(job.id)!);
  }
  return ranked;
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
