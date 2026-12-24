import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProfile, buildRoadmap, rankJobs, readLinkedIn, writeLetter } from '../src/services/aiClient.ts';
import { findJobs, restoreJobIds } from '../src/services/jobSearch.ts';
import { filterJobs } from '../src/services/jobFilters.mts';

const profile = { target_role: 'Engineer', skills: [], gaps: [], location_preference: [] };
const linkedin = { skills: [], experience: [], applications: [], missing: [] };
const job = { id: 'board-1', title: 'Engineer', company: 'Sample', location: 'Dhaka', remote: true, description: '' };
const reply = (data) => ({ ok: true, text: JSON.stringify(data) });

function offline(t, api) {
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  globalThis.window = { api: { chat: async () => reply([]), ...api } };
}

test('legacy LinkedIn collisions resolve by title and company, consistently across fresh searches', async (t) => {
  offline(t, { searchBoards: async () => ({ ok: true, jobs: [] }) });
  const saved = ['শিক্ষক', 'সম্পাদক'].map((title) => ({ ...job, id: 'linkedin--sample', title, remote: false }));
  const letter = { jobId: saved[0].id, title: saved[1].title, company: job.company, text: 'Draft' };
  const session = restoreJobIds({ jobs: saved, letters: [letter] });
  assert.notEqual(session.jobs[0].id, session.jobs[1].id);
  assert.equal(session.letters[0].jobId, session.jobs[1].id);
  assert.deepEqual(restoreJobIds(session), session);
  const fresh = await findJobs(profile, { ...linkedin, jobPicks: saved.toReversed() }, () => {});
  assert.equal(fresh[0].id, session.letters[0].jobId);
  const ambiguous = restoreJobIds({ jobs: [...saved, { ...saved[1], location: 'Sylhet' }], letters: [letter] });
  assert.deepEqual(ambiguous.letters, [letter]);
  assert.ok(!ambiguous.jobs.some((j) => j.id === letter.jobId));
});

test('remote listings survive deduplication and distinct locations and work modes remain searchable', async (t) => {
  offline(t, { searchBoards: async () => ({ ok: true, partial: true, jobs: [job] }) });
  const jobPicks = ['Dhaka', 'Dhaka (Remote)', 'Sylhet (Remote)', 'Sylhet (Hybrid)']
    .map((location) => ({ ...job, location }));
  let partial = 0;
  const found = await findJobs(profile, { ...linkedin, jobPicks }, (n) => assert.equal(n, 4), () => partial++);
  assert.equal(partial, 1);
  assert.equal(new Set(found.map((j) => j.id)).size, 4);
  assert.deepEqual(filterJobs(found, 'Dhaka', true), [job]);
  assert.deepEqual(filterJobs(found, 'Sylhet', true).map((j) => j.location), ['Sylhet (Remote)']);
});

test('punctuation and field boundaries distinguish LinkedIn jobs, equivalent Unicode encodings do not', async (t) => {
  offline(t, { searchBoards: async () => ({ ok: true, jobs: [] }) });
  const jobPicks = ['C++', 'C#', 'A|B', 'Café', 'Cafe\u0301'].map((title) => ({ ...job, title }));
  jobPicks.push({ ...job, title: 'A', company: 'B|Sample' });
  const found = await findJobs(profile, { ...linkedin, jobPicks }, () => {});
  assert.equal(found.length, 5);
  assert.equal(new Set(found.map((j) => j.id)).size, 5);
});

test('a stale search stops before submitting the candidate for ranking', async (t) => {
  offline(t, { searchBoards: async () => ({ ok: true, partial: true, jobs: [job] }), chat: assert.fail });
  assert.deepEqual(await findJobs(profile, null, assert.fail, assert.fail, () => false), []);
});

test('duplicate, non-numeric and out-of-range scores and indices never duplicate or remove a job', async (t) => {
  const jobs = [1, 2, 3, 4].map((id) => ({ ...job, id: String(id) }));
  offline(t, { chat: async () => reply([
    null, { n: '1', fit: 10 }, { n: 0, fit: 9 }, { n: 2, fit: 5 }, { n: 2, fit: 10 },
    { n: 2.5, fit: 9 }, { n: 3, fit: 11 }, { n: 4, fit: '9' }, { n: 5, fit: 9 },
  ]) });
  const ranked = await rankJobs(profile, jobs);
  assert.deepEqual(ranked.map((j) => [j.id, j.fit]), [['2', 5], ['1', undefined], ['3', undefined], ['4', undefined]]);
});

test('ranking accepts explained canonical integer strings and keeps the first valid score for each job', async (t) => {
  const jobs = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ ...job, id: String(id) }));
  offline(t, { chat: async () => reply([
    null, { n: true, fit: 9, why: 'Reason' }, { n: '1', fit: '8' },
    { n: '1', fit: '10', why: 'Good match' }, { n: 1, fit: 9 },
    { n: 2, fit: 11 }, { n: 2, fit: 5 }, { n: '2', fit: 10, why: 'Other reason' },
    { n: '3', fit: '1', why: 'Large gap' }, { n: 4, fit: '9', why: 'Good match' },
    { n: 5, fit: '9.5', why: 'Reason' }, { n: 5, fit: 9.5 }, { n: 5, fit: '09', why: 'Reason' },
    { n: 6, fit: '9 points', why: 'Reason' }, { n: '6abc', fit: 9, why: 'Reason' },
    { n: 7, fit: true, why: 'Reason' }, { n: 7, fit: '11', why: 'Reason' },
    { n: 8.5, fit: 9 }, { n: '8.0', fit: 9, why: 'Reason' }, { n: '08', fit: 9, why: 'Reason' },
    { n: 8, fit: '0', why: 'Reason' }, { n: 8, fit: '9', why: ' ' },
    { n: 0, fit: 9 }, { n: 9, fit: 9 },
  ]) });
  const ranked = await rankJobs(profile, jobs);
  assert.deepEqual(ranked.map((j) => [j.id, j.fit]), [
    ['1', 10], ['4', 9], ['2', 5], ['3', 1],
    ['5', undefined], ['6', undefined], ['7', undefined], ['8', undefined],
  ]);
});

test('one successful ranking batch preserves all jobs and total failure keeps the quota deadline', async (t) => {
  const jobs = Array.from({ length: 26 }, (_, i) => ({ ...job, id: String(i) }));
  const failure = { ok: false, message: 'Offline' };
  const replies = [failure, reply([{ n: 1, fit: 9 }]), failure, { ok: false, message: 'Limit', retryAt: 12345 }];
  offline(t, { chat: async () => replies.shift() });
  const ranked = await rankJobs(profile, jobs);
  assert.equal(ranked[0].id, '25');
  assert.deepEqual(ranked.slice(1), jobs.slice(0, 25));
  await assert.rejects(rankJobs(profile, jobs), { message: 'Limit', retryAt: 12345 });
});

test('ranking reports quota deadlines for partial and total failure', async (t) => {
  const jobs = Array.from({ length: 26 }, (_, i) => ({ ...job, id: String(i) }));
  const failure = { ok: false, message: 'Offline' };
  const replies = [{ ok: false, message: 'Limit', retryAt: 10000 }, reply([{ n: 1, fit: 9 }]),
    failure, { ok: false, message: 'Limit', retryAt: 12345 }];
  const deadlines = [];
  offline(t, { chat: async () => replies.shift() });
  const ranked = await rankJobs(profile, jobs, null, (until) => deadlines.push(until));
  assert.equal(ranked[0].id, '25');
  assert.deepEqual(ranked.slice(1), jobs.slice(0, 25));
  await assert.rejects(rankJobs(profile, jobs, null, (until) => deadlines.push(until)), { message: 'Limit', retryAt: 12345 });
  assert.deepEqual(deadlines, [10000, 12345]);
});

test('plan replacements require actionable tasks in all four periods and quick wins', async (t) => {
  const period = { tasks: ['Practice'] };
  const plan = { summary: 'Prepare', quick_wins: ['Start'], week_1_2: period, week_3_4: period, month_2: period, month_3: period };
  const responses = [{ ok: true, text: 'not JSON' }, reply({}), reply({ ...plan, quick_wins: [' '] }),
    reply({ ...plan, month_2: null }), reply({ ...plan, month_3: { tasks: [{}] } })];
  offline(t, { chat: async () => responses.shift() ?? reply(plan) });
  const failures = responses.length;
  for (let i = 0; i < failures; i++) await assert.rejects(buildRoadmap(profile));
  assert.deepEqual((await buildRoadmap(profile)).month_3.tasks, ['Practice']);
});

test('malformed AI fields cannot stand in for a person, a job title or a search location', async (t) => {
  const responses = [
    { name: {}, current_role: ['Role'], education: 7, skills: [null, {}, ' '], headline: false,
      applications: [{ title: {} }], job_picks: [{ title: [] }, { title: ' Engineer ', company: {} }],
      experience_years: -1, search_appearances: -3 },
    { target_role: 'Engineer', skills: [true, '  SQL '], location_preference: [null, {}, ' '],
      experience_years: -5, readiness_score: [10] },
  ];
  offline(t, { chat: async () => reply(responses.shift()) });
  const read = await readLinkedIn({ profile: [], applied: [], picks: [], archived: [] });
  assert.deepEqual([read.name, read.currentRole, read.education, read.headline], ['', '', '', '']);
  assert.deepEqual([read.skills, read.applications, read.experienceYears, read.searchAppearances], [[], [], null, null]);
  assert.deepEqual(read.jobPicks, [{ title: 'Engineer', company: '', location: '' }]);
  const built = await buildProfile({ ...read, location: 'Sylhet', experienceYears: 2 });
  assert.deepEqual(built.skills, ['SQL']);
  assert.deepEqual(built.location_preference, ['Sylhet', 'Remote']);
  assert.equal(built.experience_years, 2);
  assert.equal(built.job_ready, false);
});

test('ranking uses the location read from the profile and keeps it separate from preferences', async (t) => {
  let prompt;
  offline(t, { chat: async ({ user }) => { prompt = user; return reply([]); } });
  await rankJobs({ ...profile, location_preference: ['Remote'] }, [job], { ...linkedin, location: 'Toronto, Canada' });
  assert.match(prompt, /Lives in: Toronto, Canada/);
  assert.match(prompt, /Wants to work in: Remote/);
});

test('ranking includes job requirements beyond the opening description and includes tags', async (t) => {
  let prompt;
  offline(t, { chat: async ({ user }) => { prompt = user; return reply([]); } });
  const description = 'Our team builds software for different departments. '.repeat(3) + 'Must know PostgreSQL.';
  await rankJobs(profile, [{ ...job, description, tags: ['Kubernetes'] }]);
  assert.match(prompt, /Must know PostgreSQL/);
  assert.match(prompt, /Kubernetes/);
});

test('ranking keeps candidate skills while omitting raw names and personal About text', async (t) => {
  let prompt;
  offline(t, { chat: async ({ user }) => { prompt = user; return reply([]); } });
  await rankJobs({ ...profile, name: 'Synthetic Profile Name', skills: ['TypeScript'] }, [job], {
    ...linkedin, name: 'Synthetic LinkedIn Name', about: 'Private synthetic About marker', skills: ['Python'],
  });
  assert.match(prompt, /TypeScript/);
  assert.match(prompt, /Python/);
  assert.doesNotMatch(prompt, /Synthetic Profile Name|Synthetic LinkedIn Name|Private synthetic About marker/);
});

test('blank letters cannot be saved as successful drafts', async (t) => {
  offline(t, { chat: async () => ({ ok: true, text: '  \n ' }) });
  await assert.rejects(writeLetter(profile, job), /empty/i);
});

test('a repeated board ID cannot attach one letter to multiple rows', async (t) => {
  const jobs = [job, { ...job, location: 'Anywhere' }, { ...job, id: 'board-2', location: 'Sylhet' }];
  offline(t, { searchBoards: async () => ({ ok: true, jobs }) });
  const found = await findJobs(profile, null, () => {});
  assert.deepEqual(found, [job, jobs[2]]);
});

test('an older saved job without a description can still produce a letter', async (t) => {
  let prompt;
  offline(t, { chat: async ({ user }) => { prompt = user; return { ok: true, text: 'Draft' }; } });
  assert.equal(await writeLetter(profile, { ...job, description: undefined }), 'Draft');
  assert.match(prompt, /Title: Engineer/);
  assert.doesNotMatch(prompt, /Description: undefined/);
});

test('a search invalidated during ranking cannot return old matches', async (t) => {
  let current = true;
  offline(t, {
    searchBoards: async () => ({ ok: true, jobs: [job] }),
    chat: async () => { current = false; return reply([{ n: 1, fit: 10 }]); },
  });
  assert.deepEqual(await findJobs(profile, null, () => {}, undefined, () => current), []);
});

test('late relevant listings reach the first AI batch and all 76 listings are submitted', async (t) => {
  const jobs = Array.from({ length: 75 }, (_, i) => ({ ...job, id: String(i), title: 'Office assistant ' + i }));
  jobs.push({ ...job, id: 'last', title: 'Junior Sales Representative' });
  const prompts = [];
  offline(t, {
    searchBoards: async () => ({ ok: true, jobs }),
    chat: async ({ user }) => { prompts.push(user); return reply([]); },
  });
  const ranked = await findJobs({ ...profile, target_role: 'Sales Representative (Entry Level)' }, null, () => {});
  assert.equal(prompts.length, 4);
  assert.match(prompts[0], /Junior Sales Representative/);
  assert.equal(ranked.length, jobs.length);
  assert.equal(new Set(ranked.map(j => j.id)).size, jobs.length);
});

function rankingRows(prompt) {
  return prompt.split('\n').filter((line) => /^\d+\|/.test(line)).map((line) => {
    const [n, title] = line.split('|');
    return { n: Number(n), title };
  });
}

function mockScores(rows) {
  return reply(rows.map(({ n, title }) => {
    const index = Number(title.split(' ').at(-1));
    const fit = index === 84 ? 10 : (index % 9) + 1;
    return { n, fit, why: `Synthetic evidence for ${title}` };
  }));
}

test('all 85 listings receive explained scores and refresh preserves saved rankings despite board reordering', async (t) => {
  const jobs = Array.from({ length: 85 }, (_, i) => ({ ...job, id: String(i), title: `Engineer ${i}` }));
  let boardJobs = jobs;
  const requests = [];
  offline(t, {
    searchBoards: async () => ({ ok: true, jobs: boardJobs }),
    chat: async ({ user }) => {
      const rows = rankingRows(user);
      requests.push(rows);
      return mockScores(rows);
    },
  });
  const search = (candidate, previousJobs) => findJobs(candidate, null, (count) => assert.equal(count, 85),
    undefined, undefined, undefined, previousJobs);
  const first = await search(profile);

  assert.deepEqual(requests.map((rows) => rows.length).sort((a, b) => b - a), [25, 25, 25, 10]);
  assert.deepEqual(requests.flat().map(({ title }) => title).sort(), jobs.map(({ title }) => title).sort());
  assert.equal(first.length, 85);
  assert.equal(first[0].id, '84');
  assert.ok(first.every((listing) => Number.isInteger(listing.fit) && listing.why));
  assert.ok(first.every((listing, i) => i === 0 || first[i - 1].fit >= listing.fit));

  boardJobs = jobs.toReversed();
  const saved = JSON.parse(JSON.stringify(first));
  requests.length = 0;
  const refreshed = await search(profile, saved);
  assert.equal(requests.length, 0);
  assert.deepEqual(refreshed.map(({ id, fit, why }) => ({ id, fit, why })),
    first.map(({ id, fit, why }) => ({ id, fit, why })));

  boardJobs = boardJobs.map((listing) => listing.id === '40' ? { ...listing, description: 'New job requirements' } : listing);
  const changed = await search(profile, refreshed);
  assert.deepEqual(requests.flat().map(({ title }) => title), ['Engineer 40']);
  assert.equal(changed.find(({ id }) => id === '40').description, 'New job requirements');
  assert.deepEqual(changed.map(({ id, fit, why }) => ({ id, fit, why })),
    first.map(({ id, fit, why }) => ({ id, fit, why })));

  requests.length = 0;
  const updatedProfile = await search({ ...profile, skills: ['TypeScript'] }, changed);
  assert.deepEqual(requests.map((rows) => rows.length).sort((a, b) => b - a), [25, 25, 25, 10]);
  assert.deepEqual(requests.flat().map(({ title }) => title).sort(), jobs.map(({ title }) => title).sort());
  assert.equal(updatedProfile.length, 85);
});

test('partial ranking keeps all 85 listings and retries only those with no score', async (t) => {
  const jobs = Array.from({ length: 85 }, (_, i) => ({ ...job, id: String(i), title: `Engineer ${i}` }));
  const requests = [];
  let failBatch = true;
  const deadlines = [];
  offline(t, {
    searchBoards: async () => ({ ok: true, jobs }),
    chat: async ({ user }) => {
      const rows = rankingRows(user);
      requests.push(rows);
      if (failBatch && requests.length === 2) return { ok: false, message: 'Limit', retryAt: 12345 };
      return mockScores(rows);
    },
  });
  const search = (previousJobs) => findJobs(profile, null, () => {}, undefined, undefined,
    (until) => deadlines.push(until), previousJobs);

  const partial = await search();
  assert.equal(partial.length, 85);
  assert.equal(new Set(partial.map(({ id }) => id)).size, 85);
  assert.deepEqual(deadlines, [12345]);
  const missing = requests[1].map(({ title }) => title).sort();
  assert.equal(missing.length, 25);
  assert.deepEqual(partial.filter(({ fit }) => fit === undefined).map(({ title }) => title).sort(), missing);
  assert.ok(partial.filter(({ fit }) => fit !== undefined).every(({ why }) => why));

  failBatch = false;
  requests.length = 0;
  const complete = await search(JSON.parse(JSON.stringify(partial)));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests.flat().map(({ title }) => title).sort(), missing);
  assert.equal(complete.length, 85);
  assert.equal(new Set(complete.map(({ id }) => id)).size, 85);
  assert.ok(complete.every(({ fit, why }) => Number.isInteger(fit) && why));
});

test('student ranking keeps the target field, limits prompt size and omits unrelated applications', async (t) => {
  let prompt;
  offline(t, { chat: async ({ user }) => { prompt = user; return reply([]); } });
  const big = 'A'.repeat(3000);
  const jobs = Array.from({ length: 25 }, () => ({ ...job, description: big, tags: [big], location: big }));
  await rankJobs(profile, jobs, { ...linkedin, status: 'Student', field: 'Computing',
    applications: [{ title: 'Engineer', company: 'Sample', status: 'applied' }, { title: 'Other', company: 'Private marker', status: 'applied' }] });
  assert.match(prompt, /Computing/);
  assert.match(prompt, /within the target field/i);
  assert.match(prompt, /previous application with same employer/);
  assert.doesNotMatch(prompt, /Private marker/);
  assert.ok(prompt.length <= 30000);
});

test('junior developer and internship synonyms beat unrelated and senior titles into the first batch', async (t) => {
  const titles = [...Array(70).fill('Civil Engineer'), 'Senior Software Engineer', 'Junior Web Developer', 'AI Developer Intern'];
  const jobs = titles.map((title, i) => ({ ...job, id: String(i), title, company: String(i) }));
  const prompts = [];
  offline(t, {
    searchBoards: async () => ({ ok: true, jobs }),
    chat: async ({ user }) => { prompts.push(user); return reply([]); },
  });
  const result = await findJobs({ ...profile, target_role: 'Software Engineer (Entry Level)' }, null, () => {});
  assert.match(prompts[0], /Junior Web Developer/);
  assert.match(prompts[0], /AI Developer Intern/);
  assert.equal(result.length, jobs.length);
});

test('a malformed reply cannot revive stale fit data and cached hits survive failed misses', async (t) => {
  const next = { ...job, id: 'new', title: 'Engineer 2', fit: 10, why: 'Untrusted old score' };
  let broken = false;
  offline(t, { chat: async () => broken ? { ok: true, text: '<invalid>' } : reply([{ n: 1, fit: 6, why: 'Relevant skills' }]) });
  const saved = await rankJobs(profile, [job]);
  broken = true;
  const partial = await rankJobs(profile, [job, next], null, undefined, saved);
  assert.deepEqual(partial[0], saved[0]);
  assert.equal(partial[1].fit, undefined);
  assert.equal(partial[1].why, undefined);
  await assert.rejects(rankJobs(profile, [next]), /read AI rankings/);
});

test('cancelled ranking never dispatches after preparing evidence', async (t) => {
  let current = true;
  let calls = 0;
  offline(t, { chat: async () => { calls++; return reply([]); } });
  const result = rankJobs(profile, [job], null, undefined, [], () => current);
  current = false;
  assert.deepEqual(await result, []);
  assert.equal(calls, 0);
});

test('a search can finish a pool larger than the four-request allowance on refresh', async (t) => {
  const jobs = Array.from({ length: 101 }, (_, i) => ({ ...job, id: String(i), title: 'Engineer ' + i }));
  let requests = 0;
  offline(t, { chat: async ({ user }) => { requests++; return mockScores(rankingRows(user)); } });
  const result = await rankJobs(profile, jobs);
  assert.equal(requests, 4);
  assert.equal(result.filter(j => j.fit != null).length, 100);
  const complete = await rankJobs(profile, jobs, null, undefined, result);
  assert.equal(requests, 5);
  assert.equal(complete.filter(j => j.fit != null).length, 101);
});
