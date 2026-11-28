import assert from 'node:assert/strict';
import { applyTriageMutationToRows } from './triageStream.js';

const initialRows = [
  { id: 'r-1', contact_value: 'scam@okaxis', report_type: 'fraud', urgency_level: 'medium', ml_risk_score: 55, status: 'open' },
  { id: 'r-2', contact_value: 'phish@okicici', report_type: 'phishing', urgency_level: 'low', ml_risk_score: 30, status: 'open' },
];

const patched = applyTriageMutationToRows(initialRows, {
  event_type: 'triage_mutation',
  id: 'r-1',
  urgency_level: 'critical',
  ml_risk_score: 94,
});

assert.equal(patched.length, 2);
assert.equal(patched[0].id, 'r-1');
assert.equal(patched[0].contact_value, 'scam@okaxis');
assert.equal(patched[0].report_type, 'fraud');
assert.equal(patched[0].urgency_level, 'critical');
assert.equal(patched[0].ml_risk_score, 94);
assert.equal(patched[0].status, 'escalated');
assert.deepEqual(patched[1], initialRows[1]);

const unchangedEvent = applyTriageMutationToRows(initialRows, {
  event_type: 'report_created',
  id: 'r-1',
  urgency_level: 'critical',
});
assert.deepEqual(unchangedEvent, initialRows);

const missingId = applyTriageMutationToRows(initialRows, {
  event_type: 'triage_mutation',
  id: 'r-missing',
  urgency_level: 'critical',
  ml_risk_score: 99,
});
assert.deepEqual(missingId, initialRows);

assert.deepEqual(applyTriageMutationToRows(initialRows, null), initialRows);
assert.deepEqual(applyTriageMutationToRows([], { event_type: 'triage_mutation', id: 'r-1', ml_risk_score: 90 }), []);
assert.equal(applyTriageMutationToRows(null, { event_type: 'triage_mutation', id: 'r-1', ml_risk_score: 90 }), null);

const nonCriticalPatch = applyTriageMutationToRows(initialRows, {
  event_type: 'triage_mutation',
  id: 'r-2',
  urgency_level: 'low',
  ml_risk_score: 22,
});
assert.equal(nonCriticalPatch[1].urgency_level, 'low');
assert.equal(nonCriticalPatch[1].ml_risk_score, 22);
assert.equal(nonCriticalPatch[1].status, initialRows[1].status);

const partialPatch = applyTriageMutationToRows(initialRows, {
  event_type: 'triage_mutation',
  id: 'r-1',
});
assert.equal(partialPatch[0].urgency_level, initialRows[0].urgency_level);
assert.equal(partialPatch[0].ml_risk_score, initialRows[0].ml_risk_score);
assert.equal(partialPatch[0].status, initialRows[0].status);

console.log('triageStream tests passed');