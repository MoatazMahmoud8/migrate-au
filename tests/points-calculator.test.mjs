import assert from 'node:assert/strict';
import test from 'node:test';

import { calculatePoints, migrateLegacyPointsInput } from '../utils/pointsCalculator.ts';

/**
 * Points calculator tests — every expected total below was worked BY HAND
 * against the published points table (Home Affairs points table for the
 * Skilled Independent visa (subclass 189), reproducing Schedule 6D of the
 * Migration Regulations 1994; verified 6 Dec 2026):
 *
 *   Age 18–24: 25 · 25–32: 30 · 33–39: 25 · 40–44: 15 · 45+: 0
 *   English — competent 0 · proficient 10 · superior 20
 *   Overseas skilled employment — <3y: 0 · 3–<5y: 5 · 5–<8y: 10 · 8y+: 15
 *   Australian skilled employment — <1y: 0 · 1–<3y: 5 · 3–<5y: 10 · 5–<8y: 15 · 8y+: 20
 *   Australian + overseas employment combined: capped at 20
 *   Qualifications (highest only) — doctorate 20 · bachelor/master 15 ·
 *     Australian diploma/trade or assessing-authority-recognised award 10
 *   Specialist education (AU research Masters/PhD, STEM/ICT) — 10
 *   Australian study requirement — 5 · Regional study — additional 5
 *   Professional Year — 5 · Credentialled community language (NAATI CCL) — 5
 *   Partner — single / partner is AU citizen or PR: 10 · skilled partner
 *     (under 45, competent English, skills assessment): 10 · partner with
 *     competent English only: 5 · otherwise 0
 *   Nomination — 190: 5 · 491: 15
 */

const BASE = {
  age: 28,
  englishLevel: 'proficient',
  australianWorkYears: 0,
  overseasWorkYears: 3,
  visaSubclass: '189',
  qualification: 'none',
  hasSpecialistEducation: false,
  partnerCategory: 'partnerNoPoints',
  hasProfessionalYear: false,
  hasNaati: false,
  hasStateNomination: false,
  hasAustralianStudy: false,
  hasRegionalStudy: false,
};

// ─── Persona 1 — the audit's typical case ────────────────────────────────────
// Single Bachelor-degree holder, 28, proficient English, 3 years overseas
// skilled work, subclass 189.
// Hand total: age 30 + English 10 + overseas work 5 + Bachelor 15 + single 10
//           = 70.  (Old calculator: 45 — it counted neither the degree nor
//           the single-applicant points, understating by 25.)
test('persona 1: single Bachelor applicant scores 70 (was 45)', () => {
  const b = calculatePoints({
    ...BASE,
    qualification: 'bachelorOrMaster',
    partnerCategory: 'singleOrCitizenPartner',
  });
  assert.equal(b.age, 30);
  assert.equal(b.english, 10);
  assert.equal(b.overseasWork, 5);
  assert.equal(b.education, 15);
  assert.equal(b.partner, 10);
  assert.equal(b.total, 70);
  assert.equal(b.likelyEligible, true);
});

// ─── Persona 2 — onshore STEM PhD, state nominated ───────────────────────────
// 34, superior English, 5 years Australian skilled work, Australian PhD in a
// STEM field (doctorate + specialist education + Australian study + regional
// study), partner with competent English only, subclass 190.
// Hand total: age 25 + English 20 + AU work 15 + doctorate 20 + specialist
//   education 10 + AU study 5 + regional study 5 + partner 5 + nomination 5
//   = 110.  (Old calculator: 75.)
test('persona 2: onshore STEM PhD on a 190 scores 110 (was 75)', () => {
  const b = calculatePoints({
    ...BASE,
    age: 34,
    englishLevel: 'superior',
    australianWorkYears: 5,
    overseasWorkYears: 0,
    visaSubclass: '190',
    qualification: 'doctorate',
    hasSpecialistEducation: true,
    hasAustralianStudy: true,
    hasRegionalStudy: true,
    partnerCategory: 'competentEnglishPartner',
  });
  assert.equal(b.education, 20);
  assert.equal(b.specialistEducation, 10);
  assert.equal(b.australianStudy, 5);
  assert.equal(b.regionalStudy, 5);
  assert.equal(b.partner, 5);
  assert.equal(b.stateNomination, 5);
  assert.equal(b.total, 110);
});

// ─── Persona 3 — tradie, skilled partner, 491, employment cap ────────────────
// 40, competent English, 8 years Australian AND 8 years overseas skilled
// work, Australian trade qualification, skilled partner, subclass 491.
// Hand total: age 15 + English 0 + employment (20 + 15, capped at 20) +
//   diploma/trade 10 + skilled partner 10 + 491 nomination 15 = 70.
//   (Old calculator: 75 — it missed the diploma's +10 but ALSO missed the
//   20-point combined employment cap, so it overstated this persona by 5.)
test('persona 3: tradie on a 491 scores 70 with the employment cap applied (was 75)', () => {
  const b = calculatePoints({
    ...BASE,
    age: 40,
    englishLevel: 'competent',
    australianWorkYears: 8,
    overseasWorkYears: 8,
    visaSubclass: '491',
    qualification: 'diplomaOrTrade',
    partnerCategory: 'skilledPartner',
  });
  assert.equal(b.australianWork, 20);
  assert.equal(b.overseasWork, 15);
  assert.equal(b.employmentCapAdjustment, -15);
  assert.equal(b.education, 10);
  assert.equal(b.partner, 10);
  assert.equal(b.stateNomination, 15);
  assert.equal(b.total, 70);
});

// ─── Factor-level sweeps ─────────────────────────────────────────────────────

test('qualification tiers: doctorate 20, bachelor/master 15, diploma/trade 10, none 0', () => {
  assert.equal(calculatePoints({ ...BASE, qualification: 'doctorate' }).education, 20);
  assert.equal(calculatePoints({ ...BASE, qualification: 'bachelorOrMaster' }).education, 15);
  assert.equal(calculatePoints({ ...BASE, qualification: 'diplomaOrTrade' }).education, 10);
  assert.equal(calculatePoints({ ...BASE, qualification: 'none' }).education, 0);
});

test('partner categories: single/citizen 10, skilled 10, competent-English 5, none 0', () => {
  assert.equal(calculatePoints({ ...BASE, partnerCategory: 'singleOrCitizenPartner' }).partner, 10);
  assert.equal(calculatePoints({ ...BASE, partnerCategory: 'skilledPartner' }).partner, 10);
  assert.equal(calculatePoints({ ...BASE, partnerCategory: 'competentEnglishPartner' }).partner, 5);
  assert.equal(calculatePoints({ ...BASE, partnerCategory: 'partnerNoPoints' }).partner, 0);
});

test('specialist education adds exactly 10', () => {
  const off = calculatePoints({ ...BASE });
  const on = calculatePoints({ ...BASE, hasSpecialistEducation: true });
  assert.equal(on.specialistEducation, 10);
  assert.equal(on.total - off.total, 10);
});

test('regional study is separate from, and additional to, the Australian study requirement', () => {
  const b = calculatePoints({ ...BASE, hasAustralianStudy: true, hasRegionalStudy: true });
  assert.equal(b.australianStudy, 5);
  assert.equal(b.regionalStudy, 5);
});

test('credentialled community language is a single 5-point factor (no NAATI double count)', () => {
  const b = calculatePoints({ ...BASE, hasNaati: true });
  assert.equal(b.communityLanguage, 5);
});

test('employment cap only bites above 20 combined points', () => {
  const under = calculatePoints({ ...BASE, australianWorkYears: 3, overseasWorkYears: 3 });
  assert.equal(under.employmentCapAdjustment, 0); // 10 + 5 = 15, under the cap
  const over = calculatePoints({ ...BASE, australianWorkYears: 8, overseasWorkYears: 5 });
  assert.equal(over.employmentCapAdjustment, -10); // 20 + 10 = 30 → capped to 20
});

test('nomination points still follow the subclass: 189 → 0, 190 → 5, 491 → 15', () => {
  assert.equal(calculatePoints({ ...BASE, visaSubclass: '189' }).stateNomination, 0);
  assert.equal(calculatePoints({ ...BASE, visaSubclass: '190' }).stateNomination, 5);
  assert.equal(calculatePoints({ ...BASE, visaSubclass: '491' }).stateNomination, 15);
});

// ─── Legacy stored-input migration ───────────────────────────────────────────

test('legacy input: hasPartnerSkills maps to the skilled-partner category', () => {
  const migrated = migrateLegacyPointsInput(
    { age: 30, hasPartnerSkills: true, hasPartnerSuperiorEnglish: false },
    BASE,
  );
  assert.equal(migrated.partnerCategory, 'skilledPartner');
  assert.equal(migrated.age, 30);
});

test('legacy input: hasPartnerSuperiorEnglish maps to the competent-English partner item (5 pts)', () => {
  const migrated = migrateLegacyPointsInput(
    { hasPartnerSkills: false, hasPartnerSuperiorEnglish: true },
    BASE,
  );
  assert.equal(migrated.partnerCategory, 'competentEnglishPartner');
  assert.equal(calculatePoints(migrated).partner, 5);
});

test('legacy input: new-shape fields already present are left untouched', () => {
  const migrated = migrateLegacyPointsInput(
    { partnerCategory: 'singleOrCitizenPartner', qualification: 'doctorate' },
    BASE,
  );
  assert.equal(migrated.partnerCategory, 'singleOrCitizenPartner');
  assert.equal(migrated.qualification, 'doctorate');
});
