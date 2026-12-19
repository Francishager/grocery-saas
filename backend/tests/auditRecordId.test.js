import test from 'node:test';
import assert from 'node:assert/strict';
import { extractResponseRecordId } from '../src/utils/audit.js';

test('audit extracts the created entity id from a model-named response wrapper', () => {
  assert.equal(extractResponseRecordId('{"product":{"id":"product-1"}}', 'Product'), 'product-1');
  assert.equal(extractResponseRecordId('{"sale":{"id":"sale-1"}}', 'Sale'), 'sale-1');
});

test('audit prefers the root entity id and supports generic record wrappers', () => {
  assert.equal(extractResponseRecordId('{"id":"root-1","customer":{"id":"customer-1"}}', 'Customer'), 'root-1');
  assert.equal(extractResponseRecordId('{"data":{"id":"data-1"}}', 'Customer'), 'data-1');
});

test('audit ignores malformed responses and unrelated nested entity ids', () => {
  assert.equal(extractResponseRecordId('not-json', 'Product'), null);
  assert.equal(extractResponseRecordId('{"customer":{"id":"customer-1"}}', 'Product'), null);
});
