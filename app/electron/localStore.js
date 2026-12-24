const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value) => typeof value === 'string';
const list = (value, check) => Array.isArray(value) && value.every(check);

const fields = (row, names) => record(row) && names.every((key) => string(row[key]));
const optionalText = (row, names) => names.every((key) => row[key] === undefined || string(row[key]));
const stringLists = (row, names) => names.every((key) => list(row[key], string));
const optionalRows = (rows, check) => rows === undefined || list(rows, check);

function validLinkedIn(data) {
  return record(data) && string(data.education)
    && optionalText(data, ['readAt', 'name', 'location', 'school', 'field', 'status', 'currentRole', 'headline', 'about'])
    && ['experienceYears', 'profileViews', 'searchAppearances'].every((k) => data[k] == null || Number.isFinite(data[k]))
    && stringLists(data, ['skills', 'experience', 'missing', 'tips'])
    && list(data.applications, (row) => fields(row, ['title', 'company', 'when', 'status']))
    && optionalRows(data.profileSteps, (step) => fields(step, ['part', 'do', 'write']) && typeof step.done === 'boolean')
    && optionalRows(data.jobPicks, (row) => fields(row, ['title', 'company', 'location']))
    && optionalRows(data.follow, (row) => fields(row, ['who', 'why', 'search']));
}

function validJob(job) {
  return fields(job, ['id', 'title', 'location'])
    && optionalText(job, ['company', 'salary', 'url', 'description', 'source', 'deadline', 'why'])
    && (job.posted === undefined || string(job.posted) || Number.isFinite(job.posted))
    && (job.remote === undefined || typeof job.remote === 'boolean')
    && (job.fit === undefined || Number.isFinite(job.fit))
    && optionalRows(job.tags, string);
}

// Older sessions omit some fields. Validate the collections and values the renderer
// consumes directly, without requiring newer optional fields or dropping unknown ones.
function validSession(s) {
  const { profile, linkedin, roadmap } = s;
  return optionalRows(s.jobs, validJob)
    && optionalRows(s.letters, (l) => fields(l, ['jobId', 'text']) && optionalText(l, ['title', 'company', 'url', 'file', 'at']))
    && optionalRows(s.done, string)
    && (s.status === undefined || s.status === 'hired' || s.status === 'searching')
    && (s.lastSearchAt == null || (string(s.lastSearchAt) && Number.isFinite(Date.parse(s.lastSearchAt))))
    && (profile == null || (fields(profile, ['name', 'work_preference', 'target_role'])
      && optionalText(profile, ['headline', 'summary', 'current_role', 'education', 'biggest_challenge'])
      && (profile.job_ready === undefined || typeof profile.job_ready === 'boolean')
      && ['experience_years', 'readiness_score'].every((k) => profile[k] === undefined || Number.isFinite(profile[k]))
      && stringLists(profile, ['skills', 'strengths', 'gaps', 'location_preference'])))
    && (linkedin == null || validLinkedIn(linkedin))
    && (roadmap == null || (record(roadmap) && stringLists(roadmap, ['quick_wins', 'gap_analysis', 'portfolio_projects'])
      && optionalText(roadmap, ['summary', 'timeline_to_ready', 'motivational_message'])
      && ['week_1_2', 'week_3_4', 'month_2', 'month_3'].every((k) => roadmap[k] == null
        || (record(roadmap[k]) && optionalText(roadmap[k], ['focus']) && stringLists(roadmap[k], ['tasks', 'resources'])))));
}

function validSettings(s) {
  return ['autoSearch', 'autoStart', 'sounds', 'remind', 'keyPlain'].every((k) => s[k] === undefined || typeof s[k] === 'boolean')
    && (s.key === undefined ? s.keyPlain === undefined : string(s.key) && !!s.key.trim())
    && (s.install === undefined || string(s.install));
}

function readJson(file, fallback, valid) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    // Never forward parser errors containing private file contents over IPC.
    throw new Error('Could not read ' + path.basename(file));
  }
  if (!record(data) || !valid(data)) throw new Error('Invalid ' + path.basename(file));
  return data;
}

// Exclusive creation protects older exports and stale files. Verify the complete
// bytes before replacing a store, and only remove a file this call created.
function createFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.readFileSync(file, 'utf8') !== content) throw new Error('Incomplete file');
  } catch (error) {
    fs.rmSync(file, { force: true });
    throw error;
  }
}

function writeJson(file, data, valid) {
  if (!record(data) || !valid(data)) throw new Error('Invalid ' + path.basename(file));
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  createFile(tmp, JSON.stringify(data, null, 2));
  try {
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

function localStore(dataFile) {
  const settingsFile = dataFile('settings.json');
  const sessionFile = dataFile('session.json');
  // Remember the routing choice independently of the key. Missing settings on
  // the next launch must not silently enable the shared relay.
  const marker = dataFile('personal-key.json');
  const validMarker = (value) => value.required === true;
  let personalKey = false;
  function rememberKey(configured) {
    if (personalKey) return;
    if (readJson(marker, null, validMarker)) personalKey = true;
    else if (configured) {
      writeJson(marker, { required: true }, validMarker);
      personalKey = true;
    }
  }
  const settings = () => {
    const data = readJson(settingsFile, {}, validSettings);
    rememberKey(Boolean(data.key));
    return data;
  };
  const loadSession = () => readJson(sessionFile, null, validSession);
  return {
    settings,
    requiresPersonalKey: () => personalKey,
    saveSettings(patch) {
      const current = settings();
      if (personalKey && !current.key && !patch.key) throw new Error('Personal key settings unavailable');
      // Commit the routing guard first. If saving the first key then fails,
      // roll back only the marker introduced by this attempt.
      const newMarker = patch.key && !personalKey;
      if (newMarker) rememberKey(true);
      try { writeJson(settingsFile, { ...current, ...patch }, validSettings); }
      catch (error) {
        if (newMarker) {
          fs.rmSync(marker, { force: true });
          personalKey = false;
        }
        throw error;
      }
    },
    loadSession,
    saveSession(session) {
      loadSession(); // Do not overwrite a store that became unreadable after startup.
      writeJson(sessionFile, session, validSession);
    },
    resetSession() {
      loadSession();
      fs.rmSync(sessionFile, { force: true });
    },
    saveLetter({ title, company, url, text }) {
      // Bound Unicode components even for long job titles and reserved device names.
      const part = (value) => Array.from(String(value || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '_'))
        .slice(0, 22).join('').replace(/^_+|_+$/g, '');
      const name = 'Letter_' + (part(company) || 'company') + '_' + (part(title) || 'job') + '_' + crypto.randomUUID() + '.txt';
      const file = path.join(dataFile('cover_letters'), name);
      createFile(file, `Job: ${title} at ${company}\nURL: ${url || ''}\n${'-'.repeat(50)}\n\n${text}\n`);
      return file;
    },
  };
}

module.exports = { localStore, validJob };
