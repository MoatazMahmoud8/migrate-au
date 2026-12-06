import { UserProfile, UsageLimits } from '../constants/types';

const MONTH_FORMAT = (date: Date = new Date()) => {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

export const PAYWALL_LIMITS = {
  // Points calculator: FREE and unlimited (Mo's approved free/paid
  // split, 6 Dec 2026 — the government calculator is free, so gating
  // ours would cause uninstalls). Usage is still counted for analytics;
  // this ceiling is set so high it never blocks.
  calculatorUses: 999999,
  aiMessages: 3,
  anzscoSearches: 10,
  journeyEntries: 1,
  stateSubscriptions: 2,
  // notificationHistoryDays / realtimeAlerts / pdfExport config removed
  // (2.7.0 cleanup): the helpers that read them had no call sites — the
  // PDF-export gate lives inline in Profile (isPremium check) and no
  // notification-history limit is implemented anywhere. Dead config that
  // implied unimplemented limits must not ship (D14).
  // darkMode REMOVED (2.7.0, design plan §3): dark mode is a system
  // setting, not a paid feature — it is ungated for every user.
};

/**
 * Check if monthly usage limits need to be reset
 */
export function shouldResetMonthlyLimits(lastResetMonth: string | undefined): boolean {
  const currentMonth = MONTH_FORMAT();
  return !lastResetMonth || lastResetMonth !== currentMonth;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Check if the rolling 24h window for aiMessages has elapsed.
 */
export function shouldResetDailyAiLimit(aiMessagesResetAt: string | undefined): boolean {
  if (!aiMessagesResetAt) return true;
  const resetAt = new Date(aiMessagesResetAt).getTime();
  if (Number.isNaN(resetAt)) return true;
  return Date.now() - resetAt >= DAY_MS;
}

/**
 * Get fresh usage limits for current month
 */
export function getFreshUsageLimits(): UsageLimits {
  return {
    calculatorUses: 0,
    aiMessages: 0,
    anzscoSearches: 0,
    lastResetMonth: MONTH_FORMAT(),
    aiMessagesResetAt: new Date().toISOString(),
  };
}

/**
 * Ensure usage limits are initialized and reset if needed.
 *
 * calculatorUses / anzscoSearches reset monthly; aiMessages resets on its
 * own rolling 24h window (independent of the calendar month) since Aria's
 * free quota is "3 messages per 24 hours", not "3 per month".
 */
export function ensureUsageLimits(profile: UserProfile): UsageLimits {
  if (!profile.usageLimits || shouldResetMonthlyLimits(profile.usageLimits.lastResetMonth)) {
    return getFreshUsageLimits();
  }

  let limits = profile.usageLimits;
  if (shouldResetDailyAiLimit(limits.aiMessagesResetAt)) {
    limits = { ...limits, aiMessages: 0, aiMessagesResetAt: new Date().toISOString() };
  }
  return limits;
}

/**
 * Check if user has exceeded limit for a feature
 */
export function hasExceededLimit(
  feature: 'calculator' | 'aiMessages' | 'anzscoSearches',
  profile: UserProfile
): boolean {
  if (profile.isPremium) return false; // Premium users have unlimited

  const limits = ensureUsageLimits(profile);
  const key = feature === 'calculator' ? 'calculatorUses' : feature === 'aiMessages' ? 'aiMessages' : 'anzscoSearches';
  
  return limits[key] >= PAYWALL_LIMITS[key];
}

/**
 * Check if user can add another journey entry
 */
export function canAddJourneyEntry(profile: UserProfile): boolean {
  if (profile.isPremium) return true; // Premium: up to 10 entries
  return (profile.journeyEntries?.length ?? 0) < PAYWALL_LIMITS.journeyEntries;
}

/**
 * Check if user can add another state subscription
 */
export function canAddStateSubscription(profile: UserProfile): boolean {
  if (profile.isPremium) return true; // Premium: unlimited
  return (profile.subscribedStates?.length ?? 0) < PAYWALL_LIMITS.stateSubscriptions;
}

/**
 * Dark mode is ungated (2.7.0) — available to every user.
 * Kept as a function so existing call sites keep compiling.
 */
export function hasDarkMode(_profile: UserProfile): boolean {
  return true;
}

/**
 * Get remaining uses for a feature
 */
export function getRemainingUses(
  feature: 'calculator' | 'aiMessages' | 'anzscoSearches',
  profile: UserProfile
): number | null {
  if (profile.isPremium) return null; // Unlimited

  const limits = ensureUsageLimits(profile);
  const key = feature === 'calculator' ? 'calculatorUses' : feature === 'aiMessages' ? 'aiMessages' : 'anzscoSearches';
  
  return Math.max(0, PAYWALL_LIMITS[key] - limits[key]);
}

/**
 * Increment usage and save
 */
export function incrementUsage(
  feature: 'calculator' | 'aiMessages' | 'anzscoSearches',
  profile: UserProfile
): UserProfile {
  if (profile.isPremium) return profile; // No tracking for premium

  const limits = ensureUsageLimits(profile);
  const key = feature === 'calculator' ? 'calculatorUses' : feature === 'aiMessages' ? 'aiMessages' : 'anzscoSearches';
  
  return {
    ...profile,
    usageLimits: {
      ...limits,
      [key]: limits[key] + 1,
    },
  };
}
