import type {
  PointsInput,
  PointsBreakdown,
  VisaSubclass,
  QualificationLevel,
  PartnerCategory,
} from '../constants/types';

/**
 * Points calculator — implements the FULL published points table for the
 * points-tested skilled visas (subclasses 189, 190, 491).
 *
 * Source: Department of Home Affairs, "Points table for Skilled Independent
 * visa (subclass 189)" — immi.homeaffairs.gov.au — which reproduces
 * Schedule 6D of the Migration Regulations 1994 (Cth). Table values verified
 * against that source on 6 Dec 2026. The table itself has been unchanged
 * since 16 November 2019.
 *
 * History: before the 2.6.0.x fix this module omitted the education,
 * specialist-education and single-applicant factors entirely (understating
 * typical applicants by 15–30 points), mislabelled the 5-point partner item
 * as "superior English" (the published item is *competent* English), counted
 * the credentialled-community-language factor twice (separate "NAATI" and
 * "Community Language" toggles for one published item), and did not apply
 * the published 20-point combined cap on skilled employment.
 */
export const POINTS_TABLE_SOURCE =
  'Home Affairs points table (Schedule 6D, Migration Regulations 1994), verified 6 Dec 2026';

function calcAge(age: number): number {
  if (age >= 18 && age <= 24) return 25;
  if (age >= 25 && age <= 32) return 30;
  if (age >= 33 && age <= 39) return 25;
  if (age >= 40 && age <= 44) return 15;
  return 0;
}

function calcEnglish(level: string): number {
  if (level === 'superior') return 20;
  if (level === 'proficient') return 10;
  if (level === 'competent') return 0;
  return 0;
}

function calcAustralianWork(years: number): number {
  if (years >= 8) return 20;
  if (years >= 5) return 15;
  if (years >= 3) return 10;
  if (years >= 1) return 5;
  return 0;
}

function calcOverseasWork(years: number): number {
  if (years >= 8) return 15;
  if (years >= 5) return 10;
  if (years >= 3) return 5;
  return 0;
}

/** Educational qualifications — highest qualification only. */
function calcQualification(qualification: QualificationLevel): number {
  switch (qualification) {
    case 'doctorate':
      return 20;
    case 'bachelorOrMaster':
      return 15;
    case 'diplomaOrTrade':
      return 10;
    default:
      return 0;
  }
}

/**
 * Partner points — exactly one published category applies:
 * - no partner, or partner is an Australian citizen / permanent resident: 10
 * - partner (also an applicant) is under 45, has competent English and a
 *   suitable skills assessment for an occupation on the skilled list: 10
 * - partner (also an applicant) has competent English only: 5
 * - otherwise: 0
 */
function calcPartner(category: PartnerCategory): number {
  switch (category) {
    case 'singleOrCitizenPartner':
      return 10;
    case 'skilledPartner':
      return 10;
    case 'competentEnglishPartner':
      return 5;
    default:
      return 0;
  }
}

function calcStateNomination(visa: VisaSubclass): number {
  // Nomination points are a direct consequence of the visa subclass itself -
  // 190 and 491 are BY DEFINITION state/regional nominated visas, so the
  // points apply automatically the moment that subclass is selected. They
  // are no longer gated behind a separate manual toggle (previously this
  // caused the total score to incorrectly stay flat across 189/190/491).
  if (visa === '491') return 15;
  if (visa === '190') return 5;
  return 0;
}

/**
 * Migrate a stored pre-2.6.0.x calculator input (legacy boolean partner /
 * community-language fields) onto the current PointsInput shape. Unknown or
 * missing fields fall back to the supplied defaults. The legacy
 * `hasPartnerSuperiorEnglish` toggle is mapped to the published item it was
 * always reaching for: a partner with competent English (5 points).
 */
export function migrateLegacyPointsInput(
  raw: Record<string, unknown> | null | undefined,
  defaults: PointsInput,
): PointsInput {
  if (!raw || typeof raw !== 'object') return { ...defaults };
  const merged: PointsInput = { ...defaults, ...(raw as Partial<PointsInput>) };

  if (typeof raw.partnerCategory !== 'string') {
    if (raw.hasPartnerSkills === true) merged.partnerCategory = 'skilledPartner';
    else if (raw.hasPartnerSuperiorEnglish === true)
      merged.partnerCategory = 'competentEnglishPartner';
    else merged.partnerCategory = defaults.partnerCategory;
  }
  if (typeof raw.qualification !== 'string') merged.qualification = defaults.qualification;
  if (typeof raw.hasSpecialistEducation !== 'boolean')
    merged.hasSpecialistEducation = defaults.hasSpecialistEducation;
  if (typeof raw.hasRegionalStudy !== 'boolean')
    merged.hasRegionalStudy = defaults.hasRegionalStudy;

  return merged;
}

export function calculatePoints(input: PointsInput): PointsBreakdown {
  const age = calcAge(input.age);
  const english = calcEnglish(input.englishLevel);
  const australianWork = calcAustralianWork(input.australianWorkYears);
  const overseasWork = calcOverseasWork(input.overseasWorkYears);

  // Published rule: skilled employment points (Australian + overseas
  // combined) are capped at 20 points in total.
  const employmentCapAdjustment =
    Math.min(0, 20 - (australianWork + overseasWork));

  const education = calcQualification(input.qualification);
  // Specialist education qualification: an Australian Masters by research or
  // Doctorate in a specified STEM/ICT field (at least 2 academic years) — 10.
  const specialistEducation = input.hasSpecialistEducation ? 10 : 0;

  const partner = calcPartner(input.partnerCategory);
  const stateNomination = calcStateNomination(input.visaSubclass);
  const professionalYear = input.hasProfessionalYear ? 5 : 0;
  // Credentialled community language (NAATI CCL) — ONE published factor.
  const communityLanguage = input.hasNaati ? 5 : 0;
  const australianStudy = input.hasAustralianStudy ? 5 : 0;
  // Study in designated regional Australia — additional to the Australian
  // study requirement.
  const regionalStudy = input.hasRegionalStudy ? 5 : 0;

  const total =
    age +
    english +
    australianWork +
    overseasWork +
    employmentCapAdjustment +
    education +
    specialistEducation +
    partner +
    stateNomination +
    professionalYear +
    communityLanguage +
    australianStudy +
    regionalStudy;

  return {
    age,
    english,
    australianWork,
    overseasWork,
    employmentCapAdjustment,
    education,
    specialistEducation,
    partner,
    stateNomination,
    professionalYear,
    communityLanguage,
    australianStudy,
    regionalStudy,
    total,
    likelyEligible: total >= 65,
  };
}
