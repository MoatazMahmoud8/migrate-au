// Points Calculator Types
export type VisaSubclass = '189' | '190' | '491';

export type EnglishLevel = 'competent' | 'proficient' | 'superior';

export interface PointsInput {
  age: number;
  englishLevel: EnglishLevel;
  australianWorkYears: number;
  overseasWorkYears: number;
  visaSubclass: VisaSubclass;
  hasPartnerSkills: boolean;
  hasPartnerSuperiorEnglish: boolean;
  hasProfessionalYear: boolean;
  hasNaati: boolean;
  hasStateNomination: boolean;
  hasCommunityLanguage: boolean;
  hasAustralianStudy: boolean;
}

export interface PointsBreakdown {
  age: number;
  english: number;
  australianWork: number;
  overseasWork: number;
  partner: number;
  stateNomination: number;
  professionalYear: number;
  naati: number;
  communityLanguage: number;
  australianStudy: number;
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
  subscribedStates: string[];
  subscribedOccupation: string;
  journeyStage: number;
  journeyEntries: JourneyEntry[];
  pinnedStates: string[];
  onboardingComplete: boolean;
  darkModeEnabled?: boolean; // Premium feature only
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
