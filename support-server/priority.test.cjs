'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { setOutcome } = require('../api/_lib/outcomes');
const context = vm.createContext({});
vm.runInContext(readFileSync(require.resolve('../admin/support/outcomes.js'), 'utf8'), context);
const { priority } = context;

test('Q2 checks all 729 evidence combinations, thresholds, gates and final rounding', () => {
  for (let i = 0; i < 729; i++) {
    const grades = i.toString(3).padStart(6, '0');
    const [intent, budget, access, fit, timing, route] = [...grades].map(Number);
    const canReview = intent === 2 && budget >= 1 && access === 2 && timing === 2;
    const total = Math.floor(12.5 * intent + 10 * (budget + access) + 7.5 * fit + 5 * (timing + route));
    const {score, tier, capped} = priority(grades);
    assert.equal(score, canReview ? total : Math.min(total, 84));
    assert.equal(capped, !canReview && total > 84);
    assert.equal(tier, score < 50 ? 'Park' : score < 70 ? 'Verify' : score < 85 ? 'Priority research' : 'Personal review');
  }
  assert.equal(priority(null), null);
  assert.equal(priority('222222').score, 100);
  assert.equal(priority('222212').score, 84);
  assert.equal(priority('111111').score, 50);
});
test('staff evidence updates are validated, optional and never change stage or consent expiry alone', () => {
  const values = { owner: '', due: '', action: '', source: 'unknown', stage: 'new', alias: '' };
  const record = { source: 'unknown', stage: 'new' };
  const now = new Date().toISOString();
  for (const evidence of [222222, [], 'x22222', '2222222', '22222', {grade:2}, '222223', null]) {
    assert.throws(() => setOutcome(record, { ...values, evidence }, now));
  }
  assert.equal(setOutcome(record, { ...values, evidence: '222222' }, now), false);
  assert.equal(record.assessedAt, now);
  assert.throws(() => setOutcome(record, { ...values, evidence: '222222' }, now));
  assert.throws(() => setOutcome(record, { ...values, score: 99 }, now));
  setOutcome(record, { ...values, owner: 'achu' }, now);
  assert.equal(record.evidence, '222222');
  assert.equal(record.stage, 'new');
});
