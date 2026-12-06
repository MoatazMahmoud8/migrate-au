import assert from 'node:assert/strict';
import test from 'node:test';

import { assessOccupationChanges } from '../utils/occupationChangeGuard.ts';

test('small genuine diff against a healthy baseline notifies', () => {
  assert.equal(
    assessOccupationChanges({
      baselineLikelyStale: false,
      currentSnapshotDate: '2026-11-30',
      remoteSnapshotDate: '2026-12-06',
      changeCount: 3,
    }),
    'notify',
  );
});

test('first sync against a stale/partial baseline is silent', () => {
  assert.equal(
    assessOccupationChanges({
      baselineLikelyStale: true,
      currentSnapshotDate: '2026-10-21',
      remoteSnapshotDate: '2026-12-06',
      changeCount: 390,
    }),
    'silent-first-sync',
  );
});

test('an older remote snapshot (stale mirror) is ignored', () => {
  assert.equal(
    assessOccupationChanges({
      baselineLikelyStale: false,
      currentSnapshotDate: '2026-12-06',
      remoteSnapshotDate: '2026-11-09',
      changeCount: 120,
    }),
    'ignore-regression',
  );
});

test('a mass diff is suppressed as a data incident, not news', () => {
  assert.equal(
    assessOccupationChanges({
      baselineLikelyStale: false,
      currentSnapshotDate: '2026-11-30',
      remoteSnapshotDate: '2026-12-06',
      changeCount: 87,
    }),
    'suppress-mass-change',
  );
});
