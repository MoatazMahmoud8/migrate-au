// Points Calculator Types
export type VisaSubclass = '189' | '190' | '491';

export type EnglishLevel = 'competent' | 'proficient' | 'superior';

/**
 * Highest educational qualification, per the published points table
 * (Schedule 6D, Migration Regulations 1994). Only the highest counts.
 * - doctorate: doctorate from an Australian educational institution or a
 *   recognised overseas institution — 20 points
 * - bachelorOrMaster: at least a bachelor degree (incl. honours/master) from
 *   an Australian or recognised overseas institution — 15 points
 * - diplomaOrTrade: an Australian diploma or trade qualification, OR an award
 *   or qualification recognised by the relevant assessing authority as
 *   suitable for the nominated occupation — 10 points
 */
export type QualificationLevel =
  | 'none'
  | 'diplomaOrTrade'
  | 'bachelorOrMaster'
  | 'doctorate';

/**
 * Partner factor — exactly one category can apply (published points table):
 * - singleOrCitizenPartner: applicant does not have a partner, OR their
 *   partner is an Australian citizen / permanent resident — 10 points
 * - skilledPartner: partner is also an applicant, under 45, has competent
 *   English and a suitable skills assessment for a listed occupation — 10
 * - competentEnglishPartner: partner is also an applicant and has competent
 *   English (but not the skilled-partner criteria) — 5 points
 * - partnerNoPoints: partner is also an applicant and meets none of the
 *   above — 0 points
 */
export type PartnerCategory =
  | 'singleOrCitizenPartner'
  | 'skilledPartner'
  | 'competentEnglishPartner'
  | 'partnerNoPoints';

export interface PointsInput {
  age: number;
  englishLevel: EnglishLevel;
  australianWorkYears: number;
  overseasWorkYears: number;
  visaSubclass: VisaSubclass;
  qualification: QualificationLevel;
  hasSpecialistEducation: boolean;
  partnerCategory: PartnerCategory;
  hasProfessionalYear: boolean;
  /** NAATI credentialled community language (CCL) — the single published
   *  "credentialled community language" factor (5 points). */
  hasNaati: boolean;
  hasStateNomination: boolean;
  hasAustralianStudy: boolean;
  /** Study in designated regional Australia (additional 5 points, on top of
   *  the Australian study requirement). */
  hasRegionalStudy: boolean;
}

export interface PointsBreakdown {
  age: number;
  english: number;
  australianWork: number;
  overseasWork: number;
  /** Negative adjustment when Australian + overseas skilled employment
   *  together exceed the published 20-point combined cap (0 otherwise). */
  employmentCapAdjustment: number;
  education: number;
  specialistEducation: number;
  partner: number;
  stateNomination: number;
  professionalYear: number;
  communityLanguage: number;
  australianStudy: number;
  regionalStudy: number;
  total: number;
  likelyEligible: boolean;
}

// News / Firestore types
export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  state: string;
  publishedAt: Date;
  source: string;
}

// Chat types
export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: Date;
  /** True for the friendly Aria error bubble (renders a retry action;
   *  the raw backend error is never shown to the user). */
  isError?: boolean;
}

// Journey tracker
export type JourneyStageKey = 'assess' | 'eoi' | 'invite' | 'apply' | 'grant';
export type JourneyVisaType = '189' | '190' | '491' | '186' | '482' | '408' | 'Other';

export interface JourneyEntry {
  id: string;
  visaType: JourneyVisaType;
  anzscoCode?: string;
  occupationName?: string;
  state?: string;            // state code e.g. 'NSW', or undefined for federal
  currentStage: number;     // 0–4 index into JOURNEY_STAGES
  stageDates: Partial<Record<JourneyStageKey, string>>; // ISO date strings
  createdAt: string;
}

// Profile
export interface UsageLimits {
  calculatorUses: number;      // 0-5 per month (free), unlimited for premium
  aiMessages: number;          // 0-3 per rolling 24h window (free), unlimited for premium
  anzscoSearches: number;      // 0-10 per month (free), unlimited for premium
  lastResetMonth: string;      // YYYY-MM format, for monthly reset (calculator/anzscoSearches)
  aiMessagesResetAt?: string;  // ISO timestamp — start of the current 24h window for aiMessages
}

export interface UserProfile {
  name: string;
  anzscoCode: string;
  isPremium: boolean;
  /** ISO date the current RevenueCat entitlement period ends (synced by
   *  syncSubscriptionStatus; null when not premium). Used to bound how
   *  long a stale local isPremium flag can survive without a successful
   *  RevenueCat re-check (D2 leak closure). */
  premiumExpiresAt?: string | null;
  /** ISO timestamp of the last successful RevenueCat entitlement sync. */
  premiumLastSyncAt?: string;
  subscribedStates: string[];
  subscribedOccupation: string;
  journeyStage: number;
  journeyEntries: JourneyEntry[];
  pinnedStates: string[];
  onboardingComplete: boolean;
  darkModeEnabled?: boolean; // User theme preference (ungated since 2.7.0)
  birthDate?: string; // ISO date string, stored locally only (NOT synced to Firebase v1.0)
  usageLimits?: UsageLimits;
  weeklyDigest?: boolean;
  /** Notification Preferences (Profile) — undefined means "use default". */
  notifSkillselect?: boolean;       // default on
  notifProcessingTimes?: boolean;   // default on
  notifOccupationLists?: boolean;   // default on
  notifStateNominations?: boolean;  // default on (master switch for state topics)
  dailyBriefingPush?: boolean;      // default OFF — opt-in only
  journeyManualComplete?: Record<string, boolean>;
}
