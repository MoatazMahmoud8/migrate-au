/**
 * Decides whether an occupation-list diff may be shown to the user as
 * change notifications.
 *
 * The refresh layer diffs the live occupations database against whatever
 * baseline the on-device cache resolves to. That baseline is NOT stable:
 * it can be the bundled snapshot (first install / cleared cache), the
 * legacy federal-only cache (~686 occupations), or the merged database
 * (~1,076 occupations) — and the two refresh paths read different remote
 * files. Diffing across those baselines produces hundreds of phantom
 * "removed"/"added" changes that are data plumbing, not news, and they
 * were pushed to users as local notifications.
 *
 * Rules:
 *  - Baseline is a partial/stale snapshot (e.g. bundled or federal-only
 *    data standing in for the full database) -> this is a first sync,
 *    never news: persist silently.
 *  - Remote snapshot is OLDER than the baseline -> a stale mirror or
 *    fallback file answered; ignore it entirely (do not persist).
 *  - More than MASS_CHANGE_THRESHOLD changes in one refresh -> a data
 *    incident, not an announcement: persist silently, notify nothing.
 *
 * Dependency-free so it can be unit-tested with node --test.
 */
export const MASS_CHANGE_THRESHOLD = 30;

export type OccupationChangeDecision =
  | 'notify'
  | 'silent-first-sync'
  | 'ignore-regression'
  | 'suppress-mass-change';

export function assessOccupationChanges(input: {
  baselineLikelyStale: boolean;
  currentSnapshotDate?: string;
  remoteSnapshotDate?: string;
  changeCount: number;
}): OccupationChangeDecision {
  if (input.baselineLikelyStale) return 'silent-first-sync';
  if (
    input.currentSnapshotDate &&
    input.remoteSnapshotDate &&
    input.remoteSnapshotDate < input.currentSnapshotDate
  ) {
    return 'ignore-regression';
  }
  if (input.changeCount > MASS_CHANGE_THRESHOLD) return 'suppress-mass-change';
  return 'notify';
}
