import assert from 'node:assert/strict';
import test from 'node:test';

import { notificationTarget } from '../utils/notificationNavigation.ts';

test('occupation notification forwards route + anzsco so the tap opens that occupation', () => {
  assert.deepEqual(
    notificationTarget({ route: '/occupations', anzsco: '261313' }),
    { pathname: '/occupations', params: { anzsco: '261313' } },
  );
});

test('updates notification forwards notificationId for the detail view', () => {
  assert.deepEqual(
    notificationTarget({ route: '/(tabs)/notifications', notificationId: 'abc123' }),
    { pathname: '/(tabs)/notifications', params: { notificationId: 'abc123' } },
  );
});

test('payload without route or ids falls back to the Updates tab with no params', () => {
  assert.deepEqual(notificationTarget(undefined), { pathname: '/(tabs)/notifications' });
  assert.deepEqual(notificationTarget({}), { pathname: '/(tabs)/notifications' });
  assert.deepEqual(notificationTarget({ route: '/occupations' }), { pathname: '/occupations' });
});

test('empty-string ids are ignored (server sends notificationId: "" when unset)', () => {
  assert.deepEqual(
    notificationTarget({ route: '/(tabs)/notifications', notificationId: '' }),
    { pathname: '/(tabs)/notifications' },
  );
});
