import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  RefreshControl,
  Modal,
  ScrollView,
  Alert,
  Share,
  Animated,
  PanResponder,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import { openExternalUrl } from '../utils/openExternalUrl';
import {
  SkilledOccupation,
  SkillList,
  SKILL_LISTS,
  StateCode,
  StateRequirement,
  STATE_CODES,
} from '../constants/skilledOccupations';
import {
  getSkilledOccupations,
  getCachedSkilledOccupations,
  refreshMergedOccupations,
  refreshStateRequirements,
  mergeStateRequirements,
  searchOccupations,
} from '../utils/skilledOccupations';
import { buildVisaMetaMap, DEFAULT_VISA_META, DailyUpdates } from '../utils/dailyUpdates';
import { tap as hapticTap, success as hapticSuccess } from '../utils/haptics';
import { recordEngagement } from '../utils/rateApp';
import { getVisaJourney } from '../constants/visaJourney';
import { getProfile, saveProfile } from '../utils/storage';
import { hasExceededLimit, incrementUsage, getRemainingUses } from '../utils/paywall';
import {
  SalariesSnapshot,
  getSalaryFor,
  formatAnnualShort,
  formatAnnualFull,
} from '../utils/salaries';
import { VISA_FEES } from '../constants/visaFees';
import type { VisaFeeEntry } from '../constants/visaFees';
import { PaywallModal } from '../components/PaywallModal';
import { getWatchlistUid } from '../utils/firebaseAuth';
import { listWatchlist, saveWatchlistItem, removeWatchlistItem, WatchlistItem } from '../utils/watchlist';
import { BlurView } from 'expo-blur';
import Constants from 'expo-constants';
import { captureAndShareCard, DEFAULT_SHARE_MESSAGE } from '../utils/shareCard';
import { BrandedFooter } from '../components/BrandedFooter';
import { ShareCardHost } from '../components/ShareCardHost';

type ListFilter = 'All' | SkillList;
type JurisdictionFilter = 'All' | 'Federal' | StateCode;

/** Deduplicate occupations by ANZSCO code, keeping first occurrence */
function deduplicateOccupations(items: SkilledOccupation[]): SkilledOccupation[] {
  const seen = new Set<string>();
  return items.filter((o) => {
    if (seen.has(o.anzsco)) return false;
    seen.add(o.anzsco);
    return true;
  });
}

const LIST_COLORS: Record<SkillList, string> = {
  CSOL: Colors.accent,
  MLTSSL: Colors.success,
  STSOL: Colors.warning,
  ROL: Colors.accentPurple,
};

const LIST_DESCRIPTIONS: Record<'All' | SkillList, string> = {
  All:   'All ANZSCO occupations',
  CSOL:  'SC 482 Core Skills stream',
  MLTSSL:'SC 189 · 190 · 491 · 485',
  STSOL: 'SC 482 Short-term (legacy)',
  ROL:   'SC 491 · 494 Regional',
};

const STATE_COLORS: Record<StateCode, string> = {
  NSW: '#4F8EF7',
  VIC: '#00C2FF',
  QLD: '#FF6B8A',
  WA: '#FFCD00',
  SA: '#FF7043',
  TAS: '#00D68F',
  ACT: '#A78BFA',
  NT: '#FFB800',
};

// ─── State nomination status (freemium discovery hook) ─────────────────────

type StateNominationStatus = 'open' | 'conditional' | 'closed' | 'unverified';

interface StateStatusInfo {
  kind: StateNominationStatus;
  label: string;
  visas: string[];
}

/** Classify a state's nomination status for a given occupation so we can show
 *  a clean green/yellow/red pill without a user needing to tap in. */
function getStateStatusInfo(item: SkilledOccupation, s: StateCode): StateStatusInfo {
  const reqs = item.stateRequirements?.[s] as any;
  const seedVisas = item.states?.[s] ?? [];

  if (!reqs) {
    if (seedVisas.length > 0) {
      return { kind: 'open', label: `Listed for EOI (${seedVisas.join(' / ')}) in published criteria`, visas: seedVisas };
    }
    return { kind: 'closed', label: 'Not listed in the published criteria we hold', visas: [] };
  }

  const sponsoredVisas = (['190', '491'] as const).filter((v) => reqs?.[v]?.status === 'sponsored');
  if (sponsoredVisas.length === 0) {
    // Some states' official nomination lists can't be reliably scraped
    // (blocked/moved/non-machine-readable pages -- see
    // generate_visa_specific_requirements.py). We show a neutral "Not
    // Verified" indicator rather than falsely claiming Closed, which would
    // tell an eligible applicant they have no pathway when we simply don't
    // know either way.
    const unverifiedVisas = (['190', '491'] as const).filter((v) => reqs?.[v]?.status === 'unverified');
    if (unverifiedVisas.length > 0) {
      return { kind: 'unverified', label: 'Not Verified — Check Official Site', visas: [] };
    }
    return { kind: 'closed', label: 'Closed', visas: [] };
  }

  // A state is only "Onshore Only" when a sponsored visa explicitly requires
  // residency AND explicitly rules out offshore applicants. Note: the
  // scraped `residencyRequired` flag on SC 491 actually represents a
  // *regional-living* requirement (must live/work in a designated regional
  // area once granted), not an onshore-application restriction -- treating
  // it as the latter previously made every state with an open 491 stream
  // (i.e. almost every state, including VIC and WA, which both accept
  // offshore candidates) get blanket-labelled "🟡 Onshore Only".
  // `offshoreEligible` isn't populated in the current ingested dataset, so
  // until a state explicitly flags `offshoreEligible: false`, we don't show
  // this warning at all -- a conservative default that favours "Open" over
  // a potentially wrong restrictive label.
  const onshoreOnly = sponsoredVisas.some(
    (v) => reqs[v]?.residencyRequired === true && reqs[v]?.offshoreEligible === false,
  );
  const jobOfferReq = sponsoredVisas.some((v) => reqs[v]?.jobOfferRequired === true);
  if (onshoreOnly || jobOfferReq) {
    const reasons = [onshoreOnly && 'Onshore Only', jobOfferReq && 'Job Offer Req'].filter(Boolean) as string[];
    return { kind: 'conditional', label: reasons.join(' \u00b7 '), visas: sponsoredVisas };
  }

  return { kind: 'open', label: `Listed for EOI (${sponsoredVisas.join(' / ')}) in published criteria`, visas: sponsoredVisas };
}

/** First state that's Open, else first Conditional, else null (all closed). */
function getDefaultEligibleState(item: SkilledOccupation): StateCode | null {
  const statuses = STATE_CODES.map((s) => ({ s, info: getStateStatusInfo(item, s) }));
  const open = statuses.find((x) => x.info.kind === 'open');
  if (open) return open.s;
  const conditional = statuses.find((x) => x.info.kind === 'conditional');
  return conditional ? conditional.s : null;
}

// Australian University Graduate Pathways by State
const STATE_UNIVERSITIES: Record<StateCode, string[]> = {
  NSW: [
    'University of Sydney',
    'UNSW Sydney',
    'University of Technology Sydney (UTS)',
    'Macquarie University',
    'Western Sydney University',
    'University of Newcastle',
    'University of Wollongong',
  ],
  VIC: [
    'University of Melbourne',
    'Monash University',
    'RMIT University',
    'Deakin University',
    'La Trobe University',
    'Swinburne University',
  ],
  QLD: [
    'University of Queensland (UQ)',
    'Queensland University of Technology (QUT)',
    'Griffith University',
    'James Cook University (JCU)',
    'Bond University',
    'Central Queensland University (CQU)',
  ],
  WA: [
    'University of Western Australia (UWA)',
    'Curtin University',
    'Murdoch University',
    'Edith Cowan University (ECU)',
  ],
  SA: [
    'University of Adelaide',
    'Flinders University',
    'University of South Australia (UniSA)',
    'Carnegie Mellon University Adelaide',
    'Torrens University',
  ],
  TAS: [
    'University of Tasmania (UTAS)',
  ],
  ACT: [
    'Australian National University (ANU)',
    'University of Canberra (UC)',
    'UNSW Canberra (ADFA)',
    'Australian Catholic University',
  ],
  NT: [
    'Charles Darwin University (CDU)',
  ],
};

const GRADUATE_BENEFITS: Record<StateCode, string[]> = {
  NSW: [
    'NSW Skills List Stream 2 (Living in NSW)',
    'Wider occupation eligibility',
    'Lower experience requirements',
  ],
  VIC: [
    'Special pathway for researchers (PhD)',
    'Lower salary threshold for academics',
    'Faster processing',
  ],
  QLD: [
    'Access to QLD Skilled Graduate Stream',
    'Lower salary thresholds',
    'Access to regional QLD opportunities',
  ],
  WA: [
    'Access to WA Graduate Stream',
    'Reduced salary requirements',
    'Special pathway for healthcare/STEM',
  ],
  SA: [
    'Exclusive Supplementary Skilled List access',
    'Lower salary threshold',
    'Easier nomination process',
  ],
  TAS: [
    'Lower salary requirement (-15%)',
    'Reduced experience requirement',
    'Exclusive occupations available',
  ],
  ACT: [
    'Access to ACT Critical Skills List',
    'Lower salary requirement',
    'Faster processing through ACT matrix',
  ],
  NT: [
    'Most flexible requirements in Australia',
    'Lower salary threshold',
    'Direct pathway to permanent residence',
  ],
};

// ─── English requirements per visa subclass ───────────────────────────────
interface EnglishReq {
  level: string;
  description: string;
  ielts: string;        // e.g. "6.0 each band"
  pte: string;
  toefl: string;
  oet: string;
  scoreDate: string;
  color: string;
}
const VISA_ENGLISH: Record<string, EnglishReq> = {
  '189': {
    level: 'Competent English',
    description: 'Required to sit the skills assessment and earn points.',
    ielts: '6.0 each band', pte: '47 L · 48 R · 51 W · 54 S', toefl: '16 L · 16 R · 19 W · 19 S', oet: '290 L · 310 R · 290 W · 330 S', scoreDate: '7 Aug 2025',
    color: Colors.accent,
  },
  '190': {
    level: 'Competent English',
    description: 'Must be met at time of invitation.',
    ielts: '6.0 each band', pte: '47 L · 48 R · 51 W · 54 S', toefl: '16 L · 16 R · 19 W · 19 S', oet: '290 L · 310 R · 290 W · 330 S', scoreDate: '7 Aug 2025',
    color: Colors.accent,
  },
  '491': {
    level: 'Competent English',
    description: 'Required for all applicants.',
    ielts: '6.0 each band', pte: '47 L · 48 R · 51 W · 54 S', toefl: '16 L · 16 R · 19 W · 19 S', oet: '290 L · 310 R · 290 W · 330 S', scoreDate: '7 Aug 2025',
    color: Colors.accent,
  },
  '482': {
    level: 'SC 482 minimum English',
    description: 'Core and Specialist Skills streams, unless an exemption applies.',
    ielts: '5.0 each band', pte: '33 L · 36 R · 29 W · 24 S', toefl: '8 L · 8 R · 9 W · 14 S', oet: '220 L · 240 R · 200 W · 270 S', scoreDate: '13 Sep 2025',
    color: Colors.success,
  },
  '186': {
    level: 'Competent English',
    description: 'Required for Direct Entry and Agreement streams.',
    ielts: '6.0 each band', pte: '47 L · 48 R · 51 W · 54 S', toefl: '16 L · 16 R · 19 W · 19 S', oet: '290 L · 310 R · 290 W · 330 S', scoreDate: '7 Aug 2025',
    color: Colors.accent,
  },
  '485': {
    level: 'Competent English',
    description: 'Required unless you studied in Australia for 2+ years.',
    ielts: '6.0 each band', pte: '50 each component', toefl: '12 L · 13 R · 21 W · 18 S', oet: 'Check current SC 485 requirements', scoreDate: 'current visa rules',
    color: Colors.accent,
  },
  '494': {
    level: 'Competent English',
    description: 'Required at time of application.',
    ielts: '6.0 each band', pte: '47 L · 48 R · 51 W · 54 S', toefl: '16 L · 16 R · 19 W · 19 S', oet: '290 L · 310 R · 290 W · 330 S', scoreDate: '7 Aug 2025',
    color: Colors.accent,
  },
};

const OET_ASSESSING_AUTHORITIES = new Set([
  'ANMAC', 'Medical Board', 'Medical Board of Australia', 'MedBA', 'ADC', 'Dietitians Australia', 'DAA',
  'OTC', 'OCANZ', 'APC', 'APharmC', 'PodBA', 'ASMIRT', 'ANZSNM', 'SPA', 'AVBC',
]);

function supportsOet(occupation: SkilledOccupation): boolean {
  if (OET_ASSESSING_AUTHORITIES.has(occupation.assessingAuthority ?? '')) return true;
  return /doctor|medical practitioner|physician|surgeon|psychiatrist|anaesthetist|pharmacist|nurse|midwi(?:fe|ves)|dentist|dental (?:specialist|hygienist|therapist|prosthetist)|dietitian|occupational therapist|optometrist|physiotherapist|podiatrist|radiographer|radiation therapist|sonographer|nuclear medicine technologist|speech pathologist|veterinarian/i.test(occupation.name);
}

interface FederalVisaCondition {
  title: string;
  summary: string;
  pathway: string;
  category: 'permanent' | 'provisional';
  fee: string;
  /** Secondary applicant (adult 18+) fee */
  familyFeeAdult: string;
  /** Secondary applicant (child under 18) fee */
  familyFeeChild: string;
  processingTime: string;
  minPoints?: number;
  points: string[];
  sourceUrl: string;
}

const FEDERAL_VISA_CONDITIONS: Record<string, FederalVisaCondition> = {
  '189': {
    title: 'Skilled Independent',
    summary: 'Points-tested permanent visa with no state or employer sponsor.',
    pathway: 'PR Direct Entry',
    category: 'permanent',
    fee: 'AUD $6,140 (primary applicant)',
    familyFeeAdult: 'AUD $3,070 per adult',
    familyFeeChild: 'AUD $1,535 per child',
    processingTime: '6 – 12 months (75% of cases)',
    minPoints: 65,
    points: ['SkillSelect invitation required', 'Minimum 65 points on the points test', 'Positive skills assessment required', 'Competent English required', 'Age must be under 45 at time of invitation'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-independent-189',
  },
  '190': {
    title: 'Skilled Nominated',
    summary: 'Permanent visa requiring nomination by a state or territory.',
    pathway: 'State Nominated PR',
    category: 'permanent',
    fee: 'AUD $6,140 (primary applicant)',
    familyFeeAdult: 'AUD $3,070 per adult',
    familyFeeChild: 'AUD $1,535 per child',
    processingTime: '6 – 24 months (varies by state)',
    minPoints: 65,
    points: ['State or territory nomination required (+5 points)', 'Minimum 65 points on the points test', 'Positive skills assessment required', 'Competent English required', 'Age must be under 45'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-nominated-190',
  },
  '491': {
    title: 'Skilled Work Regional',
    summary: 'Regional provisional visa requiring state nomination or eligible family sponsorship.',
    pathway: 'Regional Provisional',
    category: 'provisional',
    fee: 'AUD $6,140 (primary applicant)',
    familyFeeAdult: 'AUD $3,070 per adult',
    familyFeeChild: 'AUD $1,535 per child',
    processingTime: '6 – 18 months',
    minPoints: 65,
    points: ['Regional nomination or eligible family sponsorship (+15 points)', 'Minimum 65 points on the points test', 'Positive skills assessment required', 'Competent English required', 'Must live and work in a designated regional area'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-work-regional-provisional-491',
  },
  '482': {
    title: 'Skills in Demand',
    summary: 'Temporary employer-sponsored visa for nominated occupations.',
    pathway: 'Employer Sponsored · Temporary',
    category: 'provisional',
    fee: 'AUD $4,015 (primary applicant)',
    familyFeeAdult: 'AUD $2,010 per adult',
    familyFeeChild: 'AUD $1,005 per child',
    processingTime: '1 – 6 months',
    points: ['Approved employer sponsor required', 'Employer nomination required', 'Occupation must be on relevant list', 'Market salary rate must be met', 'English and work-experience requirements apply'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skills-in-demand-482',
  },
  '186': {
    title: 'Employer Nomination Scheme',
    summary: 'Permanent employer-sponsored visa for nominated skilled workers.',
    pathway: 'Employer Sponsored PR',
    category: 'permanent',
    fee: 'AUD $6,140 (primary applicant)',
    familyFeeAdult: 'AUD $3,070 per adult',
    familyFeeChild: 'AUD $1,535 per child',
    processingTime: '6 – 18 months',
    points: ['Approved Australian employer nomination required', 'Occupation and stream requirements apply', 'Skills assessment may be required (Direct Entry)', 'Competent English required', 'Age and work-experience rules apply'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/employer-nomination-scheme-186',
  },
  '485': {
    title: 'Temporary Graduate',
    summary: 'Temporary visa for eligible recent graduates with Australian study.',
    pathway: 'Graduate · Temporary',
    category: 'provisional',
    fee: 'AUD $5,750 (primary applicant)',
    familyFeeAdult: 'AUD $2,875 per adult',
    familyFeeChild: 'AUD $1,450 per child',
    processingTime: '2 – 6 months',
    points: ['Must have completed an eligible Australian qualification', 'Applied within 6 months of completing studies', 'Age and qualification rules apply', 'Competent English required'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/temporary-graduate-485',
  },
  '494': {
    title: 'Skilled Employer Sponsored Regional',
    summary: 'Regional provisional employer-sponsored visa.',
    pathway: 'Employer Sponsored · Regional',
    category: 'provisional',
    fee: 'AUD $6,140 (primary applicant)',
    familyFeeAdult: 'AUD $2,010 per adult',
    familyFeeChild: 'AUD $1,005 per child',
    processingTime: '6 – 18 months',
    points: ['Employer in designated regional area required', 'Employer nomination required', 'Skills assessment usually required', 'English and work-experience rules apply', 'Must live and work in designated regional area'],
    sourceUrl: 'https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/skilled-employer-sponsored-regional-494',
  },
};

// ─── Assessing authority details ──────────────────────────────────────────
interface AuthorityInfo {
  name: string;
  assesses: string;
  website: string;
  typicalTime: string;
  fee: string;
  documents: string[];
  notes: string[];
}
const AUTHORITY_INFO: Record<string, AuthorityInfo> = {
  'VETASSESS': {
    name: 'VETASSESS',
    assesses: 'General professionals (management, health, science, education, legal, and more)',
    website: 'https://www.vetassess.com.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $650 – $1,050 (varies by occupation type)',
    documents: [
      'Certified copies of all academic qualifications',
      'Official transcripts (translated to English if required)',
      'Detailed employment reference letters on company letterhead',
      'Comprehensive CV / résumé',
      'Certified passport copy',
      'Registration or licence certificates (if applicable)',
    ],
    notes: [
      'Some occupations require a Technical Interview',
      'Assessment result valid for 3 years',
    ],
  },
  'ACS': {
    name: 'ACS (Australian Computer Society)',
    assesses: 'ICT / Information Technology professionals',
    website: 'https://www.acs.org.au/msa',
    typicalTime: '4–8 weeks',
    fee: 'AUD $625–$1,498 excl GST (General Skills / Post-Aus Study / RPL)',
    documents: [
      'Academic degree certificates and transcripts',
      'Employment reference letters (per role, on letterhead)',
      'Statutory declaration if employer no longer exists',
      'CV with full employment history',
      'Certified passport copy',
      'RPL evidence if no formal ICT degree',
    ],
    notes: [
      'RPL (Recognition of Prior Learning) pathway available for non-ICT degrees',
      'Result valid for 3 years',
    ],
  },
  'Engineers Australia': {
    name: 'Engineers Australia',
    assesses: 'Engineering professionals (civil, mechanical, electrical, software, etc.)',
    website: 'https://www.engineersaustralia.org.au/msa',
    typicalTime: '10–16 weeks',
    fee: 'AUD $347–$1,815 incl GST (varies by pathway — CDR, Accord, Australian qual)',
    documents: [
      'CDR — Competency Demonstration Report (3 career episodes + summary statement)',
      'Academic transcripts and degree certificates',
      'English translations if documents not in English',
      'Passport copy',
      'Employment references (optional but strengthens application)',
    ],
    notes: [
      'Washington Accord graduates may use a faster pathway',
      'Fast-track option may be available for chartered engineers',
    ],
  },
  'ANMAC': {
    name: 'ANMAC (Australian Nursing & Midwifery Accreditation Council)',
    assesses: 'Registered nurses, enrolled nurses, and midwives',
    website: 'https://www.anmac.org.au',
    typicalTime: '6–8 weeks',
    fee: 'AUD $395–$595 (modified $395 / full $595)',
    documents: [
      'Nursing/midwifery degree certificate and transcripts',
      'Current professional registration certificate',
      'Evidence of clinical practice hours',
      'English proficiency results (OET B or IELTS 7.0 in all 4 components)',
      'Certified passport copy',
      'Reference from employer or clinical supervisor',
    ],
    notes: [
      'Must also register with AHPRA after migration',
      'Assessment valid for 2 years',
    ],
  },
  'AASW': {
    name: 'AASW (Australian Association of Social Workers)',
    assesses: 'Social workers',
    website: 'https://www.aasw.asn.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $440 – $620',
    documents: [
      'Social work degree certificate and official transcripts',
      'Course outline / subject descriptions',
      'Certified passport copy',
      'Evidence of field placement hours',
    ],
    notes: ['Must hold a qualifying social work degree'],
  },
  'TRA': {
    name: 'TRA (Trades Recognition Australia)',
    assesses: 'Trade occupations (electricians, plumbers, motor mechanics, etc.)',
    website: 'https://www.tra.gov.au',
    typicalTime: '3–6 months',
    fee: 'AUD $130 (application fee)',
    documents: [
      'Trade certificates or apprenticeship records',
      'Employment references detailing trade duties',
      'Licences or registrations held',
      'Certified passport copy',
      'Photos of trade work (if required by assessor)',
    ],
    notes: [
      'Practical on-the-job assessment may be required',
      'Outcome is an AQF Certificate III equivalent',
      'State licensing required separately after migration',
    ],
  },
  'CPAA': {
    name: 'CPA Australia',
    assesses: 'Accountants and finance professionals',
    website: 'https://www.cpaaustralia.com.au',
    typicalTime: '4–8 weeks',
    fee: 'AUD $800 – $1,100',
    documents: [
      'Academic degree certificate and transcripts',
      'Detailed subject outlines / course descriptions',
      'Evidence of relevant work experience',
      'Certified passport copy',
    ],
    notes: ['Recognised for SC 189/190/491 skills assessment'],
  },
  'CAANZ': {
    name: 'Chartered Accountants Australia & New Zealand',
    assesses: 'Accountants (CA/ACA pathway)',
    website: 'https://www.charteredaccountantsanz.com',
    typicalTime: '4–8 weeks',
    fee: 'AUD $700 – $1,000',
    documents: [
      'Academic degree certificate and transcripts',
      'Subject descriptions for accounting-related units',
      'Employer references confirming finance/accounting experience',
      'Certified passport copy',
    ],
    notes: [],
  },
  'IPA': {
    name: 'IPA (Institute of Public Accountants)',
    assesses: 'Accountants',
    website: 'https://www.publicaccountants.org.au',
    typicalTime: '4–8 weeks',
    fee: 'AUD $600 – $900',
    documents: [
      'Degree certificate and transcripts',
      'Subject outlines for accounting units',
      'Work experience evidence',
      'Certified passport copy',
    ],
    notes: [],
  },
  'AITSL': {
    name: 'AITSL (Australian Institute for Teaching and School Leadership)',
    assesses: 'Teachers (primary and secondary)',
    website: 'https://www.aitsl.edu.au',
    typicalTime: '3–4 months',
    fee: 'AUD $400 – $500',
    documents: [
      'Teaching degree certificate and transcripts',
      'Evidence of teaching registration/licence in home country',
      'Detailed curriculum/course description',
      'Evidence of English proficiency',
      'Certified passport copy',
    ],
    notes: [
      'Must demonstrate qualification is comparable to Australian standards',
      'State teacher registration required separately',
    ],
  },
  'AHPRA': {
    name: 'AHPRA (Australian Health Practitioner Regulation Agency)',
    assesses: 'Medical doctors, dentists, physiotherapists, psychologists, pharmacists, and other regulated health professions',
    website: 'https://www.ahpra.gov.au',
    typicalTime: '3–6 months',
    fee: 'AUD $380 – $800 (varies by profession)',
    documents: [
      'Primary medical/health qualification certificate',
      'Official academic transcripts',
      'Proof of current registration/licence in home country',
      'English proficiency test results (OET or IELTS)',
      'Certified identity documents (passport)',
      'Criminal history check',
      'References from supervisors (for some professions)',
    ],
    notes: [
      'Covers 16 regulated health professions',
      'Registration required to practise in Australia',
      'Assessment and registration are handled together',
    ],
  },
  'AACA': {
    name: 'AACA (Architects Accreditation Council of Australia)',
    assesses: 'Architects',
    website: 'https://www.aaca.org.au',
    typicalTime: '8–16 weeks',
    fee: 'AUD $1,200 – $1,500',
    documents: [
      'Architecture degree certificate and transcripts',
      'Portfolio of architectural work (drawings, projects)',
      'Evidence of professional registration in home country',
      'Employer references',
      'Certified passport copy',
    ],
    notes: [
      'Overseas architects must pass the OAA (Overseas Architects Assessment)',
      'State Board registration required to practise',
    ],
  },
  'NAATI': {
    name: 'NAATI (National Accreditation Authority for Translators and Interpreters)',
    assesses: 'Translators and interpreters',
    website: 'https://www.naati.com.au',
    typicalTime: '4–8 weeks',
    fee: 'AUD $580 – $750',
    documents: [
      'Proof of language qualifications or professional experience',
      'Evidence of work as a translator/interpreter',
      'Certified passport copy',
      'Application form and supporting statement',
    ],
    notes: ['NAATI credential recognition for certified practitioners', 'NAATI points bonus (5 pts) available on the points test'],
  },
  'AIQS': {
    name: 'AIQS (Australian Institute of Quantity Surveyors)',
    assesses: 'Quantity surveyors and construction economists',
    website: 'https://www.aiqs.com.au',
    typicalTime: '6–10 weeks',
    fee: 'AUD $600 – $800',
    documents: [
      'Quantity surveying / construction degree certificate and transcripts',
      'Course descriptions for relevant subjects',
      'Employment references from quantity surveying roles',
      'CV',
      'Certified passport copy',
    ],
    notes: [],
  },
  'ACECQA': {
    name: 'ACECQA (Australian Children\'s Education & Care Quality Authority)',
    assesses: 'Early childhood educators and childcare workers',
    website: 'https://www.acecqa.gov.au',
    typicalTime: '6–10 weeks',
    fee: 'AUD $550 – $700',
    documents: [
      'Childcare or early childhood education qualifications',
      'Certified transcripts',
      'Certified passport copy',
      'Proof of professional registration (if applicable)',
    ],
    notes: [],
  },
  'SPA': {
    name: 'Speech Pathology Australia',
    assesses: 'Speech pathologists',
    website: 'https://www.speechpathologyaustralia.org.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $900 – $1,200',
    documents: [
      'Speech pathology degree certificate and official transcripts',
      'Evidence of supervised clinical placement hours',
      'Professional registration certificate (if applicable)',
      'English proficiency evidence (IELTS / OET)',
      'Certified passport copy',
      'Employment references',
    ],
    notes: [
      'Assessment result used for AHPRA registration and visa purposes',
    ],
  },
  'AIPM': {
    name: 'AIPM (Australian Institute of Project Management)',
    assesses: 'Project managers and program managers',
    website: 'https://www.aipm.com.au',
    typicalTime: '4–8 weeks',
    fee: 'AUD $500 – $700',
    documents: [
      'Degree certificate and transcripts (any field)',
      'Project management certifications (PMP, PRINCE2, etc.) if held',
      'Detailed employment references describing PM responsibilities',
      'CV',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Dental ───────────────────────────────────────────────────────────────
  'ADC': {
    name: 'ADC (Australian Dental Council)',
    assesses: 'Dentists, dental hygienists, dental therapists, dental prosthetists',
    website: 'https://www.adc.org.au',
    typicalTime: '12–18 months',
    fee: 'AUD $2,000 – $3,500 (includes written & practical exams)',
    documents: [
      'Dental degree certificate and official transcripts',
      'Registration/licence in home country',
      'Clinical experience records',
      'English proficiency results (OET or IELTS)',
      'Certified passport copy',
      'Criminal history check',
    ],
    notes: [
      'Assessment includes written and clinical examinations',
      'Must also register with AHPRA (Dental Board) to practise',
    ],
  },

  // ─── Medical Sciences ─────────────────────────────────────────────────────
  'AIMS': {
    name: 'AIMS (Australian Institute of Medical Scientists)',
    assesses: 'Medical scientists and laboratory medicine professionals',
    website: 'https://www.aims.org.au',
    typicalTime: '6–10 weeks',
    fee: 'AUD $600 – $900',
    documents: [
      'Medical science / biomedical science degree and transcripts',
      'Evidence of laboratory work experience',
      'Employment references',
      'Certified passport copy',
    ],
    notes: ['Assesses for all medical scientist ANZSCO occupations'],
  },

  // ─── Medical Imaging & Radiation ─────────────────────────────────────────
  'ASMIRT': {
    name: 'ASMIRT (Australian Society of Medical Imaging and Radiation Therapy)',
    assesses: 'Medical radiation practitioners, diagnostic radiographers, radiation therapists, sonographers',
    website: 'https://www.asmirt.org',
    typicalTime: '8–12 weeks',
    fee: 'AUD $700 – $1,100',
    documents: [
      'Medical imaging / radiation therapy degree and transcripts',
      'Registration or licence in home country',
      'Clinical placement records',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Medical Physics ──────────────────────────────────────────────────────
  'ACPSEM': {
    name: 'ACPSEM (Australasian College of Physical Scientists & Engineers in Medicine)',
    assesses: 'Medical physicists and biomedical engineers (clinical)',
    website: 'https://www.acpsem.org.au',
    typicalTime: '10–14 weeks',
    fee: 'AUD $800 – $1,200',
    documents: [
      'Physics or engineering degree and transcripts',
      'Evidence of clinical medical physics experience',
      'Publication list (if applicable)',
      'Employment references',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Physiotherapy ────────────────────────────────────────────────────────
  'APC': {
    name: 'APC (Australian Physiotherapy Council)',
    assesses: 'Physiotherapists',
    website: 'https://www.physiocouncil.com.au',
    typicalTime: '8–16 weeks',
    fee: 'AUD $1,200 – $2,000 (pathway dependent)',
    documents: [
      'Physiotherapy degree certificate and transcripts',
      'Evidence of supervised clinical hours',
      'Professional registration certificate',
      'English proficiency results (OET B or IELTS 7.0)',
      'Certified passport copy',
      'Criminal history check',
    ],
    notes: [
      'Multiple pathways: FLYR, Express FLYR, and APEP',
      'Practical assessment may be required',
    ],
  },

  // ─── Pharmacy ─────────────────────────────────────────────────────────────
  'APharmC': {
    name: 'APC (Australian Pharmacy Council)',
    assesses: 'Pharmacists',
    website: 'https://www.pharmacycouncil.org.au',
    typicalTime: '12–20 weeks',
    fee: 'AUD $1,500 – $2,500 (includes exams)',
    documents: [
      'Pharmacy degree certificate and official transcripts',
      'Registration/licence in home country',
      'Evidence of internship / supervised practice',
      'English proficiency results (OET or IELTS)',
      'Certified passport copy',
      'Criminal history check',
    ],
    notes: [
      'Assessment includes OPRA® or CAOP® written examination',
      'Must register with AHPRA (Pharmacy Board) to practise',
    ],
  },

  // ─── Psychology ───────────────────────────────────────────────────────────
  'APS': {
    name: 'APS (Australian Psychological Society)',
    assesses: 'Psychologists',
    website: 'https://www.psychology.org.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $1,000 – $1,500',
    documents: [
      'Psychology degree(s) and official transcripts',
      'Evidence of supervised practice hours',
      'Registration/licence in home country',
      'English proficiency evidence',
      'Certified passport copy',
    ],
    notes: [
      'Must also register with AHPRA (Psychology Board) to practise',
    ],
  },

  // ─── Osteopathy ───────────────────────────────────────────────────────────
  'AOAC': {
    name: 'AOAC (Australasian Osteopathic Accreditation Council)',
    assesses: 'Osteopaths',
    website: 'https://www.osteopathiccouncil.org.au',
    typicalTime: '10–14 weeks',
    fee: 'AUD $900 – $1,400',
    documents: [
      'Osteopathic degree certificate and transcripts',
      'Registration/licence in home country',
      'Evidence of supervised clinical training',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Orthotics & Prosthetics ──────────────────────────────────────────────
  'AOPA': {
    name: 'AOPA (Australian Orthotic Prosthetic Association)',
    assesses: 'Orthotists and prosthetists',
    website: 'https://www.aopa.org.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $900 – $1,300',
    documents: [
      'Orthotics/prosthetics degree and transcripts',
      'Registration/licence in home country',
      'Clinical placement records',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Occupational Therapy ─────────────────────────────────────────────────
  'OTC': {
    name: 'OTC (Occupational Therapy Council of Australia)',
    assesses: 'Occupational therapists',
    website: 'https://www.otcouncil.com.au',
    typicalTime: '8–10 weeks',
    fee: 'AUD $800 – $1,200',
    documents: [
      'Occupational therapy degree and official transcripts',
      'Evidence of supervised clinical placements',
      'Registration/licence in home country',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: ['Must also register with AHPRA (OT Board) to practise'],
  },

  // ─── Podiatry ─────────────────────────────────────────────────────────────
  'PodBA': {
    name: 'Podiatry Board of Australia (via AHPRA)',
    assesses: 'Podiatrists',
    website: 'https://www.podiatryboard.gov.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $800 – $1,200',
    documents: [
      'Podiatry degree and official transcripts',
      'Registration/licence in home country',
      'Clinical practice records',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: ['Registration handled through AHPRA'],
  },

  // ─── Dietetics ────────────────────────────────────────────────────────────
  'Dietitians Australia': {
    name: 'Dietitians Australia (formerly DAA)',
    assesses: 'Dietitians and nutrition scientists',
    website: 'https://dietitiansaustralia.org.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $700 – $1,000',
    documents: [
      'Nutrition/dietetics degree certificate and official transcripts',
      'Evidence of supervised professional practice',
      'Employment references',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Maritime ─────────────────────────────────────────────────────────────
  'AMSA': {
    name: 'AMSA (Australian Maritime Safety Authority)',
    assesses: 'Ship masters, maritime officers, marine surveyors',
    website: 'https://www.amsa.gov.au',
    typicalTime: '10–16 weeks',
    fee: 'AUD $1,000 – $2,000',
    documents: [
      'Maritime qualifications and certificates of competency',
      'Seafaring service record / sea-time logbook',
      'STCW certificates',
      'Medical fitness certificate',
      'Certified passport copy',
    ],
    notes: [
      'Governed by STCW Convention standards',
      'Certificates must be recognised by the Australian flag state',
    ],
  },

  // ─── Aviation ─────────────────────────────────────────────────────────────
  'CASA': {
    name: 'CASA (Civil Aviation Safety Authority)',
    assesses: 'Aircraft maintenance engineers, avionics engineers, air traffic controllers',
    website: 'https://www.casa.gov.au',
    typicalTime: '10–18 weeks',
    fee: 'AUD $1,500 – $3,000',
    documents: [
      'Overseas aviation licence or authorisation',
      'Maintenance / engineering logbook',
      'Type-rating certificates',
      'Medical class certificate (pilots)',
      'Certified passport copy',
    ],
    notes: [
      'Australian licence or authorisation must be issued by CASA after assessment',
      'Written examinations may be required',
    ],
  },

  // ─── Veterinary ───────────────────────────────────────────────────────────
  'AVBC': {
    name: 'AVBC (Australasian Veterinary Boards Council)',
    assesses: 'Veterinarians',
    website: 'https://www.avbc.asn.au',
    typicalTime: '12–18 months',
    fee: 'AUD $2,000 – $3,500 (includes AVE exam)',
    documents: [
      'Veterinary degree and official transcripts',
      'Registration/licence in home country',
      'Evidence of clinical experience',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: [
      'Includes the Australian Veterinary Examination (AVE)',
      'State Veterinary Board registration required to practise',
    ],
  },

  // ─── Chiropractic ─────────────────────────────────────────────────────────
  'CCEA': {
    name: 'CCEA (Council on Chiropractic Education Australasia)',
    assesses: 'Chiropractors',
    website: 'https://www.ccea.com.au',
    typicalTime: '10–16 weeks',
    fee: 'AUD $1,200 – $2,000',
    documents: [
      'Chiropractic degree and official transcripts',
      'Registration/licence in home country',
      'Evidence of clinical practice',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: ['Assessment may include a competency-based practical component'],
  },

  // ─── Chinese Medicine ─────────────────────────────────────────────────────
  'CMBA': {
    name: 'Chinese Medicine Board of Australia (via AHPRA)',
    assesses: 'Chinese medicine practitioners, acupuncturists, Chinese herbal medicine practitioners',
    website: 'https://www.chinesemedicineboard.gov.au',
    typicalTime: '10–16 weeks',
    fee: 'AUD $800 – $1,500',
    documents: [
      'Chinese medicine / acupuncture qualification and transcripts',
      'Registration/licence in home country',
      'Evidence of supervised clinical hours',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: ['Registration handled through AHPRA'],
  },

  // ─── Optometry ────────────────────────────────────────────────────────────
  'OCANZ': {
    name: 'OCANZ (Optometry Council of Australia and New Zealand)',
    assesses: 'Optometrists',
    website: 'https://www.ocanz.org',
    typicalTime: '10–14 weeks',
    fee: 'AUD $1,000 – $1,800',
    documents: [
      'Optometry degree and official transcripts',
      'Registration/licence in home country',
      'Evidence of clinical experience',
      'English proficiency results',
      'Certified passport copy',
    ],
    notes: ['Assessment may include a practical/clinical component'],
  },

  // ─── Nuclear Medicine ─────────────────────────────────────────────────────
  'ANZSNM': {
    name: 'ANZSNM (Australian & New Zealand Society of Nuclear Medicine)',
    assesses: 'Nuclear medicine technologists',
    website: 'https://www.anzsnm.org.au',
    typicalTime: '8–12 weeks',
    fee: 'AUD $700 – $1,100',
    documents: [
      'Nuclear medicine qualification and transcripts',
      'Evidence of clinical practice experience',
      'Registration/licence in home country',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Surveying ────────────────────────────────────────────────────────────
  'SSSI': {
    name: 'SSSI (Surveying & Spatial Sciences Institute)',
    assesses: 'Surveyors, spatial scientists, cartographers, hydrographic surveyors',
    website: 'https://www.sssi.org.au',
    typicalTime: '6–10 weeks',
    fee: 'AUD $550 – $750',
    documents: [
      'Surveying or geospatial science degree and transcripts',
      'Subject descriptions for core units',
      'Employment references',
      'CV with project portfolio',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Legal ────────────────────────────────────────────────────────────────
  'SLAA': {
    name: 'State / Territory Legal Admissions Authority',
    assesses: 'Lawyers (solicitors and barristers)',
    website: 'https://immi.homeaffairs.gov.au/visas/working-in-australia/skills-assessment/approved-assessing-authorities',
    typicalTime: '12–24 weeks',
    fee: 'AUD $1,500 – $3,500 (varies by state)',
    documents: [
      'Law degree certificate and official transcripts',
      'Admission history and conduct certificate from home jurisdiction',
      'Professional references',
      'Certified passport copy',
      'Criminal history check',
    ],
    notes: [
      'Each state/territory has its own admissions authority',
      'Overseas lawyers may need bridging courses or further study',
    ],
  },

  // ─── Management ───────────────────────────────────────────────────────────
  'IML': {
    name: 'IML (Institute of Managers and Leaders)',
    assesses: 'Managers and senior executives (general management occupations)',
    website: 'https://managersandleaders.com.au',
    typicalTime: '6–10 weeks',
    fee: 'AUD $700 – $1,100',
    documents: [
      'Degree certificate and transcripts (any discipline)',
      'Detailed employment references confirming management responsibilities',
      'CV outlining management and leadership roles',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Community Work ───────────────────────────────────────────────────────
  'Community Work Australia': {
    name: 'Community Work Australia',
    assesses: 'Community workers and welfare support workers',
    website: 'https://communitywork.org.au',
    typicalTime: '6–8 weeks',
    fee: 'AUD $500 – $800',
    documents: [
      'Community services / welfare qualification and transcripts',
      'Evidence of supervised field placements',
      'Employment references',
      'Certified passport copy',
    ],
    notes: [],
  },

  // ─── Medical Board (alias for AHPRA medical) ──────────────────────────────
  'Medical Board': {
    name: 'Medical Board of Australia (via AHPRA)',
    assesses: 'Medical doctors (general practitioners and specialists)',
    website: 'https://www.medicalboard.gov.au',
    typicalTime: '3–6 months',
    fee: 'AUD $2,500 – $4,000',
    documents: [
      'Primary medical degree (MBBS, MD, or equivalent)',
      'Official academic transcripts',
      'Certificate of good standing from home medical board',
      'Internship / residency completion evidence',
      'English proficiency results (OET or IELTS)',
      'Certified passport copy',
      'Criminal history check',
    ],
    notes: [
      'Assessment and registration handled through AHPRA',
      'Specialist pathway available for specialists (AMC or specialist college)',
    ],
  },
};

function normalizeAssessingAuthority(occupation: SkilledOccupation): SkilledOccupation {
  const pharmacistOverrides: Record<string, { authority: string; lists: SkillList[]; visas: string[] }> = {
    '251511': { authority: 'APharmC', lists: ['CSOL', 'STSOL'], visas: ['190', '491', '482', '494', '186'] },
    '251512': { authority: 'VETASSESS', lists: ['CSOL', 'STSOL'], visas: ['190', '491', '482', '494', '186'] },
    '251513': { authority: 'APharmC', lists: ['CSOL', 'STSOL'], visas: ['190', '491', '482', '494', '186'] },
  };
  const pharmacist = pharmacistOverrides[occupation.anzsco];
  if (pharmacist) {
    return { ...occupation, assessingAuthority: pharmacist.authority, lists: pharmacist.lists, visas: pharmacist.visas };
  }
  if (/^254[14]\d{2}$/.test(occupation.anzsco) || /registered nurse|nurse practitioner|midwi(?:fe|ves)/i.test(occupation.name)) {
    return { ...occupation, assessingAuthority: 'ANMAC' };
  }
  return occupation;
}

function normalizeOccupationAuthorities(items: SkilledOccupation[]): SkilledOccupation[] {
  return items.map(normalizeAssessingAuthority);
}

function conditionWithCurrentFee(condition: FederalVisaCondition, visa: string, fees: VisaFeeEntry[]): FederalVisaCondition {
  const current = fees.find((entry) => entry.subclass === visa);
  if (!current) return condition;

  const family = current.note?.match(/Family:\s*\+?([^·]+?)\s+per adult\s*·\s*\+?(.+?)\s+per child/i);
  return {
    ...condition,
    fee: `${current.fee} (primary applicant)`,
    familyFeeAdult: family ? `${family[1].trim()} per adult` : condition.familyFeeAdult,
    familyFeeChild: family ? `${family[2].trim()} per child` : condition.familyFeeChild,
  };
}

/**
 * Populate salary, visa fee, and SkillSelect state from merged DB occupation items.
 * This avoids separate fetches to salaries.json, visa-fees.json, invitation-rounds.json.
 */
function buildSalariesFromMerged(items: SkilledOccupation[]): SalariesSnapshot {
  const salaries: Record<string, any> = {};
  for (const o of items) {
    if (o.salary) {
      salaries[o.anzsco] = o.salary;
    }
  }
  return { snapshotDate: new Date().toISOString(), salaries };
}

function buildVisaFeesFromMerged(items: SkilledOccupation[]): VisaFeeEntry[] {
  const seen = new Set<string>();
  const fees: VisaFeeEntry[] = [];
  for (const o of items) {
    const vd = o.visaDetailsMerged as Record<string, any> | undefined;
    if (!vd) continue;
    for (const [code, detail] of Object.entries(vd)) {
      if (seen.has(code)) continue;
      if (detail?.fees?.mainApplicant) {
        seen.add(code);
        fees.push({
          subclass: code,
          fee: detail.fees.mainApplicant,
          note: detail.fees.note || undefined,
        });
      }
    }
  }
  // Legal F5: the bundled constants are the verified source of truth for
  // fees. The remote occupations DB is generated separately and has carried
  // stale fees (e.g. 485 at $1,730) that must never override a verified
  // bundled figure on a display path. Bundled wins for every subclass it
  // covers; merged-only subclasses remain as fallback.
  const bundled = new Map(VISA_FEES.map((e) => [e.subclass, e]));
  return fees.map((f) => bundled.get(f.subclass) ?? f);
}

function buildCutoffsFromMerged(items: SkilledOccupation[]): {
  cutoffs: Map<string, { sc189: number | null; sc491Family: number | null }>;
  history: Map<string, { date: string; sc189: number | null; sc491Family: number | null }[]>;
} {
  const cutoffs = new Map<string, { sc189: number | null; sc491Family: number | null }>();
  const history = new Map<string, { date: string; sc189: number | null; sc491Family: number | null }[]>();
  for (const o of items) {
    const key = o.name.toLowerCase().trim();
    if (o.skillSelectScores) {
      cutoffs.set(key, o.skillSelectScores);
    }
    // skillSelectHistory comes through from the merged validator as an unknown field on visaDetailsMerged or directly
    const hist = (o as any).skillSelectHistory;
    if (Array.isArray(hist) && hist.length > 0) {
      history.set(key, hist);
    }
  }
  return { cutoffs, history };
}

// ─── Pro gate overlay for state nomination deep-criteria ───────────────────

function StateCriteriaProLock({
  Colors,
  onPress,
}: {
  Colors: ReturnType<typeof useColors>;
  onPress: () => void;
}) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <BlurView intensity={45} tint="dark" style={StyleSheet.absoluteFill} />
      <View style={styles.proLockCenter} pointerEvents="box-none">
        <View style={[styles.proLockCard, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <Ionicons name="lock-closed" size={20} color={Colors.secondary} />
          <Text style={[styles.proLockTitle, { color: Colors.textPrimary }]}>
            Unlock Full State Nomination Criteria & Stream Rules
          </Text>
          <Text style={[styles.proLockDesc, { color: Colors.textSecondary }]}>
            See published salary thresholds, offshore criteria and how fast quotas have filled in past rounds.
          </Text>
          <TouchableOpacity
            style={[styles.proLockBtn, { backgroundColor: Colors.secondary }]}
            onPress={onPress}
            activeOpacity={0.85}
          >
            <Text style={[styles.proLockBtnText, { color: Colors.primaryDark }]}>
              Upgrade to Pro — AUD $6.67/mo
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

export default function OccupationsScreen() {
  const Colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ state?: string; q?: string; anzsco?: string }>();

  const [items, setItems] = useState<SkilledOccupation[]>([]);
  const [dataAsAt, setDataAsAt] = useState<string>('');
  const [refreshing, setRefreshing] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  // `q` arrives from the Explore hub search — pre-fill so the user does
  // not have to retype their term (tester finding, 2.7.0 sweep).
  const [query, setQuery] = useState(() => (typeof params.q === 'string' ? params.q : ''));
  const [debouncedQuery, setDebouncedQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 150);
    return () => clearTimeout(t);
  }, [query]);
  const [filter, setFilter] = useState<ListFilter>('All');
  const [jurisdiction, setJurisdiction] = useState<JurisdictionFilter>(() => {
    const p = (params.state ?? '').toString().toUpperCase();
    return (STATE_CODES as string[]).includes(p) ? (p as StateCode) : 'All';
  });
  const [selected, setSelected] = useState<SkilledOccupation | null>(null);

  // Deep link from an occupation-change notification: the notification's
  // data payload carries the ANZSCO code (see utils/notificationNavigation).
  // Once the list has loaded, open that occupation's detail directly —
  // previously the param was ignored and the tap landed on the list.
  const deepLinkedAnzscoRef = useRef<string | null>(null);
  // Set once the first (cached) list paint lands — the loaded signal the
  // guard branch expressed via `snapshotDate`, which the 2.7 occupations
  // clean-up removed; a ref is the equivalent without re-renders.
  const listLoadedRef = useRef(false);
  useEffect(() => {
    const code = (params.anzsco ?? '').toString().trim();
    if (code) deepLinkedAnzscoRef.current = code;
  }, [params.anzsco]);
  useEffect(() => {
    const code = deepLinkedAnzscoRef.current;
    if (!code || items.length === 0) return;
    const match = items.find((o) => o.anzsco === code);
    if (match) {
      deepLinkedAnzscoRef.current = null; // consume once
      setSelected(match);
      setExpandedState(getDefaultEligibleState(match));
      setSelectedFederalVisa(null);
      router.setParams({ anzsco: undefined });
    } else if (listLoadedRef.current) {
      // Data has loaded and the occupation is not in the current list —
      // the common case for a "removed from list" notification. Land the
      // user on a search for that code instead of the unfiltered list, so
      // the tap still answers "what happened to this occupation?".
      deepLinkedAnzscoRef.current = null; // consume once
      setQuery(code);
      router.setParams({ anzsco: undefined });
    }
  }, [items]);
  const shareCardRef = useRef<View>(null);

  // ── Swipe-down-to-dismiss for the detail modal's drag handle ────────────
  // The handle bar previously looked draggable (standard bottom-sheet
  // convention) but had no gesture attached at all — dragging it did
  // nothing. Wired up with PanResponder (built into React Native core, no
  // new dependency) so it actually follows the finger and dismisses past a
  // distance/velocity threshold, snapping back otherwise.
  const modalTranslateY = useRef(new Animated.Value(0)).current;
  const modalPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_evt, gestureState) => Math.abs(gestureState.dy) > 4,
      onPanResponderMove: (_evt, gestureState) => {
        if (gestureState.dy > 0) {
          modalTranslateY.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_evt, gestureState) => {
        const shouldDismiss = gestureState.dy > 120 || gestureState.vy > 1.2;
        if (shouldDismiss) {
          Animated.timing(modalTranslateY, {
            toValue: 800,
            duration: 180,
            useNativeDriver: true,
          }).start(() => {
            setSelected(null);
            modalTranslateY.setValue(0);
          });
        } else {
          Animated.spring(modalTranslateY, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 4,
          }).start();
        }
      },
    })
  ).current;

  useEffect(() => {
    // Reset any leftover drag offset whenever a different occupation opens.
    modalTranslateY.setValue(0);
  }, [selected?.anzsco, modalTranslateY]);

  const handleShareOccupationCard = async (occ: SkilledOccupation, nominationStatusLabel: string, openCount: number, totalCount: number) => {
    recordEngagement('occupation_share_card');
    const shared = await captureAndShareCard(shareCardRef, DEFAULT_SHARE_MESSAGE);
    if (!shared) {
      // Web / unsupported platform (or capture failed) — fall back to a
      // text-only share so the button never dead-ends.
      try {
        await Share.share({
          message: `${occ.name} (ANZSCO ${occ.anzsco}) — ${nominationStatusLabel}. Check your pathway on MigrateAU: https://migrateau.app/get`,
        });
      } catch {}
    }
  };
  const [savedAnzsco, setSavedAnzsco] = useState<string>('');
  const [expandedState, setExpandedState] = useState<StateCode | null>(null);
  const [selectedVisa, setSelectedVisa] = useState<'190' | '491'>('190');
  const [profile, setProfile] = useState<any>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const [userId, setUserId] = useState<string>('');
  const [stateAlerts, setStateAlerts] = useState<WatchlistItem[]>([]);
  const [selectedFederalVisa, setSelectedFederalVisa] = useState<string | null>(null);
  const [dailyUpdates, setDailyUpdates] = useState<DailyUpdates | null>(null);
  const visaMeta = useMemo(() => buildVisaMetaMap(dailyUpdates), [dailyUpdates]);
  const [occupationCutoffs, setOccupationCutoffs] = useState<Map<string, { sc189: number | null; sc491Family: number | null }>>(new Map());
  const [lastRoundDate, setLastRoundDate] = useState<string | null>(null);
  const [occupationHistory, setOccupationHistory] = useState<Map<string, { date: string; sc189: number | null; sc491Family: number | null }[]>>(new Map());
  const [salaries, setSalaries] = useState<SalariesSnapshot>({
    snapshotDate: '1970-01-01',
    salaries: {},
  });
  const [visaFees, setVisaFees] = useState<VisaFeeEntry[]>([]);

  const populateFromMergedDB = (occupations: SkilledOccupation[]) => {
    setSalaries(buildSalariesFromMerged(occupations));
    setVisaFees(buildVisaFeesFromMerged(occupations));
    const { cutoffs, history } = buildCutoffsFromMerged(occupations);
    setOccupationCutoffs(cutoffs);
    setOccupationHistory(history);
  };

  // Load the RevenueCat anonymous user id once so we can read/write the
  // per-occupation "alert me when state X opens" watchlist toggles.
  useEffect(() => {
    (async () => {
      try {
        const id = await getWatchlistUid();
        setUserId(id || '');
      } catch {
        setUserId('');
      }
    })();
  }, []);

  // Refresh this occupation's existing state-alert subscriptions whenever the
  // user opens a different occupation's detail modal.
  useEffect(() => {
    if (!userId || !selected) {
      setStateAlerts([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const all = await listWatchlist(userId);
        if (!cancelled) setStateAlerts(all.filter((w) => w.anzsco === selected.anzsco));
      } catch {
        if (!cancelled) setStateAlerts([]);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, selected?.anzsco]);

  useEffect(() => {
    (async () => {
      // First paint: render instantly from the bundled/cached snapshot (no
      // network wait) so the screen never blocks on a cold/slow connection.
      const [cachedSnap, p] = await Promise.all([
        getCachedSkilledOccupations(),
        getProfile(),
      ]);
      const quickFinal = normalizeOccupationAuthorities(deduplicateOccupations(cachedSnap.items));
      setItems(quickFinal);
      if (cachedSnap.snapshotDate) setDataAsAt(cachedSnap.snapshotDate);
      listLoadedRef.current = true;
      setProfile(p);
      setSavedAnzsco(p.anzscoCode ?? '');
      populateFromMergedDB(quickFinal);

      // Then revalidate against the live database + state requirements in the
      // background and only re-render if the merged dataset actually changed.
      const [reqSnap] = await Promise.all([refreshStateRequirements()]);
      refreshMergedOccupations()
        .then(async (res) => {
          const merged2 = mergeStateRequirements(res.snapshot.items, reqSnap.snapshot);
          const final2 = normalizeOccupationAuthorities(deduplicateOccupations(merged2));
          setItems(final2);
          if (res.snapshot.snapshotDate) setDataAsAt(res.snapshot.snapshotDate);
          populateFromMergedDB(final2);
        })
        .catch(() => {});
    })();
  }, []);

  const handleSetOccupation = async (o: SkilledOccupation) => {
    if (!profile) return;

    // D13 fix (full tester sweep): the old code consumed an "ANZSCO
    // search" credit on every Set/Unset tap — searching/filtering was
    // never counted, and UNSETTING your own occupation burned a credit
    // and could paywall you. Setting your occupation is free reference
    // interaction under the approved free/paid split, so there is no
    // usage gate here at all any more.
    const code = savedAnzsco === o.anzsco ? '' : o.anzsco;
    const nextProfile = { ...profile, anzscoCode: code };
    setProfile(nextProfile);
    setSavedAnzsco(code);
    await saveProfile({ anzscoCode: code });

    hapticSuccess();
    if (code) { recordEngagement('saved_anzsco'); }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    hapticTap();
    const [{ snapshot: mergedSnap }, reqResult] = await Promise.all([
      refreshMergedOccupations({ force: true }),
      refreshStateRequirements({ force: true }),
    ]);
    const final = normalizeOccupationAuthorities(deduplicateOccupations(mergeStateRequirements(mergedSnap.items, reqResult.snapshot)));
    setItems(final);
    populateFromMergedDB(final);
    setRefreshing(false);
  };

  const filtered = useMemo(() => {
    let base = items;
    // Jurisdiction filter
    if (jurisdiction !== 'All') {
      if (jurisdiction !== 'Federal') {
        base = base.filter((o) => o.states && (o.states as any)[jurisdiction]);
      }
    }
    // List filter (only meaningful for Federal scope)
    if (filter !== 'All') {
      base = base.filter((o) => o.lists.includes(filter));
    }
    return searchOccupations(base, debouncedQuery, base.length);
  }, [items, filter, jurisdiction, debouncedQuery]);

  const FILTERS: ListFilter[] = ['All', ...SKILL_LISTS];
  const JURISDICTIONS: JurisdictionFilter[] = ['All', 'Federal', ...STATE_CODES];
  const showListFilter = jurisdiction === 'All' || jurisdiction === 'Federal';

  // My-occupation pinning: savedAnzsco comes from getProfile().anzscoCode
  // (loaded above and kept in sync by handleSetOccupation). When the user's
  // occupation is among the current results, it is moved to the top of the
  // list and labelled "Your occupation". No profile occupation (or one that
  // does not match the current search/filters) means no pin and no placeholder.
  const pinnedOccupation = useMemo(
    () => (savedAnzsco ? filtered.find((o) => o.anzsco === savedAnzsco) ?? null : null),
    [filtered, savedAnzsco],
  );
  const listData = useMemo(
    () =>
      pinnedOccupation
        ? [pinnedOccupation, ...filtered.filter((o) => o.anzsco !== pinnedOccupation.anzsco)]
        : filtered,
    [filtered, pinnedOccupation],
  );

  // "Alert me when {state} opens rounds for this occupation" — free users are
  // routed to the paywall; Pro users toggle a scoped watchlist subscription.
  const isStateAlertActive = (state: StateCode, visa: '190' | '491' | '482') =>
    stateAlerts.some((w) => w.visaSubclass === visa && (w.states ?? []).includes(state));

  const toggleStateAlert = async (occ: SkilledOccupation, state: StateCode, visa: '190' | '491' | '482') => {
    if (profile?.isPremium !== true) {
      setShowPaywall(true);
      return;
    }
    if (!userId) return;
    hapticTap();
    const existing = stateAlerts.find((w) => w.visaSubclass === visa);
    try {
      if (existing && (existing.states ?? []).includes(state)) {
        const remainingStates = (existing.states ?? []).filter((s) => s !== state);
        if (remainingStates.length === 0) {
          await removeWatchlistItem(userId, existing.id);
          setStateAlerts((prev) => prev.filter((w) => w.id !== existing.id));
        } else {
          const updated = await saveWatchlistItem(userId, { ...existing, states: remainingStates });
          setStateAlerts((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));
        }
      } else {
        const base: WatchlistItem = existing ?? {
          id: `${occ.anzsco}_${visa}`,
          anzsco: occ.anzsco,
          anzscoTitle: occ.name,
          visaSubclass: visa,
          minPoints: 65,
          states: [],
          createdAt: new Date().toISOString(),
        };
        const updated = await saveWatchlistItem(userId, { ...base, states: [...(base.states ?? []), state] });
        setStateAlerts((prev) => {
          const without = prev.filter((w) => w.id !== updated.id);
          return [...without, updated];
        });
      }
      hapticSuccess();
    } catch {
      Alert.alert('Could not update alert', 'Please try again.');
    }
  };

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.container, { backgroundColor: Colors.background }]}>
        {/* Header */}
        <LinearGradient
          colors={['#001A3D', '#001224']}
          style={[styles.header, { paddingTop: insets.top + 12 }]}
        >
          <View style={styles.headerTopRow}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="chevron-back" size={22} color={Colors.white} />
            </TouchableOpacity>
            <View style={styles.headerBadge}>
              <Ionicons name="briefcase-outline" size={12} color={Colors.accent} />
              <Text style={[styles.headerBadgeText, { color: Colors.white }]}>Federal lists</Text>
            </View>
            <View style={{ width: 32 }} />
          </View>

          <Text style={[styles.title, { color: Colors.white }]}>Skilled Occupations</Text>
          <Text style={[styles.subtitle, { color: 'rgba(255,255,255,0.75)' }]}>
            Search every federal and state-nominated list in one place.
          </Text>

          <View style={[styles.searchWrap, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <Ionicons name="search" size={16} color={Colors.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="ANZSCO code, occupation, visa, authority…"
              placeholderTextColor={Colors.textMuted}
              style={[styles.searchInput, {color: Colors.textPrimary}]}
              autoCorrect={false}
              autoCapitalize="none"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Ionicons name="close-circle" size={16} color={Colors.textMuted} />
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.metaRow}>
            <View style={[styles.metaPill, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
              <Ionicons name="list-outline" size={11} color={Colors.textMuted} />
              <Text style={[styles.metaText, { color: Colors.textSecondary }]}>{filtered.length} results</Text>
            </View>
            <Text style={[styles.sourceText, { color: 'rgba(255,255,255,0.75)' }]}>
              Source: Department of Home Affairs / state migration sites
              {dataAsAt && !dataAsAt.startsWith('1970')
                ? ` · Data as at ${new Date(dataAsAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}`
                : ''}
            </Text>
          </View>
        </LinearGradient>

        {/* Jurisdiction pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
          style={styles.filterScroll}
        >
          {JURISDICTIONS.map((j) => {
            const active = jurisdiction === j;
            const tint =
              j === 'All' || j === 'Federal'
                ? Colors.accent
                : STATE_COLORS[j as StateCode];
            return (
              <TouchableOpacity
                key={j}
                style={[
                  styles.pill,
                  { backgroundColor: Colors.surface, borderColor: Colors.border },
                  active && { backgroundColor: `${tint}22`, borderColor: tint },
                ]}
                onPress={() => {
                  hapticTap();
                  setJurisdiction(j);
                  // Reset list filter when switching to a state (lists are federal-only)
                  if (j !== 'All' && j !== 'Federal') setFilter('All');
                }}
                activeOpacity={0.8}
              >
                <Text style={[styles.pillText, { color: active ? tint : Colors.textSecondary }, active && { fontWeight: FontWeight.bold }]}>
                  {j}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Plain-language gloss for the list codes — first appearance on this screen.
            Expansions verified against constants/skilledOccupations.ts (header). */}
        <Text style={[styles.glossText, { color: Colors.textSecondary }]}>
          Lists: CSOL = Core Skills Occupation List · MLTSSL = Medium-Long Term Strategic Skills List · STSOL = Short-Term Skilled Occupation List · ROL = Regional Occupation List
        </Text>

        {/* More filters disclosure — the only other filter control. The
            federal list-type chips live behind it so only one filter row
            (the state chips above) is visible by default. */}
        {showListFilter && (
          <TouchableOpacity
            testID="occupations-more-filters"
            style={styles.moreFiltersRow}
            onPress={() => { hapticTap(); setShowMoreFilters((v) => !v); }}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityState={{ expanded: showMoreFilters }}
          >
            <Ionicons name="options-outline" size={14} color={Colors.textSecondary} />
            <Text style={[styles.moreFiltersText, { color: Colors.textSecondary }]}>
              {showMoreFilters ? 'Hide filters' : 'More filters'}
              {filter !== 'All' ? ` · ${filter}` : ''}
            </Text>
            <Ionicons
              name={showMoreFilters ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={Colors.textSecondary}
            />
          </TouchableOpacity>
        )}

        {/* Federal list pills (hidden when a state is selected, and behind
            the "More filters" disclosure otherwise) */}
        {showListFilter && showMoreFilters && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.filterRow, styles.filterRowSecondary]}
            style={styles.filterScroll}
          >
            {FILTERS.map((f) => {
              const active = filter === f;
              const tint = f === 'All' ? Colors.textSecondary : LIST_COLORS[f as SkillList];
              return (
                <TouchableOpacity
                  key={f}
                  style={[
                    styles.pillSm,
                    { backgroundColor: Colors.surface, borderColor: Colors.border },
                    active && { backgroundColor: `${tint}22`, borderColor: tint },
                  ]}
                  onPress={() => { hapticTap(); setFilter(f); }}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.pillTextSm, { color: active ? tint : Colors.textSecondary }]}>{f}</Text>
                  <Text style={[styles.pillDescSm, { color: active ? tint : Colors.textMuted }]}>
                    {LIST_DESCRIPTIONS[f]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {/* List */}
        <FlatList
          testID="occupations-list"
          data={listData}
          keyExtractor={(o) => o.anzsco}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.accent}
            />
          }
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={8}
          removeClippedSubviews
          renderItem={({ item }) => {
            const salary = getSalaryFor(salaries, item.anzsco);
            return (
            <TouchableOpacity
              testID={`occupation-card-${item.anzsco}`}
              style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }, savedAnzsco === item.anzsco && { backgroundColor: `${Colors.success}0D`, borderColor: `${Colors.success}55` }]}
              activeOpacity={0.85}
              onPress={() => { hapticTap(); setSelected(item); setExpandedState(getDefaultEligibleState(item)); setSelectedFederalVisa(null); }}
            >
              {pinnedOccupation?.anzsco === item.anzsco && (
                <View style={styles.pinnedRow}>
                  <Ionicons name="bookmark" size={11} color={Colors.success} />
                  <Text style={[styles.pinnedText, { color: Colors.success }]}>Your occupation</Text>
                </View>
              )}
              <View style={styles.cardHead}>
                <View style={[styles.codePill, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                  <Text style={[styles.codePillText, { color: Colors.textSecondary }]}>{item.anzsco}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardName, {color: Colors.textPrimary}]} numberOfLines={2}>{item.name}</Text>
                  <Text style={[styles.cardGroup, { color: Colors.textSecondary }]}>{item.group}</Text>
                </View>
                {savedAnzsco === item.anzsco
                  ? <Ionicons name="checkmark-circle" size={18} color={Colors.success} />
                  : <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
                }
              </View>
              <View style={styles.cardFoot}>
                <View style={styles.chipRow}>
                  {item.lists.map((l) => (
                    <View
                      key={l}
                      style={[styles.listChip, { backgroundColor: `${LIST_COLORS[l]}22`, borderColor: LIST_COLORS[l] }]}
                    >
                      <Text style={[styles.listChipText, { color: LIST_COLORS[l] }]}>{l}</Text>
                    </View>
                  ))}
                  {jurisdiction !== 'All' && jurisdiction !== 'Federal' && item.states?.[jurisdiction as StateCode] && (
                    <View style={[styles.listChip, { backgroundColor: `${STATE_COLORS[jurisdiction as StateCode]}22`, borderColor: STATE_COLORS[jurisdiction as StateCode] }]}>
                      <Text style={[styles.listChipText, { color: STATE_COLORS[jurisdiction as StateCode] }]}>
                        {jurisdiction} {(item.states[jurisdiction as StateCode] ?? []).join('/')}
                      </Text>
                    </View>
                  )}
                  {salary && (
                    <View style={styles.salaryChip}>
                      <Ionicons name="cash-outline" size={11} color={Colors.success} />
                      <Text style={[styles.salaryChipText, { color: Colors.success }]}>{formatAnnualShort(salary.annualSalary)}/yr</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.visasText, { color: Colors.textSecondary }]} numberOfLines={1}>
                  {item.visas.map((v) => `SC ${v}`).join(' · ')}
                </Text>
              </View>
            </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="search-outline" size={32} color={Colors.textMuted} />
              <Text style={[styles.emptyText, {color: Colors.textPrimary}]}>No occupations match your search.</Text>
            </View>
          }
        />
      </View>

      {/* Detail modal */}
      <Modal
        visible={!!selected}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected(null)}
      >
        <TouchableOpacity
          style={[styles.modalBackdrop, { backgroundColor: 'rgba(0,0,0,0.6)' }]}
          activeOpacity={1}
          onPress={() => setSelected(null)}
        >
          <Animated.View
            testID="occupation-modal-sheet"
            style={[
              styles.modalSheet,
              { backgroundColor: Colors.surface, paddingBottom: insets.bottom + 16 },
              { transform: [{ translateY: modalTranslateY }] },
            ]}
            onStartShouldSetResponder={() => true}
          >
            {selected && (
              <>
                <View
                  {...modalPanResponder.panHandlers}
                  style={styles.modalHandleArea}
                  testID="occupation-modal-drag-handle"
                >
                  <View style={[styles.modalHandle, { backgroundColor: Colors.border }]} />
                </View>
                <ScrollView
                  style={styles.modalScroll}
                  contentContainerStyle={styles.modalScrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  <View style={styles.modalHead}>
                    <View style={styles.modalHeadBadges}>
                      <View style={[styles.codePillLg, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                        <Text style={[styles.codePillLgText, { color: Colors.textSecondary }]}>ANZSCO {selected.anzsco}</Text>
                      </View>
                      {selected.assessingAuthority && (
                        /* Passive badge (S4 dedupe): the modal's Skills
                           assessment section below is the ONE link to the
                           assessment screen — this header pill used to be
                           a second, identical link. */
                        <View style={[styles.authorityBadge, { backgroundColor: `${Colors.accent}15`, borderColor: `${Colors.accent}40` }]}>
                          <Ionicons name="shield-checkmark" size={11} color={Colors.accent} />
                          <Text style={[styles.authorityBadgeText, { color: Colors.accent }]}>{selected.assessingAuthority}</Text>
                        </View>
                      )}
                    </View>
                    <TouchableOpacity
                      onPress={() => setSelected(null)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      testID="occupation-modal-close-button"
                    >
                      <Ionicons name="close" size={22} color={Colors.textPrimary} />
                    </TouchableOpacity>
                  </View>

                  <Text style={[styles.modalTitle, {color: Colors.textPrimary}]}>{selected.name}</Text>
                  <Text style={[styles.modalGroup, { color: Colors.textSecondary }]}>{selected.group}</Text>

                  {(() => {
                    const salary = getSalaryFor(salaries, selected.anzsco);
                    if (!salary) return null;
                    return (
                      <View style={styles.salaryCard}>
                        <View style={styles.salaryCardHead}>
                          <Ionicons name="cash-outline" size={16} color={Colors.success} />
                          <Text style={[styles.salaryCardTitle, {color: Colors.textPrimary}]}>Median earnings (national)</Text>
                        </View>
                        <View style={styles.salaryCardRow}>
                          <Text style={[styles.salaryCardValue, {color: Colors.textPrimary}]}>
                            {formatAnnualFull(salary.annualSalary)}
                          </Text>
                          <Text style={[styles.salaryCardUnit, { color: Colors.textSecondary }]}>AUD / year</Text>
                        </View>
                        <Text style={[styles.salaryCardSub, { color: Colors.textSecondary }]}>
                          ${salary.weeklyEarnings.toLocaleString('en-AU')} / week
                          {salary.sourceLevel === '4-digit' ? ' · unit-group figure' : ''}
                        </Text>
                        <TouchableOpacity
                          onPress={() => { hapticTap(); void openExternalUrl(salary.sourceUrl); }}
                          style={styles.salaryCardLink}
                        >
                          <Text style={[styles.salaryCardLinkText, { color: Colors.accent }]}>
                            Source: Jobs and Skills Australia
                          </Text>
                          <Ionicons name="open-outline" size={12} color={Colors.accent} />
                        </TouchableOpacity>
                      </View>
                    );
                  })()}

                  {/* ─── Skills Assessment ────────────────────────────── */}
                  {selected.assessingAuthority && (() => {
                    // Prefer enriched authorityInfo from merged database, fall back to bundled constant
                    const enriched = selected.authorityInfo;
                    const info = enriched
                      ? {
                          name: enriched.name || selected.assessingAuthority!,
                          assesses: enriched.assesses || '',
                          website: enriched.website || '',
                          typicalTime: enriched.processingTime || '',
                          fee: enriched.fee || '',
                          documents: [] as string[],
                          notes: [] as string[],
                        }
                      : (() => {
                          // Fallback: resolve from bundled AUTHORITY_INFO constant
                          const ALIASES: Record<string, string> = {
                            'CPA Australia': 'CPAA',
                            'CA ANZ': 'CAANZ',
                            'Medical Board': 'Medical Board',
                            'Dietitians Australia': 'Dietitians Australia',
                            'Community Work': 'Community Work Australia',
                          };
                          const raw = selected.assessingAuthority!;
                          const rawLower = raw.toLowerCase();
                          const authorityKey =
                            selected.assessingAuthority === 'APharmC'
                              ? 'APharmC'
                              : AUTHORITY_INFO[raw]
                              ? raw
                              : Object.entries(ALIASES).find(([frag]) => rawLower.includes(frag.toLowerCase()))?.[1] ??
                                Object.keys(AUTHORITY_INFO).find(k => rawLower.includes(k.toLowerCase()));
                          return authorityKey ? AUTHORITY_INFO[authorityKey] : null;
                        })();
                    return (
                      <>
                        <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>Skills assessment</Text>
                        <View style={[styles.authCard, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                          <View style={styles.authHeader}>
                            <View style={styles.authIcon}>
                              <Ionicons name="shield-checkmark-outline" size={16} color={Colors.accent} />
                            </View>
                            <TouchableOpacity style={{ flex: 1 }} activeOpacity={0.7}
                              onPress={() => {
                                setSelected(null);
                                router.push({ pathname: '/(tabs)/skill-assessment', params: { authority: selected.assessingAuthority! } });
                              }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                                <Text style={[styles.authName, {color: Colors.textPrimary}]}>{info ? info.name : selected.assessingAuthority}</Text>
                                <Ionicons name="chevron-forward" size={11} color={Colors.accent} />
                              </View>
                              {info && <Text style={[styles.authAssesses, {color: Colors.textPrimary}]}>{info.assesses}</Text>}
                            </TouchableOpacity>
                          </View>

                          {info && (
                            <>
                              <View style={styles.authRow}>
                                <Ionicons name="time-outline" size={13} color={Colors.textMuted} />
                                <Text style={[styles.authRowKey, {color: Colors.textPrimary}]}>Typical time</Text>
                                <Text style={[styles.authRowVal, {color: Colors.textPrimary}]}>{info.typicalTime}</Text>
                              </View>

                              {profile?.isPremium ? (
                                <>
                                  <View style={styles.authRow}>
                                    <Ionicons name="card-outline" size={13} color={Colors.textMuted} />
                                    <Text style={[styles.authRowKey, {color: Colors.textPrimary}]}>Assessment fee</Text>
                                    <Text style={[styles.authRowVal, {color: Colors.textPrimary}]}>{info.fee}</Text>
                                  </View>

                                  {info.documents.length > 0 && (
                                    <View style={styles.authNotes}>
                                      <Text style={[styles.authSectionHeading, {color: Colors.textMuted}]}>Required documents</Text>
                                      {info.documents.map((d, i) => (
                                        <View key={i} style={styles.authNoteRow}>
                                          <Ionicons name="document-text-outline" size={12} color={Colors.accent} style={{ marginTop: 2 }} />
                                          <Text style={[styles.authNoteText, {color: Colors.textPrimary}]}>{d}</Text>
                                        </View>
                                      ))}
                                    </View>
                                  )}
                                </>
                              ) : (
                                <TouchableOpacity
                                  style={[styles.premiumGate, { backgroundColor: `${Colors.secondary}0D`, borderColor: `${Colors.secondary}40`, marginTop: Spacing.sm }]}
                                  onPress={() => setShowPaywall(true)}
                                  activeOpacity={0.8}
                                >
                                  <Ionicons name="lock-closed" size={14} color={Colors.secondary} />
                                  <Text style={[styles.premiumGateText, { color: Colors.secondary }]}>Unlock fee & required documents — Premium</Text>
                                  <Ionicons name="chevron-forward" size={13} color={Colors.secondary} />
                                </TouchableOpacity>
                              )}

                              {info.notes.length > 0 && (
                                <View style={styles.authNotes}>
                                  <Text style={[styles.authSectionHeading, {color: Colors.textMuted}]}>Notes</Text>
                                  {info.notes.map((n, i) => (
                                    <View key={i} style={styles.authNoteRow}>
                                      <View style={styles.authNoteDot} />
                                      <Text style={[styles.authNoteText, {color: Colors.textPrimary}]}>{n}</Text>
                                    </View>
                                  ))}
                                </View>
                              )}

                              <TouchableOpacity
                                style={styles.authLink}
                                activeOpacity={0.8}
                                onPress={() => void openExternalUrl(info.website)}
                              >
                                <Ionicons name="open-outline" size={12} color={Colors.accent} />
                                <Text style={[styles.authLinkText, {color: Colors.textPrimary}]}>Visit {info.name} website</Text>
                              </TouchableOpacity>
                            </>
                          )}
                        </View>
                      </>
                    );
                  })()}

                  {Array.isArray((selected as any).tasks) && (selected as any).tasks.length > 0 && (
                    <>
                      <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>Responsibilities (ANZSCO tasks)</Text>
                      <View style={{ marginBottom: Spacing.sm }}>
                        {((selected as any).tasks as string[]).map((t, i) => (
                          <View key={i} style={{ flexDirection: 'row', paddingVertical: 4 }}>
                            <Text style={{ color: Colors.textMuted, marginRight: 6 }}>•</Text>
                            <Text style={{ flex: 1, color: Colors.textPrimary, fontSize: FontSize.sm, lineHeight: 20 }}>{t}</Text>
                          </View>
                        ))}
                      </View>
                    </>
                  )}

                  <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>Appears on</Text>
                  <View style={styles.chipRow}>
                    {selected.lists.map((l) => (
                      <View
                        key={l}
                        style={[styles.listChip, { backgroundColor: `${LIST_COLORS[l]}22`, borderColor: LIST_COLORS[l] }]}
                      >
                        <Text style={[styles.listChipText, { color: LIST_COLORS[l] }]}>{l}</Text>
                      </View>
                    ))}
                  </View>

                  <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>Eligible visas (federal)</Text>
                  <View style={styles.chipRow}>
                    {selected.visas.map((v) => (
                      <View key={v} style={[styles.visaChip, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                        <Text style={[styles.visaChipText, { color: Colors.textSecondary }]}>SC {v}</Text>
                      </View>
                    ))}
                  </View>

                  {(() => {
                    const federalConditions = [...new Set(selected.visas)]
                      .map((visa) => {
                        const baseCondition = FEDERAL_VISA_CONDITIONS[visa];
                        const base = baseCondition ? conditionWithCurrentFee(baseCondition, visa, visaFees) : null;
                        if (!base) return { visa, condition: null };
                        // SC 186: streams vary by which list the occupation appears on
                        if (visa === '186') {
                          const hasMltssl = selected.lists.includes('MLTSSL');
                          const hasStsol  = selected.lists.includes('STSOL');
                          const csol      = selected.lists.includes('CSOL') && !hasMltssl && !hasStsol;
                          let points: string[];
                          if (hasMltssl || hasStsol) {
                            points = [
                              'Approved Australian employer nomination required',
                              'TRT stream: hold SC 482 for 2+ years with the same employer',
                              hasStsol
                                ? 'Direct Entry stream: skills assessment + age ≤ 45 required'
                                : 'Direct Entry stream: skills assessment required',
                              'Labour Agreement stream: employer must hold a certified agreement',
                              'Competent English required',
                            ];
                          } else if (csol) {
                            points = [
                              'Approved Australian employer nomination required',
                              'TRT stream only — Direct Entry not available for this occupation',
                              'TRT: must hold SC 482 for 2+ years with the same employer',
                              'Skills assessment NOT required for TRT stream',
                              'Competent English required',
                            ];
                          } else {
                            points = [
                              'Approved Australian employer nomination required',
                              'Labour Agreement or TRT stream (check eligibility)',
                              'Skills assessment requirements depend on stream',
                              'Competent English required',
                            ];
                          }
                          return { visa, condition: { ...base, points } };
                        }
                        return { visa, condition: base };
                      })
                      .filter((x): x is { visa: string; condition: FederalVisaCondition } => x.condition != null);
                    if (federalConditions.length === 0) return null;

                    const defaultVisa = federalConditions.find((f) => f.visa === '189')?.visa
                      ?? federalConditions.find((f) => f.visa === '190')?.visa
                      ?? federalConditions[0].visa;
                    const activeFederalVisa = federalConditions.some((f) => f.visa === selectedFederalVisa)
                      ? selectedFederalVisa!
                      : defaultVisa;

                    return (
                      <>
                        <Text style={[styles.sectionLabel, { color: Colors.textPrimary }]}>Federal visa conditions</Text>

                        {/* Visa subclass accordion tabs — show only the active visa's
                            card beneath, instead of stacking every eligible subclass. */}
                        <View style={styles.federalVisaTabs}>
                          {federalConditions.map(({ visa, condition }) => (
                            <TouchableOpacity
                              key={visa}
                              onPress={() => { setSelectedFederalVisa(visa); hapticTap(); }}
                              style={[
                                styles.federalVisaTab,
                                { borderColor: Colors.border },
                                activeFederalVisa === visa && {
                                  backgroundColor: condition.category === 'permanent' ? `${Colors.success}18` : `${Colors.warning}18`,
                                  borderColor: condition.category === 'permanent' ? Colors.success : Colors.warning,
                                },
                              ]}
                              activeOpacity={0.8}
                            >
                              <Text
                                style={[
                                  styles.federalVisaTabText,
                                  { color: activeFederalVisa === visa ? (condition.category === 'permanent' ? Colors.success : Colors.warning) : Colors.textSecondary },
                                ]}
                              >
                                SC {visa}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>

                        <View style={styles.federalVisaList}>
                          {federalConditions.filter(({ visa }) => visa === activeFederalVisa).map(({ visa, condition }) => (
                            <View
                              key={visa}
                              style={[
                                styles.federalVisaCard,
                                { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border },
                              ]}
                            >
                              <View style={styles.federalVisaHeader}>
                                <View
                                  style={[
                                    styles.federalVisaBadge,
                                    {
                                      backgroundColor: condition.category === 'permanent' ? `${Colors.success}18` : `${Colors.warning}18`,
                                      borderColor: condition.category === 'permanent' ? `${Colors.success}66` : `${Colors.warning}66`,
                                    },
                                  ]}
                                >
                                  <Text style={[styles.federalVisaBadgeText, { color: condition.category === 'permanent' ? Colors.success : Colors.warning }]}>SC {visa}</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                  <Text style={[styles.federalVisaTitle, { color: Colors.textPrimary }]}>{condition.title}</Text>
                                  <Text style={[styles.federalVisaPathway, { color: condition.category === 'permanent' ? Colors.success : Colors.warning }]}>{condition.pathway}</Text>
                                  <Text style={[styles.federalVisaSummary, { color: Colors.textSecondary }]}>{condition.summary}</Text>
                                </View>
                              </View>
                              {/* Fee + processing strip */}
                              <View style={[styles.federalVisaMetaStrip, { borderTopColor: Colors.border }]}>
                                <View style={styles.federalVisaMetaItem}>
                                  <View style={styles.federalVisaMetaHeading}>
                                    <Ionicons name="card-outline" size={12} color={Colors.accent} />
                                    <Text style={[styles.federalVisaMetaLabel, { color: Colors.textMuted }]}>Fee</Text>
                                  </View>
                                  <Text style={[styles.federalVisaMetaVal, { color: Colors.textPrimary }]}>{condition.fee}</Text>
                                </View>
                                <View style={[styles.federalVisaMetaDivider, { backgroundColor: Colors.border }]} />
                                <View style={styles.federalVisaMetaItem}>
                                  <View style={styles.federalVisaMetaHeading}>
                                    <Ionicons name="time-outline" size={12} color={Colors.accent} />
                                    <Text style={[styles.federalVisaMetaLabel, { color: Colors.textMuted }]}>Processing</Text>
                                  </View>
                                  <Text style={[styles.federalVisaMetaVal, { color: Colors.textPrimary }]}>{condition.processingTime}</Text>
                                </View>
                                {condition.minPoints && (
                                  <>
                                    <View style={[styles.federalVisaMetaDivider, { backgroundColor: Colors.border }]} />
                                    <View style={styles.federalVisaMetaItem}>
                                      <View style={styles.federalVisaMetaHeading}>
                                        <Ionicons name="stats-chart-outline" size={12} color={Colors.success} />
                                        <Text style={[styles.federalVisaMetaLabel, { color: Colors.textMuted }]}>Min. pts</Text>
                                      </View>
                                      <Text style={[styles.federalVisaMetaVal, { color: Colors.success }]}>{condition.minPoints}</Text>
                                    </View>
                                  </>
                                )}
                              </View>
                              {/* Family member fees row */}
                              <View style={[styles.federalFamilyFeeRow, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                                <Ionicons name="people-outline" size={12} color={Colors.textMuted} />
                                <Text style={[styles.federalFamilyFeeLabel, { color: Colors.textMuted }]}>Family</Text>
                                <View style={styles.federalFamilyFeeItems}>
                                  <Text style={[styles.federalFamilyFeeChip, { color: Colors.textSecondary }]}>
                                    <Text style={{ color: Colors.textPrimary, fontWeight: '600' }}>{condition.familyFeeAdult}</Text>
                                    {'  ·  '}
                                    <Text style={{ color: Colors.textPrimary, fontWeight: '600' }}>{condition.familyFeeChild}</Text>
                                  </Text>
                                </View>
                              </View>
                              <View style={styles.federalVisaPoints}>
                                {condition.points.map((point, index) => (
                                  <View key={index} style={styles.federalVisaPointRow}>
                                    <View style={[styles.federalVisaPointDot, { backgroundColor: Colors.accent }]} />
                                    <Text style={[styles.federalVisaPointText, { color: Colors.textSecondary }]}>{point}</Text>
                                  </View>
                                ))}
                              </View>
                              {/* View Pathway Button - only for visas with journey data.
                                  FREE for everyone (Mo's approved split, 6 Dec 2026:
                                  one full occupation pathway preview is free). In
                                  2.7.0 the steps live in the My Plan tab. */}
                              {getVisaJourney(visa) && (
                                <TouchableOpacity
                                  style={[styles.viewJourneyBtn, { backgroundColor: Colors.accent }]}
                                  onPress={() => {
                                    hapticTap();
                                    router.push('/watchlist' as any);
                                  }}
                                  activeOpacity={0.8}
                                >
                                  <Ionicons name="map-outline" size={14} color="#fff" />
                                  <Text style={[styles.viewJourneyText, { color: '#fff' }]}>
                                    View SC {visa} Pathway in My Plan
                                  </Text>
                                  <Ionicons name="chevron-forward" size={15} color="#fff" />
                                </TouchableOpacity>
                              )}
                            </View>

                          ))}
                        </View>
                        {/* Universal health & character note */}
                        <View style={[styles.healthNote, { backgroundColor: `${Colors.warning}0D`, borderColor: `${Colors.warning}40` }]}>
                          <Ionicons name="alert-circle-outline" size={13} color={Colors.warning} />
                          <Text style={[styles.healthNoteText, { color: Colors.textSecondary }]}>
                            All Australian visas require health examinations and character checks (police clearance). Fees shown are for primary applicant — secondary applicants incur additional charges.
                          </Text>
                        </View>
                      </>
                    );
                  })()}

                  {(() => {
                    // Normalize plural ANZSCO names → singular SkillSelect names
                    const normName = (n: string) => {
                      let s = n.toLowerCase().trim().replace(/s \(/g, ' (');
                      if (s.length > 5 && s.endsWith('ies')) return s.slice(0, -3) + 'y';
                      if (s.length > 4 && s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
                      return s;
                    };
                    const key = selected.name.toLowerCase().trim();
                    const normKey = normName(selected.name);
                    // Track which key actually matched so we can display it to the user
                    const matchedKey = occupationCutoffs.has(key) ? key
                      : occupationCutoffs.has(normKey) ? normKey : null;
                    const cutoff = matchedKey ? occupationCutoffs.get(matchedKey) : undefined;
                    // Find the canonical SkillSelect name from the rounds data
                    // (the map keys are already lowercased round names, capitalise for display)
                    const histKey = occupationHistory.has(key) ? key
                      : occupationHistory.has(normKey) ? normKey : null;
                    const history = (histKey ? occupationHistory.get(histKey) : undefined) ?? [];
                    if ((!cutoff || (cutoff.sc189 == null && cutoff.sc491Family == null)) && history.length === 0) return null;
                    // Determine whether the matched name differs from the ANZSCO name
                    const anzscoNameLower = selected.name.toLowerCase().trim();
                    const nameMatchedExactly = matchedKey === anzscoNameLower || histKey === anzscoNameLower;
                    const fmtDate = lastRoundDate
                      ? new Date(lastRoundDate).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
                      : null;
                    const hasBoth189 = history.some(h => h.sc189 != null);
                    const hasBoth491 = history.some(h => h.sc491Family != null);
                    const isPremium = profile?.isPremium === true;
                    // Display name: use the matched key (title-cased) for the tooltip
                    const skillSelectDisplayName = (matchedKey ?? histKey ?? '')
                      .replace(/\b\w/g, (c) => c.toUpperCase());
                    return (
                      <>
                        <Text style={[styles.sectionLabel, { color: Colors.textPrimary }]}>SkillSelect cutoffs</Text>
                        <View style={[styles.cutoffCard, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                          {fmtDate && (
                            <Text style={[styles.cutoffNote, { color: Colors.textSecondary }]}>Latest round · {fmtDate}</Text>
                          )}
                          {cutoff && (cutoff.sc189 != null || cutoff.sc491Family != null) && (
                            <View style={styles.cutoffPills}>
                              {cutoff.sc189 != null && (
                                <View style={[styles.cutoffPill, { backgroundColor: `${Colors.accent}15`, borderColor: `${Colors.accent}50` }]}>
                                  <Text style={[styles.cutoffPillLabel, { color: Colors.accent }]}>SC 189</Text>
                                  <Text style={[styles.cutoffPillValue, { color: Colors.textPrimary }]}>{cutoff.sc189} pts</Text>
                                </View>
                              )}
                              {cutoff.sc491Family != null && (
                                <View style={[styles.cutoffPill, { backgroundColor: `${Colors.success}15`, borderColor: `${Colors.success}50` }]}>
                                  <Text style={[styles.cutoffPillLabel, { color: Colors.success }]}>SC 491 Family</Text>
                                  <Text style={[styles.cutoffPillValue, { color: Colors.textPrimary }]}>{cutoff.sc491Family} pts</Text>
                                </View>
                              )}
                            </View>
                          )}
                          {/* Show matched SkillSelect name when it differs from the ANZSCO name */}
                          {!nameMatchedExactly && skillSelectDisplayName ? (
                            <View style={[styles.cutoffNameNote, { backgroundColor: `${Colors.accent}0A`, borderColor: `${Colors.accent}25` }]}>
                              <Ionicons name="information-circle-outline" size={12} color={Colors.accent} />
                              <Text style={[styles.cutoffNameNoteText, { color: Colors.textSecondary }]}>
                                Listed as{' '}
                                <Text style={{ color: Colors.textPrimary, fontWeight: '600' }}>{skillSelectDisplayName}</Text>
                                {' '}in SkillSelect rounds
                              </Text>
                            </View>
                          ) : null}
                          {history.length > 1 && (
                            isPremium ? (
                            <View style={styles.cutoffHistory}>
                              <Text style={[styles.cutoffHistoryTitle, { color: Colors.textSecondary }]}>Points history</Text>
                              <View style={[styles.cutoffHistoryHeader, { borderBottomColor: Colors.border }]}>
                                <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryDate, { color: Colors.textSecondary }]}>Round</Text>
                                {hasBoth189 && <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryScore, { color: Colors.accent }]}>SC 189</Text>}
                                {hasBoth491 && <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryScore, { color: Colors.success }]}>SC 491</Text>}
                              </View>
                              {history.map((h, i) => {
                                const d = new Date(h.date).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' });
                                return (
                                  <View key={h.date} style={[styles.cutoffHistoryRow, i % 2 === 0 && { backgroundColor: `${Colors.border}30` }]}>
                                    <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryDate, { color: Colors.textPrimary }]}>{d}</Text>
                                    {hasBoth189 && <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryScore, { color: h.sc189 != null ? Colors.textPrimary : Colors.textSecondary }]}>{h.sc189 != null ? `${h.sc189}` : '—'}</Text>}
                                    {hasBoth491 && <Text style={[styles.cutoffHistoryCell, styles.cutoffHistoryScore, { color: h.sc491Family != null ? Colors.textPrimary : Colors.textSecondary }]}>{h.sc491Family != null ? `${h.sc491Family}` : '—'}</Text>}
                                  </View>
                                );
                              })}
                            </View>
                            ) : (
                              <TouchableOpacity
                                style={[styles.premiumGate, { backgroundColor: `${Colors.secondary}0D`, borderColor: `${Colors.secondary}40` }]}
                                onPress={() => setShowPaywall(true)}
                                activeOpacity={0.8}
                              >
                                <Ionicons name="lock-closed" size={14} color={Colors.secondary} />
                                <Text style={[styles.premiumGateText, { color: Colors.secondary }]}>Unlock full points history — Premium</Text>
                                <Ionicons name="chevron-forward" size={13} color={Colors.secondary} />
                              </TouchableOpacity>
                            )
                          )}
                          <TouchableOpacity
                            onPress={() => void openExternalUrl('https://immi.homeaffairs.gov.au/visas/working-in-australia/skillselect/invitation-rounds')}
                            style={styles.cutoffLink}
                          >
                            <Text style={[styles.cutoffLinkText, { color: Colors.accent }]}>View all invitation rounds</Text>
                            <Ionicons name="open-outline" size={12} color={Colors.accent} />
                          </TouchableOpacity>
                        </View>
                      </>
                    );
                  })()}

                  <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>State / territory eligibility</Text>
                  {(() => {
                    const hasAnyData = !!selected.stateRequirements && Object.keys(selected.stateRequirements).length > 0;
                    const hasSeed = !!selected.states && Object.keys(selected.states).length > 0;
                    if (!hasAnyData && !hasSeed) return null;

                    const statuses = STATE_CODES.map((s) => ({ s, info: getStateStatusInfo(selected, s) }));
                    const openCount = statuses.filter((x) => x.info.kind === 'open' || x.info.kind === 'conditional').length;

                    return (
                    <>
                      <Text style={[styles.stateSummaryCounter, { color: openCount > 0 ? Colors.success : Colors.textMuted }]}>
                        Listed for EOI in {openCount} of {STATE_CODES.length} states
                      </Text>
                      <Text style={[styles.stateSummaryHelper, { color: Colors.textMuted }]}>
                        "On Skills List" means an occupation can be included in a SkillSelect Expression of Interest (EOI) — it isn't an immediate visa grant or direct lodgement.
                      </Text>

                      {/* Prominent "Share Result" action — generates a branded
                          snapshot card (off-screen) and launches the native share sheet. */}
                      <TouchableOpacity
                        onPress={() => {
                          const nominationLabel = `Listed for EOI in ${openCount} of ${STATE_CODES.length} states`;
                          handleShareOccupationCard(selected, nominationLabel, openCount, STATE_CODES.length);
                        }}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel="Share this occupation's eligibility as an image"
                        style={[styles.shareOccBtn, { backgroundColor: Colors.secondary, shadowColor: Colors.secondary }]}
                      >
                        <Ionicons name="share-social" size={16} color={Colors.primaryDark} />
                        <Text style={[styles.shareOccBtnText, { color: Colors.primaryDark }]}>Share Result</Text>
                      </TouchableOpacity>

                      {/* Off-screen snapshot card used for the share flow above (invisible). */}
                      <ShareCardHost
                        ref={shareCardRef}
                        appVersion={Constants.expoConfig?.version}
                        data={{
                          kind: 'occupation',
                          anzsco: selected.anzsco,
                          name: selected.name,
                          nominationStatus: `Listed for EOI in ${openCount} of ${STATE_CODES.length} states`,
                          openStatesCount: openCount,
                          totalStatesCount: STATE_CODES.length,
                        }}
                      />

                      <View style={styles.stateGrid}>
                        {statuses.map(({ s, info }) => {
                          const tappable = info.kind !== 'closed' && info.kind !== 'unverified' || !!selected.stateRequirements?.[s];
                          const isOpen = expandedState === s;
                          const dotColor =
                            info.kind === 'open' ? Colors.success
                            : info.kind === 'conditional' ? Colors.warning
                            : info.kind === 'unverified' ? Colors.textMuted
                            : Colors.error;
                          const dot =
                            info.kind === 'open' ? '🟢'
                            : info.kind === 'conditional' ? '🟡'
                            : info.kind === 'unverified' ? '⚪'
                            : '🔴';
                          const muted = info.kind === 'closed' || info.kind === 'unverified';
                          return (
                            <TouchableOpacity
                              key={s}
                              activeOpacity={tappable ? 0.75 : 1}
                              disabled={!tappable}
                              onPress={() => {
                                setExpandedState(isOpen ? null : s);
                                hapticTap();
                              }}
                              style={[
                                styles.stateCell,
                                !muted
                                  ? { backgroundColor: `${STATE_COLORS[s]}18`, borderColor: STATE_COLORS[s], borderWidth: isOpen ? 2 : 1.5 }
                                  : { opacity: 0.4, backgroundColor: Colors.surfaceRaised, borderColor: Colors.border },
                              ]}
                            >
                              <Text style={[styles.stateCellCode, { color: !muted ? STATE_COLORS[s] : Colors.textMuted }]}>
                                {s}
                              </Text>
                              <Text style={[styles.stateCellStatus, { color: dotColor }]} numberOfLines={1}>
                                {dot} {info.label}
                              </Text>
                              {tappable && (
                                <Ionicons
                                  name={isOpen ? 'chevron-up' : 'chevron-down'}
                                  size={10}
                                  color={!muted ? STATE_COLORS[s] : Colors.textMuted}
                                  style={{ marginTop: 2 }}
                                />
                              )}
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {/* Expanded state requirements panel with visa tabs */}
                      {expandedState && selected.stateRequirements?.[expandedState] && (() => {
                        const stateReqs = selected.stateRequirements[expandedState]!;
                        const req = (stateReqs as any)?.[selectedVisa];
                        const col = STATE_COLORS[expandedState];

                        // State nomination only applies to SC 190/491 — SC 482 is
                        // employer-sponsored and belongs strictly in the Federal visa
                        // section above, not here (it previously caused a visual
                        // contradiction where a state marked Closed still showed an
                        // active, selectable 482 tab).
                        const VISA_LABELS: Record<'190' | '491', string> = {
                          '190': 'SC 190\nPermanent',
                          '491': 'SC 491\nRegional',
                        };

                        const VISA_DESCRIPTIONS: Record<'190' | '491', string> = {
                          '190': 'Skilled Nominated — Permanent visa',
                          '491': 'Skilled Regional — 5-year provisional',
                        };

                        // Static processing-duration estimates. These replace the
                        // raw scraped "applications lodged from <Month Year>" cutoff
                        // date (meta.processingCutoffLabel) which was being displayed
                        // unlabelled as if it were a turnaround time ("Processing: Feb
                        // 2025"), which is misleading.
                        const PROCESSING_DURATION: Record<'189' | '190' | '491' | '482', string> = {
                          '189': '6 – 12 months',
                          '190': '9 – 16 months',
                          '491': '12 – 14 months',
                          '482': '1 – 3 months',
                        };

                        const alertActive = isStateAlertActive(expandedState, selectedVisa);

                        return (
                          <View style={[styles.stateReqPanel, { backgroundColor: Colors.surfaceRaised, borderColor: `${col}40` }]}>
                            <View style={[styles.stateReqHeader, { borderBottomColor: Colors.divider }]}>
                              <View style={[styles.stateReqDot, { backgroundColor: col }]} />
                              <Text style={[styles.stateReqTitle, { color: col }]}>
                                {expandedState} — Visa Requirements
                              </Text>
                              <TouchableOpacity
                                onPress={() => toggleStateAlert(selected, expandedState, selectedVisa)}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                style={styles.stateAlertBell}
                              >
                                <Ionicons
                                  name={alertActive ? 'notifications' : 'notifications-outline'}
                                  size={16}
                                  color={alertActive ? col : Colors.textMuted}
                                />
                              </TouchableOpacity>
                            </View>
                            <Text style={[styles.stateAlertLabel, { color: Colors.textMuted }]}>
                              {alertActive
                                ? `✓ Alerting when ${expandedState} opens rounds for this occupation`
                                : `Alert me when ${expandedState} opens rounds for this occupation`}
                            </Text>

                            {/* Visa type tabs — state nomination only (190/491); SC 482
                                is employer-sponsored and lives in the Federal visa section. */}
                            <View style={[styles.visaTabs, { borderBottomColor: Colors.divider }]}>
                              {(['190', '491'] as const).map((visa) => (
                                <TouchableOpacity
                                  key={visa}
                                  onPress={() => setSelectedVisa(visa)}
                                  style={[
                                    styles.visaTab,
                                    selectedVisa === visa && {
                                      backgroundColor: `${col}20`,
                                      borderBottomColor: col,
                                      borderBottomWidth: 2,
                                    }
                                  ]}
                                >
                                  <Text style={[
                                    styles.visaTabLabel,
                                    { color: selectedVisa === visa ? col : Colors.textMuted }
                                  ]}>
                                    {visa}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>

                            {/* Requirements for selected visa */}
                            {req && req.status === 'not_sponsored' && (
                              <View style={styles.notSponsoredCard}>
                                <View style={styles.notSponsoredHeader}>
                                  <Ionicons name="close-circle" size={18} color={Colors.warning} />
                                  <Text style={[styles.notSponsoredTitle, {color: Colors.textPrimary}]}>
                                    Not listed — SC {selectedVisa} in {expandedState}
                                  </Text>
                                </View>
                                <Text style={[styles.notSponsoredReason, {color: Colors.textPrimary}]}>
                                  {req.reason || `This occupation is not on the ${expandedState} nomination list for SC ${selectedVisa}.`}
                                </Text>
                                {req.notes && req.notes.length > 0 && (
                                  <View style={styles.notSponsoredNotes}>
                                    {req.notes.map((n: string, i: number) => (
                                      <Text key={i} style={[styles.notSponsoredNoteText, { color: Colors.textSecondary }]}>• {n}</Text>
                                    ))}
                                  </View>
                                )}
                                {req.sourceUrl ? (
                                  <Text style={[styles.notSponsoredSource, {color: Colors.textPrimary}]}>
                                    Official source: {req.sourceUrl}
                                  </Text>
                                ) : null}
                              </View>
                            )}
                            {req && req.status === 'unverified' && (
                              <View style={styles.notSponsoredCard}>
                                <View style={styles.notSponsoredHeader}>
                                  <Ionicons name="help-circle" size={18} color={Colors.textMuted} />
                                  <Text style={[styles.notSponsoredTitle, {color: Colors.textPrimary}]}>
                                    Not verified — SC {selectedVisa} in {expandedState}
                                  </Text>
                                </View>
                                <Text style={[styles.notSponsoredReason, {color: Colors.textPrimary}]}>
                                  {req.reason || `${expandedState}'s official occupation list could not be verified from source.`}
                                </Text>
                                {req.notes && req.notes.length > 0 && (
                                  <View style={styles.notSponsoredNotes}>
                                    {req.notes.map((n: string, i: number) => (
                                      <Text key={i} style={[styles.notSponsoredNoteText, { color: Colors.textSecondary }]}>• {n}</Text>
                                    ))}
                                  </View>
                                )}
                                {req.sourceUrl ? (
                                  <Text style={[styles.notSponsoredSource, {color: Colors.textPrimary}]}>
                                    Check official source: {req.sourceUrl}
                                  </Text>
                                ) : null}
                              </View>
                            )}
                            {req && req.status !== 'not_sponsored' && req.status !== 'unverified' && (
                              <>
                                <Text style={[styles.visaDescription, { color: Colors.textMuted }]}>
                                  {VISA_DESCRIPTIONS[selectedVisa]}
                                </Text>

                                {/* Live visa metadata (cost, processing cutoff).
                                    NOTE: "cost" here is the federal DHA visa application
                                    charge — NOT a state nomination fee. State nomination
                                    submission itself is free, so we label it explicitly
                                    to avoid it being mistaken for a state application fee. */}
                                {(() => {
                                  const meta = visaMeta[selectedVisa];
                                  if (!meta) return null;
                                  return (
                                    <View style={styles.visaMetaStrip}>
                                      {meta.cost && (
                                        <View style={[styles.visaMetaPill, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                                          <Ionicons name="card-outline" size={11} color={col} />
                                          <Text style={[styles.visaMetaText, { color: col }]}>
                                            Federal visa fee (on invitation): {meta.cost}
                                          </Text>
                                        </View>
                                      )}
                                      {(selectedVisa === '190' || selectedVisa === '491') && (
                                        <View style={[styles.visaMetaPill, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                                          <Ionicons name="checkmark-circle-outline" size={11} color={Colors.success} />
                                          <Text style={[styles.visaMetaText, { color: Colors.success }]}>
                                            State nomination (endorsement): Free
                                          </Text>
                                        </View>
                                      )}
                                      <View style={[styles.visaMetaPill, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                                        <Ionicons name="time-outline" size={11} color={col} />
                                        <Text style={[styles.visaMetaText, { color: col }]}>
                                          Processing: {PROCESSING_DURATION[selectedVisa]}
                                        </Text>
                                      </View>
                                      {meta.stayDuration && (
                                        <View style={[styles.visaMetaPill, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                                          <Ionicons name="hourglass-outline" size={11} color={col} />
                                          <Text style={[styles.visaMetaText, { color: col }]}>
                                            Stay: {meta.stayDuration}
                                          </Text>
                                        </View>
                                      )}
                                      {/* Federal SkillSelect rounds only invite SC 189 (and SC 491 family-sponsored).
                                          SC 190 / state-nominated 491 use each state's own selection process — no federal "next round". */}
                                    </View>
                                  );
                                })()}

                                {/* Clarifies the two-step fee/role split: state nomination is a
                                    free, points-boosting endorsement step; the Department of Home
                                    Affairs only charges (and grants) the visa itself, after
                                    invitation. Prevents users from thinking the "Federal visa fee"
                                    pill above is a state application cost. */}
                                {(selectedVisa === '190' || selectedVisa === '491') && (
                                  <Text style={[styles.feeClarificationNote, { color: Colors.textMuted }]}>
                                    State nomination gives extra points toward an invitation. The final visa application and fee are lodged with the Department of Home Affairs.
                                  </Text>
                                )}

                                {/* Persistent reminder: being on a state's skills list is not
                                    itself an invitation or a visa grant — an EOI must still be
                                    lodged and selected. */}
                                {(selectedVisa === '190' || selectedVisa === '491') && (
                                  <View style={[styles.invitationBanner, { borderColor: `${Colors.warning}55`, backgroundColor: `${Colors.warning}14` }]}>
                                    <Text style={[styles.invitationBannerText, { color: Colors.textPrimary }]}>
                                      ⚠️ Invitation Required: Lodge a SkillSelect EOI and meet state criteria to be invited before you can apply.
                                    </Text>
                                  </View>
                                )}

                                {/* Free tier: standard, state-agnostic overview */}
                                <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                  <Ionicons name="stats-chart-outline" size={13} color={Colors.textMuted} />
                                  <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Standard minimum</Text>
                                  <Text style={[styles.stateReqVal, { color: col }]}>65 points</Text>
                                </View>

                                {/* Pro tier: exact salary/experience/notes/graduate-pathway deep criteria */}
                                <View style={styles.proGateWrap}>
                                  <View pointerEvents={profile?.isPremium ? 'auto' : 'none'} style={profile?.isPremium ? undefined : styles.proGateDimmed}>
                                <View style={styles.stateReqRows}>
                                  {req.minSalary != null ? (
                                      // State nomination (190/491) does not mandate a specific minimum
                                      // salary figure — the raw scraped number here (e.g. "$31,488 AUD/yr")
                                      // was a stale/unrelated figure, not a real state requirement. Show
                                      // the actual rule instead: meet the relevant Fair Work award rate.
                                      <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="cash-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Market Salary Rate</Text>
                                      <Text style={[styles.stateReqVal, { color: col }]}>
                                        Must meet Fair Work award
                                      </Text>
                                    </View>
                                  ) : req.salaryDataAvailable === false ? (
                                      <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="cash-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Min. salary</Text>
                                      <Text style={[styles.stateReqVal, { color: Colors.textMuted, fontStyle: 'italic' }]}>
                                        Data not available
                                      </Text>
                                    </View>
                                  ) : null}
                                  {req.minExperienceYears != null && (
                                    <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="briefcase-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Min. experience</Text>
                                      <Text style={[styles.stateReqVal, { color: col }]}>
                                        {req.minExperienceYears} year{req.minExperienceYears !== 1 ? 's' : ''}
                                      </Text>
                                    </View>
                                  )}
                                  {req.minPoints != null ? (
                                    <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="stats-chart-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Min. EOI points</Text>
                                      <Text style={[styles.stateReqVal, { color: col }]}>{req.minPoints} pts</Text>
                                    </View>
                                  ) : (
                                    <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="stats-chart-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Points test</Text>
                                      <Text style={[styles.stateReqVal, { color: Colors.success }]}>Not required</Text>
                                    </View>
                                  )}
                                  {req.maxAge != null && (
                                    <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="person-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Max. age</Text>
                                      <Text style={[styles.stateReqVal, { color: col }]}>{req.maxAge}</Text>
                                    </View>
                                  )}
                                  <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                    <Ionicons name="checkmark-circle-outline" size={13} color={Colors.textMuted} />
                                    <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Skills assessment</Text>
                                    <Text style={[styles.stateReqVal, { color: req.skillsAssessmentRequired ? Colors.warning : Colors.success }]}>
                                      {req.skillsAssessmentRequired ? 'Required' : 'Check with state'}
                                    </Text>
                                  </View>
                                  <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                    <Ionicons name="document-text-outline" size={13} color={req.jobOfferRequired ? Colors.warning : Colors.success} />
                                    <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>Job offer</Text>
                                    <Text style={[styles.stateReqVal, { color: req.jobOfferRequired ? Colors.warning : Colors.success }]}>
                                      {req.jobOfferRequired ? '🔴 REQUIRED' : 'Not required'}
                                    </Text>
                                  </View>
                                  {req.residencyRequired && (
                                    <View style={[styles.stateReqRow, { borderBottomColor: Colors.divider }]}>
                                      <Ionicons name="home-outline" size={13} color={Colors.textMuted} />
                                      <Text style={[styles.stateReqKey, { color: Colors.textSecondary }]}>State residency</Text>
                                      <Text style={[styles.stateReqVal, { color: Colors.warning }]}>Required</Text>
                                    </View>
                                  )}
                                </View>

                                {req.notes && req.notes.length > 0 && (
                                  <View style={styles.stateReqNotes}>
                                    {req.notes.map((n: string, i: number) => (
                                      <View key={i} style={styles.stateReqNoteRow}>
                                        <View style={[styles.stateReqNoteDot, { backgroundColor: col }]} />
                                        <Text style={[styles.stateReqNoteText, { color: Colors.textSecondary }]}>{n}</Text>
                                      </View>
                                    ))}
                                  </View>
                                )}

                                {/* Australian University Graduate Pathway */}
                                {req.hasGraduatePathway && (
                                  <View style={[styles.gradPathwayCard, { borderColor: `${col}60`, backgroundColor: `${col}0D` }]}>
                                    <View style={styles.gradPathwayHeader}>
                                      <Ionicons name="school" size={16} color={col} />
                                      <Text style={[styles.gradPathwayTitle, { color: col }]}>
                                        🎓 {expandedState} Graduate Pathway Available
                                      </Text>
                                    </View>
                                    <Text style={[styles.gradPathwayDesc, {color: Colors.textPrimary}]}>
                                      Graduates of {expandedState} universities get an easier, faster nomination pathway with reduced salary requirements.
                                    </Text>
                                    <Text style={[styles.gradPathwaySubtitle, { color: col }]}>
                                      Eligible Universities:
                                    </Text>
                                    <View style={styles.gradPathwayUnis}>
                                      {(STATE_UNIVERSITIES[expandedState] || []).slice(0, 4).map((uni, i) => (
                                        <View key={i} style={styles.gradPathwayUniRow}>
                                          <Ionicons name="checkmark-circle" size={12} color={col} />
                                          <Text style={[styles.gradPathwayUniText, {color: Colors.textPrimary}]}>{uni}</Text>
                                        </View>
                                      ))}
                                      {STATE_UNIVERSITIES[expandedState]?.length > 4 && (
                                        <Text style={[styles.gradPathwayUniMore, {color: Colors.textPrimary}]}>
                                          +{STATE_UNIVERSITIES[expandedState].length - 4} more universities
                                        </Text>
                                      )}
                                    </View>
                                    <Text style={[styles.gradPathwaySubtitle, { color: col, marginTop: 8 }]}>
                                      Pathway Benefits:
                                    </Text>
                                    {(GRADUATE_BENEFITS[expandedState] || []).map((benefit, i) => (
                                      <View key={i} style={styles.gradPathwayBenefitRow}>
                                        <Text style={[styles.gradPathwayBenefitDot, { color: col }]}>⚡</Text>
                                        <Text style={[styles.gradPathwayBenefitText, {color: Colors.textPrimary}]}>{benefit}</Text>
                                      </View>
                                    ))}
                                  </View>
                                )}

                                <TouchableOpacity
                                  style={[styles.stateReqLink, { borderColor: `${col}40` }]}
                                  onPress={() => void openExternalUrl(req.sourceUrl)}
                                  activeOpacity={0.8}
                                >
                                  <Ionicons name="open-outline" size={12} color={col} />
                                  <Text style={[styles.stateReqLinkText, { color: col }]}>View {expandedState} nomination page</Text>
                                </TouchableOpacity>
                                  </View>
                                  {profile?.isPremium !== true && (
                                    <StateCriteriaProLock Colors={Colors} onPress={() => setShowPaywall(true)} />
                                  )}
                                </View>
                              </>
                            )}

                            {!req && (
                              <Text style={[styles.bodyMuted, { padding: Spacing.md }]}>
                                SC {selectedVisa} requirements not available
                              </Text>
                            )}
                          </View>
                        );
                      })()}

                      {/* Fallback: state selected but no requirements found */}
                      {expandedState && !selected.stateRequirements?.[expandedState] && (
                        <View style={[styles.stateReqPanel, { borderColor: `${STATE_COLORS[expandedState]}40` }]}>
                          <View style={styles.stateReqHeader}>
                            <View style={[styles.stateReqDot, { backgroundColor: STATE_COLORS[expandedState] }]} />
                            <Text style={[styles.stateReqTitle, { color: STATE_COLORS[expandedState] }]}>
                              {expandedState} — No requirements found
                            </Text>
                          </View>
                          <Text style={[styles.bodyMuted, {color: Colors.textPrimary}]}>
                            State-specific requirements for this occupation are not currently available. Contact the {expandedState} state migration authority for nomination eligibility criteria.
                          </Text>
                        </View>
                      )}
                    </>
                    );
                  })()}

                  {/* ─── English Requirements ─────────────────────────── */}
                  {selected.visas.length > 0 && (() => {
                    const uniqueVisas = [...new Set(selected.visas)];
                    const reqs = uniqueVisas.map(v => ({ visa: v, req: VISA_ENGLISH[v] })).filter(x => x.req);
                    if (reqs.length === 0) return null;
                    // deduplicate by level
                    const seen = new Set<string>();
                    const deduped = reqs.filter(({ req }) => {
                      if (seen.has(req!.level)) return false;
                      seen.add(req!.level);
                      return true;
                    });
                    return (
                      <>
                        <Text style={[styles.sectionLabel, {color: Colors.textPrimary}]}>English requirements</Text>
                        {deduped.map(({ req }) => (
                          <View key={req!.level} style={[styles.engCard, { borderLeftColor: req!.color }]}>
                            <View style={styles.engCardTop}>
                              <View style={[styles.engLevelBadge, { backgroundColor: `${req!.color}20` }]}>
                                <Ionicons name="language-outline" size={12} color={req!.color} />
                                <Text style={[styles.engLevelText, { color: req!.color }]}>{req!.level}</Text>
                              </View>
                            </View>
                            <Text style={[styles.engDesc, {color: Colors.textPrimary}]}>{req!.description}</Text>
                            <View style={styles.engScoresCompact}>
                              <View style={[styles.engScoreBox, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                                <Text style={[styles.engScoreBoxLabel, {color: Colors.textMuted}]}>IELTS</Text>
                                <Text style={[styles.engScoreBoxVal, {color: Colors.textPrimary}]}>{req!.ielts}</Text>
                              </View>
                              <View style={[styles.engScoreBox, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                                <Text style={[styles.engScoreBoxLabel, {color: Colors.textMuted}]}>PTE</Text>
                                <Text style={[styles.engScoreBoxVal, {color: Colors.textPrimary}]}>{req!.pte}</Text>
                              </View>
                              <View style={[styles.engScoreBox, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                                <Text style={[styles.engScoreBoxLabel, {color: Colors.textMuted}]}>TOEFL</Text>
                                <Text style={[styles.engScoreBoxVal, {color: Colors.textPrimary}]}>{req!.toefl}</Text>
                              </View>
                              {supportsOet(selected) && (
                                <View style={[styles.engScoreBox, { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border }]}>
                                  <Text style={[styles.engScoreBoxLabel, {color: Colors.textMuted}]}>OET</Text>
                                  <Text style={[styles.engScoreBoxVal, {color: Colors.textPrimary}]}>{req!.oet}</Text>
                                </View>
                              )}
                            </View>
                            {supportsOet(selected) && (
                              <Text style={[styles.engDesc, {color: Colors.textSecondary}]}>Scores shown apply from {req!.scoreDate}. Earlier valid OET requirements depend on the visa and test date.</Text>
                            )}
                          </View>
                        ))}
                      </>
                    );
                  })()}

                  {/* Set as my occupation lives in the sticky footer below */}

                  <TouchableOpacity
                    style={[styles.modalCta, { backgroundColor: Colors.secondary }]}
                    activeOpacity={0.85}
                    onPress={() => {
                      hapticTap();
                      router.push({
                        pathname: '/(tabs)/calculator',
                        params: {
                          anzsco: selected.anzsco,
                          visaSubclass: (['189', '190', '491'] as const).includes(selectedFederalVisa as any)
                            ? selectedFederalVisa!
                            : selected.visas.find((v) => v === '189' || v === '190' || v === '491') ?? '189',
                        },
                      });
                    }}
                  >
                    <Text style={[styles.modalCtaText, { color: Colors.primaryDark }]}>
                      Calculate Points for ANZSCO {selected.anzsco} →
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.modalCta, styles.modalCtaSecondary]}
                    activeOpacity={0.85}
                    onPress={() =>
                      void openExternalUrl(
                        `https://immi.homeaffairs.gov.au/visas/working-in-australia/skill-occupation-list?anzsco=${selected.anzsco}`
                      )
                    }
                  >
                    <Ionicons name="open-outline" size={14} color={Colors.textSecondary} />
                    <Text style={[styles.modalCtaText, { color: Colors.textSecondary }]}>View on DHA</Text>
                  </TouchableOpacity>

                  {/* Branded footer — naturally captured by manual screenshots too. */}
                  <BrandedFooter compact />
                </ScrollView>
                <View style={styles.modalStickyFooter}>
                  <TouchableOpacity
                    style={[
                      styles.modalCta,
                      savedAnzsco === selected.anzsco && styles.modalCtaSaved,
                      { flex: 1 },
                    ]}
                    activeOpacity={0.85}
                    onPress={() => handleSetOccupation(selected)}
                  >
                    <Ionicons
                      name={savedAnzsco === selected.anzsco ? 'checkmark-circle' : 'bookmark-outline'}
                      size={16}
                      color={Colors.primaryDark}
                    />
                    <Text style={[styles.modalCtaText, {color: Colors.textPrimary}]}>
                      {savedAnzsco === selected.anzsco ? 'My occupation ✓' : 'Set as my occupation'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </Animated.View>
        </TouchableOpacity>
      </Modal>

      <PaywallModal
        visible={showPaywall}
        onClose={() => setShowPaywall(false)}
        userId={profile?.userId || 'local_user'}
        title="Unlock Advanced Occupation Search"
        message="You've used your 10 free ANZSCO searches for this month. Upgrade to Pro for unlimited access to explore all occupations across states and visa categories."
        feature="anzscoSearches"
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  /* Header */
  header: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  backBtn: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  headerBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: Spacing.sm, paddingVertical: 4,
    borderRadius: Radius.full,
  },
  headerBadgeText: { fontSize: 10, fontWeight: FontWeight.bold, letterSpacing: 0.5 },

  title: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, marginBottom: 4 },
  subtitle: { fontSize: FontSize.sm, marginBottom: Spacing.md },

  /* Search */
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderWidth: 1,
    marginBottom: Spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: FontSize.sm,
    padding: 0,
  },

  /* Meta pills */
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metaPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: Spacing.sm, paddingVertical: 4, borderRadius: Radius.full,
  },
  metaText: { fontSize: 10, fontWeight: FontWeight.semiBold },
  sourceText: { fontSize: 10, alignSelf: 'center' },

  /* List-code gloss + More filters disclosure */
  glossText: {
    fontSize: 10,
    lineHeight: 14,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  moreFiltersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  moreFiltersText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold, flex: 1 },

  /* Pinned "Your occupation" label */
  pinnedRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 6 },
  pinnedText: { fontSize: 10, fontWeight: FontWeight.bold, letterSpacing: 0.4, textTransform: 'uppercase' },

  /* Filter pills */
  filterScroll: { flexShrink: 0 },
  filterRow: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    gap: 8,
  },
  filterRowSecondary: {
    paddingVertical: 0,
    paddingBottom: Spacing.md,
  },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: Radius.full,
    borderWidth: 1,
    marginRight: 8,
  },
  pillText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },
  pillSm: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.lg,
    borderWidth: 1,
    backgroundColor: 'transparent',
    marginRight: 6,
    alignItems: 'center',
  },
  pillTextSm: { fontSize: 11, fontWeight: FontWeight.bold, letterSpacing: 0.5 },
  pillDescSm: { fontSize: 9, marginTop: 1, letterSpacing: 0.2 },

  /* English card */
  engCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    borderLeftWidth: 3,
    marginBottom: Spacing.sm,
    padding: Spacing.md,
  },
  engCardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.xs },
  engLevelBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.sm },
  engLevelText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.4 },
  engDesc: { fontSize: FontSize.xs, marginBottom: Spacing.sm, lineHeight: 16 },
  engScores: { flexDirection: 'row', alignItems: 'flex-start', gap: 0 },
  engScore: { flex: 1, alignItems: 'center', paddingVertical: 6 },
  engScoreLabel: { fontSize: 9, fontWeight: FontWeight.semiBold, marginBottom: 2, letterSpacing: 0.4 },
  engScoreVal: { fontSize: 9.5, fontWeight: FontWeight.bold, textAlign: 'center', lineHeight: 13 },
  engDivider: { width: 1, alignSelf: 'stretch', marginVertical: 4 },

  /* Skills assessment card */
  authCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    marginBottom: Spacing.sm,
    overflow: 'hidden',
  },
  authHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    backgroundColor: `${Colors.accent}0D`,
    borderBottomWidth: 1,
  },
  authIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: `${Colors.accent}20`,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  authName: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, marginBottom: 2 },
  authAssesses: { fontSize: FontSize.xs, lineHeight: 16 },
  authRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  authRowKey: { flex: 1, fontSize: FontSize.xs },
  authRowVal: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },
  authNotes: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  authSectionHeading: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  authNoteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 6 },
  authNoteDot: { width: 5, height: 5, borderRadius: 3, marginTop: 4 },
  authNoteText: { flex: 1, fontSize: FontSize.xs, lineHeight: 16 },
  authLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    margin: Spacing.md,
    paddingVertical: 7,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: `${Colors.accent}40`,
    backgroundColor: `${Colors.accent}0D`,
  },
  authLinkText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold, flex: 1 },

  /* List */
  list: { paddingHorizontal: Spacing.lg, paddingBottom: 100 },
  card: {
    borderRadius: Radius.lg,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
    borderWidth: 1,
  },
  cardSaved: {
    backgroundColor: `${Colors.success}0D`,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  codePill: {
    paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: Radius.sm,
  },
  codePillText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.3 },
  cardName: { fontSize: FontSize.md, fontWeight: FontWeight.semiBold },
  cardGroup: { fontSize: 11, marginTop: 2 },
  cardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.sm,
    gap: 8,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  listChip: {
    paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  listChipText: { fontSize: 10, fontWeight: FontWeight.bold, letterSpacing: 0.4 },
  visasText: { fontSize: 11, flexShrink: 1, textAlign: 'right' },

  salaryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.sm,
    borderWidth: 1,
    backgroundColor: `${Colors.success}1A`,
    borderColor: `${Colors.success}66`,
  },
  salaryChipText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.2,
  },
  salaryCard: {
    marginTop: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: `${Colors.success}10`,
    borderWidth: 1,
    borderColor: `${Colors.success}40`,
    gap: 4,
  },
  salaryCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  salaryCardTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.3,
  },
  salaryCardRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 2,
  },
  salaryCardValue: {
    fontSize: 22,
    fontWeight: FontWeight.bold,
  },
  salaryCardUnit: {
    fontSize: FontSize.xs,
    letterSpacing: 0.3,
  },
  salaryCardSub: {
    fontSize: FontSize.xs,
  },
  salaryCardLink: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  salaryCardLinkText: {
    fontSize: FontSize.xs,
    textDecorationLine: 'underline',
  },

  empty: { alignItems: 'center', paddingTop: 60, gap: 10 },
  emptyText: { fontSize: FontSize.sm },

  /* Modal */
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    maxHeight: '85%',
  },
  // Bounds the scrollable detail content to the space remaining after the
  // handle + sticky footer, so long content (state alerts, visa tabs,
  // documents, CTAs) scrolls internally instead of overflowing past the
  // 85%-height sheet and rendering underneath/behind the sticky footer.
  modalScroll: {
    flex: 1,
  },
  modalScrollContent: {
    paddingBottom: Spacing.md,
  },
  modalHandleArea: {
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.md,
    alignItems: 'center',
  },
  modalHandle: {
    width: 40, height: 4, borderRadius: 2,
    marginBottom: 0,
  },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  codePillLg: {
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: Radius.md,
  },
  codePillLgText: { fontWeight: FontWeight.bold, fontSize: FontSize.xs, letterSpacing: 0.5 },
  modalTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, marginTop: Spacing.md },
  modalGroup: { fontSize: FontSize.sm, marginTop: 4 },

  sectionLabel: {
    fontSize: 10, fontWeight: FontWeight.bold, textTransform: 'uppercase', letterSpacing: 0.6,
    marginTop: Spacing.lg, marginBottom: Spacing.sm,
  },
  bodyText: { fontSize: FontSize.sm },
  bodyMuted: { fontSize: FontSize.sm, fontStyle: 'italic' },
  visaChip: {
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  visaChipText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },

  federalVisaTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: Spacing.sm,
  },
  federalVisaTab: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 7,
    borderRadius: Radius.full,
    borderWidth: 1.5,
  },
  federalVisaTabText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  federalVisaList: {
    gap: Spacing.sm,
  },
  federalVisaCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  federalVisaHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  federalVisaBadge: {
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  federalVisaBadgeText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.4,
  },
  federalVisaTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  federalVisaPathway: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    marginTop: 2,
  },
  federalVisaSummary: {
    fontSize: FontSize.xs,
    lineHeight: 16,
    marginTop: 2,
  },
  federalVisaPoints: {
    gap: 5,
  },
  federalVisaPointRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  federalVisaPointDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 5,
  },
  federalVisaPointText: {
    flex: 1,
    fontSize: FontSize.xs,
    lineHeight: 16,
  },
  federalVisaMetaStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    paddingTop: Spacing.sm,
    gap: 6,
    flexWrap: 'wrap',
  },
  federalVisaMetaItem: {
    alignItems: 'flex-start',
    gap: 4,
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 2,
  },
  federalVisaMetaHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  federalVisaMetaDivider: {
    width: 1,
    alignSelf: 'stretch',
  },
  federalVisaMetaLabel: {
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginRight: 2,
  },
  federalVisaMetaVal: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    lineHeight: 17,
  },
  federalFamilyFeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginTop: 6,
  },
  federalFamilyFeeLabel: {
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  federalFamilyFeeItems: {
    flex: 1,
  },
  federalFamilyFeeChip: {
    fontSize: FontSize.xs,
  },
  healthNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    borderRadius: Radius.sm,
    borderWidth: 1,
    padding: Spacing.sm,
    marginTop: Spacing.xs,
  },
  healthNoteText: {
    flex: 1,
    fontSize: FontSize.xs,
    lineHeight: 16,
  },
  premiumGate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.sm,
    marginTop: Spacing.sm,
  },
  premiumGateText: {
    flex: 1,
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
  },

  /* SkillSelect cutoffs (modal) */
  cutoffCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    marginBottom: Spacing.md,
    gap: 10,
  },
  cutoffNote: {
    fontSize: FontSize.xs,
  },
  cutoffNameNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginTop: 6,
  },
  cutoffNameNoteText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 16,
  },
  cutoffPills: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  cutoffPill: {
    borderRadius: Radius.sm,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center' as const,
    minWidth: 100,
  },
  cutoffPillLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    marginBottom: 2,
  },
  cutoffPillValue: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
  },
  cutoffHistory: {
    marginTop: 4,
  },
  cutoffHistoryTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    marginBottom: 6,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
  },
  cutoffHistoryHeader: {
    flexDirection: 'row' as const,
    borderBottomWidth: 1,
    paddingBottom: 4,
    marginBottom: 2,
  },
  cutoffHistoryRow: {
    flexDirection: 'row' as const,
    paddingVertical: 5,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  cutoffHistoryCell: {
    fontSize: FontSize.sm,
  },
  cutoffHistoryDate: {
    flex: 1,
  },
  cutoffHistoryScore: {
    width: 64,
    textAlign: 'right' as const,
    fontWeight: FontWeight.semiBold,
  },
  cutoffLink: {
    flexDirection: 'row',
    alignItems: 'center' as const,
    gap: 4,
  },
  cutoffLinkText: {
    fontSize: FontSize.xs,
  },

  /* State grid (modal) */
  stateSummaryCounter: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semiBold,
    marginBottom: 2,
  },
  stateSummaryHelper: {
    fontSize: 11,
    lineHeight: 15,
    marginBottom: Spacing.sm,
  },
  shareOccBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: Radius.md,
    marginBottom: Spacing.md,
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  shareOccBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  stateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stateCell: {
    width: '23%',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
  },
  stateCellCode: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.4 },
  stateCellStatus: { fontSize: 9, marginTop: 2, textAlign: 'center' },

  // State requirements panel
  stateReqPanel: {
    marginTop: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  stateReqHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderBottomWidth: 1,
  },
  stateReqDot: { width: 8, height: 8, borderRadius: 4 },
  stateReqTitle: { flex: 1, fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  stateAlertBell: { padding: 4 },
  stateAlertLabel: {
    fontSize: 11,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
  },

  // Pro gate — state nomination deep criteria
  proGateWrap: { position: 'relative' },
  proGateDimmed: { opacity: 0.3 },
  proLockCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.md,
  },
  proLockCard: {
    width: '100%',
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  proLockTitle: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    textAlign: 'center',
  },
  proLockDesc: {
    fontSize: FontSize.xs,
    textAlign: 'center',
  },
  proLockBtn: {
    marginTop: 4,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.full,
  },
  proLockBtnText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
  },
  closedBadge: {
    backgroundColor: 'rgba(239,68,68,0.15)',
    borderRadius: Radius.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  closedBadgeText: { fontSize: 10, color: '#EF4444', fontWeight: FontWeight.bold },
  stateReqRows: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  stateReqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  stateReqKey: { flex: 1, fontSize: FontSize.xs },
  stateReqVal: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },
  stateReqNotes: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.sm,
    gap: Spacing.xs,
  },
  stateReqNoteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  stateReqNoteDot: { width: 5, height: 5, borderRadius: 3, marginTop: 5 },
  stateReqNoteText: { flex: 1, fontSize: FontSize.xs, lineHeight: 16 },
  stateReqLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    padding: Spacing.md,
    borderTopWidth: 1,
  },
  stateReqLinkText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold, flex: 1 },

  // Visa tabs
  visaTabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  visaTab: {
    flex: 1,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visaTabLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.3,
  },
  visaDescription: {
    fontSize: FontSize.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    lineHeight: 16,
  },
  visaMetaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  visaMetaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radius.sm,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  visaMetaText: {
    fontSize: 10,
    fontWeight: '600',
  },
  feeClarificationNote: {
    fontSize: 11,
    lineHeight: 15,
    fontStyle: 'italic',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  invitationBanner: {
    marginHorizontal: Spacing.md,
    marginBottom: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  invitationBannerText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
  },

  // Not-sponsored card (occupation not on official list)
  notSponsoredCard: {
    marginHorizontal: Spacing.md,
    marginVertical: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: `${Colors.warning}55`,
    backgroundColor: `${Colors.warning}0D`,
  },
  notSponsoredHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  notSponsoredTitle: {
    fontSize: FontSize.sm,
    fontWeight: '700',
  },
  notSponsoredReason: {
    fontSize: FontSize.xs,
    marginBottom: 6,
  },
  notSponsoredNotes: {
    marginTop: 4,
  },
  notSponsoredNoteText: {
    fontSize: 11,
    lineHeight: 16,
  },
  notSponsoredSource: {
    fontSize: 10,
    marginTop: 6,
    fontStyle: 'italic',
  },

  // Australian Graduate Pathway Card
  gradPathwayCard: {
    marginHorizontal: Spacing.md,
    marginTop: Spacing.sm,
    marginBottom: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  gradPathwayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  gradPathwayTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    flex: 1,
  },
  gradPathwayDesc: {
    fontSize: FontSize.xs,
    lineHeight: 16,
    marginBottom: Spacing.sm,
  },
  gradPathwaySubtitle: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.5,
    marginBottom: Spacing.xs,
    textTransform: 'uppercase',
  },
  gradPathwayUnis: {
    gap: 4,
  },
  gradPathwayUniRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gradPathwayUniText: {
    fontSize: FontSize.xs,
    flex: 1,
  },
  gradPathwayUniMore: {
    fontSize: 10,
    fontStyle: 'italic',
    marginTop: 2,
  },
  gradPathwayBenefitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: 3,
  },
  gradPathwayBenefitDot: {
    fontSize: 12,
    marginTop: -1,
  },
  gradPathwayBenefitText: {
    fontSize: FontSize.xs,
    flex: 1,
    lineHeight: 16,
  },

  modalStickyFooter: {
    paddingTop: Spacing.sm,
    paddingHorizontal: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.06)',
    flexDirection: 'row',
  },
  modalCta: {
    marginTop: Spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: Radius.md,
  },
  modalCtaSaved: {
  },
  modalCtaSecondary: {
    marginTop: Spacing.sm,
    borderWidth: 1,
  },
  modalCtaText: { fontWeight: FontWeight.bold, fontSize: FontSize.sm },

  // View Journey button
  viewJourneyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    marginTop: Spacing.md,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  viewJourneyText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semiBold,
  },
  // Authority badge in header
  modalHeadBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flexWrap: 'wrap',
    flex: 1,
  },
  authorityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  authorityBadgeText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
  },
  // Compact English scores
  engScoresCompact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
    marginTop: Spacing.sm,
  },
  engScoreBox: {
    flex: 1,
    minWidth: 70,
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  engScoreBoxLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    marginBottom: 2,
  },
  engScoreBoxVal: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
  },
});
