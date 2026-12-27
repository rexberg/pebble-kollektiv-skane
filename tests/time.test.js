const test = require('node:test');
const assert = require('node:assert/strict');
const { stockholmToEpoch } = require('../src/pkjs/time');

const iso = (s) => Date.parse(s) / 1000;

test('winter time is UTC+1', () => {
  assert.equal(stockholmToEpoch('2026-12-27T10:00:00'), iso('2026-12-27T09:00:00Z'));
});

test('summer time is UTC+2', () => {
  assert.equal(stockholmToEpoch('2026-07-01T10:00:00'), iso('2026-07-01T08:00:00Z'));
});

test('spring forward boundary (2026-03-29)', () => {
  assert.equal(stockholmToEpoch('2026-03-29T01:59:00'), iso('2026-03-29T00:59:00Z'));
  assert.equal(stockholmToEpoch('2026-03-29T03:00:00'), iso('2026-03-29T01:00:00Z'));
});

test('fall back boundary (2026-10-25)', () => {
  assert.equal(stockholmToEpoch('2026-10-25T01:30:00'), iso('2026-10-24T23:30:00Z'));
  assert.equal(stockholmToEpoch('2026-10-25T04:00:00'), iso('2026-10-25T03:00:00Z'));
});

test('accepts minutes-only and rejects garbage', () => {
  assert.equal(stockholmToEpoch('2026-12-27T10:00'), iso('2026-12-27T09:00:00Z'));
  assert.equal(stockholmToEpoch('nope'), null);
  assert.equal(stockholmToEpoch(null), null);
});
