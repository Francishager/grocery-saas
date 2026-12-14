import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStorehouseQuantity } from '../src/utils/storehouseInventory.js';

test('storehouse transfers accept positive whole and fractional base-unit quantities to six decimals', () => {
  assert.equal(normalizeStorehouseQuantity('1'), '1.000000');
  assert.equal(normalizeStorehouseQuantity('72.05'), '72.050000');
  assert.equal(normalizeStorehouseQuantity('0.025'), '0.025000');
  assert.equal(normalizeStorehouseQuantity('0.000001'), '0.000001');
});

test('storehouse transfers reject zero, negative, non-finite, over-precision, and unsafe quantities', () => {
  for (const value of ['0', '-1', 'NaN', 'Infinity', '0.0000001', '1.1234567', '9007199255']) {
    assert.equal(normalizeStorehouseQuantity(value), null, `expected ${value} to be rejected`);
  }
});
