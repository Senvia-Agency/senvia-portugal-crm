import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chargebackInPeriod } from './chargeback-month';

const week = { from: new Date(2026, 11, 2), to: new Date(2026, 11, 8) };

describe('chargebackInPeriod', () => {
  test('a discount day counts only inside the period', () => {
    assert.equal(chargebackInPeriod({ application_month: '2026-12-01', discount_date: '2026-12-08' }, week), true);
    assert.equal(chargebackInPeriod({ application_month: '2026-12-01', discount_date: '2026-12-15' }, week), false);
  });
  test('without a day it falls back to the month', () => {
    assert.equal(chargebackInPeriod({ application_month: '2026-12-01', discount_date: null }, week), true);
    assert.equal(chargebackInPeriod({ application_month: '2026-11-01' }, week), false);
  });
  test('nothing set never counts', () => {
    assert.equal(chargebackInPeriod({ application_month: null }, week), false);
  });
});
