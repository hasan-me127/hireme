import assert from 'node:assert/strict';
import test from 'node:test';
import { filterJobs } from '../src/services/jobFilters.mts';

const local = { title: 'Data Engineer', company: 'Sample Labs', location: 'বগু\u09DCা', remote: false };
const remote = { title: 'QA Engineer', company: 'Sample Labs', location: 'বগু\u09A1\u09BCা', remote: true };
const analyst = { title: 'Data Analyst', company: 'Café', location: 'Dhaka', remote: true };
const jobs = Object.freeze([local, remote, analyst]);

test('both encodings of Bengali ড় find both listings in ranked order', () => {
  for (const query of [local.location, remote.location]) {
    assert.deepEqual(filterJobs(jobs, query, false), [local, remote]);
  }
});

test('terms span fields and combine with remote only', () => {
  assert.deepEqual(filterJobs(jobs, '  LABS   engineer ' + local.location, true), [remote]);
  assert.deepEqual(filterJobs(jobs, 'Dhaka engineer', false), []);
});

test('equivalent accents match without discarding meaningful marks', () => {
  assert.deepEqual(filterJobs(jobs, 'CAFE\u0301', false), [analyst]);
  assert.deepEqual(filterJobs(jobs, 'cafe', false), []);
  assert.deepEqual(filterJobs(jobs, 'বগুডা', false), []);
});

test('blank searches preserve order and respect the remote flag', () => {
  assert.deepEqual(filterJobs(jobs, '  ', false), jobs);
  assert.deepEqual(filterJobs(jobs, '', true), [remote, analyst]);
  assert.deepEqual(filterJobs([], 'Engineer', false), []);
});
