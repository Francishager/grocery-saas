import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTopUsersByActivity } from '../src/utils/platformAuditUserRanking.js';

test('ranks users with activity present only in tenant activity logs', () => {
  const result = buildTopUsersByActivity([], [
    { userId: 'user-a', userEmail: 'a@example.com', action: 'create', createdAt: '2026-12-10T08:00:00Z' },
  ]);

  assert.equal(result.length, 1);
  assert.equal(result[0].userEmail, 'a@example.com');
  assert.equal(result[0].actionCount, 1);
});

test('does not double-count writes recorded in both activity streams', () => {
  const audit = [
    { userId: 'user-a', userEmail: 'a@example.com', action: 'create', createdAt: '2026-12-10T08:00:00Z', changes: { activeMs: 25 } },
    { userId: 'user-a', userEmail: 'a@example.com', action: 'view', createdAt: '2026-12-10T08:01:00Z', changes: { activeMs: 100 } },
  ];
  const tenant = [
    { userId: 'user-a', userEmail: 'a@example.com', action: 'create', createdAt: '2026-12-10T08:00:00Z' },
  ];
  const result = buildTopUsersByActivity(audit, tenant);

  assert.equal(result[0].actionCount, 2);
  assert.equal(result[0].activeMs, 125);
  assert.equal(result[0].lastAction, 'view');
});

test('omits system actors and provides a readable fallback for missing emails', () => {
  const result = buildTopUsersByActivity([
    { userId: 'system', action: 'create', createdAt: '2026-12-10T08:00:00Z' },
    { userId: 'user-b', action: 'update', createdAt: '2026-12-10T08:01:00Z' },
  ]);

  assert.equal(result.length, 1);
  assert.equal(result[0].userEmail, 'Business user');
});
