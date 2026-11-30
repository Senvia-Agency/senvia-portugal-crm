import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { AMOUNT_ONLY_TEMPLATE, draftFromSale, draftFromTemplate, draftToFormula, evaluateFormula, isAmountOnlyTemplate } from './manual-commission';

describe('"Só o valor" (amount only)', () => {
  test('is a model with one box', () => {
    assert.equal(isAmountOnlyTemplate(AMOUNT_ONLY_TEMPLATE), true);
    assert.equal(isAmountOnlyTemplate([{ t: 'slot' }, { t: 'op', v: '*' }, { t: 'num', v: 0.15 }]), false);
    assert.equal(isAmountOnlyTemplate(null), false);
  });
  test('the typed value is the commission, saved as one number', () => {
    const draft = draftFromTemplate(AMOUNT_ONLY_TEMPLATE);
    assert.equal(draft.length, 1);
    draft[0] = { ...draft[0], v: 150 } as typeof draft[0];
    assert.deepEqual(evaluateFormula(draft), { ok: true, amount: 150 });
    assert.deepEqual(draftToFormula(draft), [{ t: 'num', v: 150, label: 'Comissão' }]);
  });
  test('left blank, nothing is saved yet', () => {
    assert.equal(draftToFormula(draftFromTemplate(AMOUNT_ONLY_TEMPLATE)), null);
  });
});

describe('an old sale after the product switched to "Só o valor"', () => {
  test('the box comes with the commission the old sum gave, not its first number', () => {
    const old = [{ t: 'num' as const, v: 200, label: 'Valor' }, { t: 'op' as const, v: '*' as const }, { t: 'num' as const, v: 0.15 }];
    const draft = draftFromSale(old, AMOUNT_ONLY_TEMPLATE);
    assert.equal(draft.length, 1);
    assert.deepEqual(evaluateFormula(draft), { ok: true, amount: 30 });
  });
  test('a sale already typed as one value stays as it is', () => {
    const draft = draftFromSale([{ t: 'num', v: 150, label: 'Comissão' }], AMOUNT_ONLY_TEMPLATE);
    assert.deepEqual(evaluateFormula(draft), { ok: true, amount: 150 });
  });
});
