import React, { useState, useEffect, useRef } from 'react';
import {
  ScrollView,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Switch,
  Alert,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { calculatePoints, migrateLegacyPointsInput, POINTS_TABLE_SOURCE } from '../../utils/pointsCalculator';
import { sharePointsCard } from '../../utils/growth';
import { captureAndShareCard, DEFAULT_SHARE_MESSAGE } from '../../utils/shareCard';
import { hasExceededLimit, getRemainingUses, incrementUsage } from '../../utils/paywall';
import { getProfile, saveProfile } from '../../utils/storage';
import { PaywallModal } from '../../components/PaywallModal';
import { UsageMeter } from '../../components/UsageMeter';
import { BrandedFooter } from '../../components/BrandedFooter';
import { ShareCardHost } from '../../components/ShareCardHost';
import { PointsInput, VisaSubclass, EnglishLevel, QualificationLevel, PartnerCategory } from '../../constants/types';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../constants/theme';
import { useColors, useTheme } from '../../constants/ThemeContext';
import { recordEngagement } from '../../utils/rateApp';

const CALC_STORAGE_KEY = 'calc_input_v1';

const defaultInput: PointsInput = {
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

const PARTNER_OPTIONS: Array<{ value: PartnerCategory; label: string; pts: number; hint: string }> = [
  {
    value: 'singleOrCitizenPartner',
    label: 'I have no partner, or my partner is an Australian citizen / permanent resident',
    pts: 10,
    hint: 'Published single-applicant / citizen-partner points',
  },
  {
    value: 'skilledPartner',
    label: 'My partner is under 45, has competent English and a suitable skills assessment',
    pts: 10,
    hint: 'Partner must be an applicant for the same visa subclass',
  },
  {
    value: 'competentEnglishPartner',
    label: 'My partner has competent English',
    pts: 5,
    hint: 'Partner is an applicant, without the skilled-partner criteria above',
  },
  {
    value: 'partnerNoPoints',
    label: 'My partner meets none of these',
    pts: 0,
    hint: 'No partner points',
  },
];



function SegmentControl<T extends string>({
  options, value, onChange, labels,
}: { options: T[]; value: T; onChange: (v: T) => void; labels?: string[] }) {
  const Colors = useColors();
  return (
    <View style={[seg.container, { backgroundColor: Colors.surfaceRaised }]}>
      {options.map((opt, i) => (
        <TouchableOpacity
          key={opt}
          style={[seg.btn, value === opt && { backgroundColor: `${Colors.secondary}18` }]}
          onPress={() => onChange(opt)}
        >
          <Text style={[seg.text, { color: Colors.textSecondary }, value === opt && { color: Colors.secondary, fontWeight: FontWeight.semiBold }]}>
            {labels ? labels[i] : opt}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function StepperRow({
  label, value, onChange, min = 0, max = 20, hint,
}: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; hint?: string }) {
  const Colors = useColors();
  return (
    <View style={[styles.row, { borderTopColor: Colors.divider }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowLabel, {color: Colors.textPrimary}]}>{label}</Text>
        {hint ? <Text style={[styles.rowHint, {color: Colors.textSecondary}]}>{hint}</Text> : null}
      </View>
      <View style={styles.stepper}>
        <TouchableOpacity
          onPress={() => onChange(Math.max(min, value - 1))}
          style={[styles.stepBtn, { borderColor: Colors.border }, value <= min && styles.stepBtnDisabled]}
        >
          <Ionicons name="remove" size={16} color={value <= min ? Colors.textMuted : Colors.secondary} />
        </TouchableOpacity>
        <Text style={[styles.stepValue, {color: Colors.textPrimary}]}>{value}</Text>
        <TouchableOpacity
          onPress={() => onChange(Math.min(max, value + 1))}
          style={[styles.stepBtn, { borderColor: Colors.border }, value >= max && styles.stepBtnDisabled]}
        >
          <Ionicons name="add" size={16} color={value >= max ? Colors.textMuted : Colors.secondary} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

function SwitchRow({ label, value, onChange, pts }: { label: string; value: boolean; onChange: (v: boolean) => void; pts?: number }) {
  const Colors = useColors();
  return (
    <View style={[styles.row, { borderTopColor: Colors.divider }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowLabel, {color: Colors.textPrimary}]}>{label}</Text>
        {pts !== undefined && <Text style={[styles.rowHint, {color: Colors.textSecondary}]}>+{pts} points when enabled</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: Colors.border, true: Colors.secondary + '50' }}
        thumbColor={value ? Colors.secondary : Colors.textMuted}
      />
    </View>
  );
}

function ScoreRing({ score, eligible }: { score: number; eligible: boolean }) {
  const Colors = useColors();
  const { isDark } = useTheme();
  const pct = Math.min(score / 100, 1);
  const color = eligible ? Colors.success : score >= 50 ? Colors.warning : Colors.error;

  return (
    <View style={ring.container}>
      <LinearGradient
        colors={isDark ? (eligible ? ['#003D2A', '#001224'] : ['#2A0B14', '#001224']) : [Colors.surface, Colors.surface]}
        style={[ring.bg, { borderColor: Colors.border }]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      >
        {/* Glow orb */}
        <View style={[ring.glow, { backgroundColor: color + '20' }]} />

        <View style={ring.inner}>
          <Text style={[ring.label, {color: Colors.textPrimary}]}>Your Score</Text>
          <Text style={[ring.score, { color }]}>{score}</Text>
          <Text style={[ring.pts, {color: Colors.textPrimary}]}>points</Text>
          <View style={[ring.badge, { backgroundColor: color + '20', borderColor: color + '40' }]}>
            <Text style={[ring.badgeText, { color }]}>
              {eligible ? '✓ Meets the 65-point minimum score' : `${65 - score} points below 65 on the factors counted so far`}
            </Text>
          </View>
          <Text style={[ring.barLabel, { color: Colors.textSecondary, textAlign: 'center', marginTop: 6, paddingHorizontal: 12 }]}>
            An estimate from the figures you entered — not an eligibility assessment. Invitations depend on ranking and other criteria.
          </Text>
        </View>

        {/* Progress bar */}
        <View style={[ring.barTrack, { backgroundColor: Colors.divider }]}>
          <View style={[ring.barFill, { width: `${pct * 100}%` as any, backgroundColor: color }]} />
        </View>
        <View style={ring.barLabels}>
          <Text style={[ring.barLabel, {color: Colors.textPrimary}]}>0</Text>
          <Text style={[ring.barLabel, { color }]}>65 min</Text>
          <Text style={[ring.barLabel, {color: Colors.textPrimary}]}>100+</Text>
        </View>
      </LinearGradient>
    </View>
  );
}

// ─── Calculator screen ───────────────────────────────────────────────────────

export default function CalculatorScreen() {
  const Colors = useColors();
  const params = useLocalSearchParams<{ anzsco?: string; visaSubclass?: string }>();
  const router = useRouter();
  const prefilledAnzsco = typeof params.anzsco === 'string' ? params.anzsco : undefined;
  const [input, setInput] = useState<PointsInput>(defaultInput);
  const [showPaywall, setShowPaywall] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const breakdown = calculatePoints(input);
  const shareCardRef = useRef<View>(null);

  const handleShareCard = async () => {
    recordEngagement('calculator_share_card');
    const shared = await captureAndShareCard(shareCardRef, DEFAULT_SHARE_MESSAGE);
    if (!shared) {
      // Web / unsupported platform (or capture failed) — fall back to the
      // existing text-only share so the button never dead-ends.
      await sharePointsCard({ total: breakdown.total, eligibleThreshold: 65 });
    }
  };

  // Load profile and usage on mount
  useEffect(() => {
    (async () => {
      const p = await getProfile();
      setProfile(p);
      const rem = getRemainingUses('calculator', p);
      setRemaining(rem);
    })();

    AsyncStorage.getItem(CALC_STORAGE_KEY).then((json) => {
      if (json) {
        try { setInput((p) => migrateLegacyPointsInput(JSON.parse(json), p)); } catch {}
      } else {
        // No stored input yet — persist defaults so Today can render a first score.
        AsyncStorage.setItem(CALC_STORAGE_KEY, JSON.stringify(defaultInput)).catch(() => {});
      }
    });
  }, []);

  // Arriving from an occupation detail's "Calculate Points for ANZSCO ..."
  // quick action — pre-select the visa subclass the user was looking at.
  useEffect(() => {
    const visa = params.visaSubclass;
    if (visa === '189' || visa === '190' || visa === '491') {
      setInput((p) => ({ ...p, visaSubclass: visa }));
    }
  }, [params.visaSubclass]);

  // Persist input whenever it changes
  useEffect(() => {
    AsyncStorage.setItem(CALC_STORAGE_KEY, JSON.stringify(input));
  }, [input]);

  const set = (patch: Partial<PointsInput>) => setInput((p) => ({ ...p, ...patch }));

  const handleShowResults = async () => {
    if (!profile) return;

    // Check if user has exceeded limit
    if (hasExceededLimit('calculator', profile)) {
      setShowPaywall(true);
      return;
    }

    // Increment usage for free users
    const updated = incrementUsage('calculator', profile);
    setProfile(updated);
    await saveProfile(updated);
    const rem = getRemainingUses('calculator', updated);
    setRemaining(rem);
    recordEngagement('calculator_result');

    // Scroll to breakdown (you could use a ref here if needed)
    Alert.alert('Score calculated', `Your visa points: ${breakdown.total}`);
  };

  const BREAKDOWN_ITEMS = [
    { label: 'Age', pts: breakdown.age, icon: 'person-outline' },
    { label: 'English', pts: breakdown.english, icon: 'chatbubble-ellipses-outline' },
    { label: 'AU Work', pts: breakdown.australianWork, icon: 'briefcase-outline' },
    { label: 'Overseas Work', pts: breakdown.overseasWork, icon: 'globe-outline' },
    ...(breakdown.employmentCapAdjustment < 0
      ? [{ label: 'Employment Cap (20 max combined)', pts: breakdown.employmentCapAdjustment, icon: 'alert-circle-outline' }]
      : []),
    { label: 'Qualification', pts: breakdown.education, icon: 'school-outline' },
    { label: 'Specialist Education', pts: breakdown.specialistEducation, icon: 'ribbon-outline' },
    { label: 'Partner', pts: breakdown.partner, icon: 'heart-outline' },
    { label: 'State Nomination', pts: breakdown.stateNomination, icon: 'location-outline' },
    { label: 'Professional Year', pts: breakdown.professionalYear, icon: 'briefcase-outline' },
    { label: 'NAATI CCL', pts: breakdown.communityLanguage, icon: 'language-outline' },
    { label: 'AU Study', pts: breakdown.australianStudy, icon: 'library-outline' },
    { label: 'Regional Study', pts: breakdown.regionalStudy, icon: 'map-outline' },
  ];

  return (
    <>
    <ScrollView
      style={[styles.container, { backgroundColor: Colors.background }]}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 100, paddingTop: Platform.OS === 'ios' ? 110 : 96 }}
    >
      {/* Persistent estimate banner — always visible, before and after a
          result. Since 2.6.0.x the calculator counts every factor in the
          published points table (education, specialist education and
          partner/single-applicant points included); the total remains an
          estimate against that table, not an eligibility assessment. */}
      <View style={[styles.prefillBanner, { backgroundColor: `${Colors.warning}14`, borderColor: `${Colors.warning}40`, alignItems: 'flex-start' }]}>
        <Ionicons name="alert-circle-outline" size={14} color={Colors.warning} style={{ marginTop: 1 }} />
        <Text style={[styles.prefillBannerText, { color: Colors.warning, flex: 1 }]}>
          This calculator counts every factor in the published points table — including education, specialist education and partner/single-applicant points. Your total is an estimate from the figures you entered, not an eligibility assessment.
        </Text>
      </View>

      {prefilledAnzsco && (
        <View style={[styles.prefillBanner, { backgroundColor: `${Colors.secondary}14`, borderColor: `${Colors.secondary}40` }]}>
          <Ionicons name="pricetag-outline" size={14} color={Colors.secondary} />
          <Text style={[styles.prefillBannerText, { color: Colors.secondary }]}>
            Calculating points for ANZSCO {prefilledAnzsco}
          </Text>
        </View>
      )}

      {/* Remaining Uses Badge */}
      {profile && remaining !== null && !profile.isPremium && (
        <UsageMeter
          feature="calculator"
          remaining={remaining}
          onUpgradePress={() => setShowPaywall(true)}
          isPremium={profile.isPremium}
        />
      )}

      <ScoreRing score={breakdown.total} eligible={breakdown.likelyEligible} />

      {/* Prominent "Share Result" action — generates a branded snapshot card
          (off-screen) and launches the native share sheet. */}
      <TouchableOpacity
        onPress={handleShareCard}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Share your result as an image"
        style={[styles.shareResultBtn, { backgroundColor: Colors.secondary, shadowColor: Colors.secondary }]}
      >
        <Ionicons name="share-social" size={18} color={Colors.primaryDark} />
        <Text style={[styles.shareResultBtnText, { color: Colors.primaryDark }]}>Share Result</Text>
      </TouchableOpacity>

      {/* Personalised step-by-step pathway for this user's visa subclass +
          occupation (if known from the prefilled ANZSCO param). Routes into
          the existing /visa-journey screen so there's no logic duplication —
          it already customises the skills-assessment step per assessing
          authority when an ANZSCO is supplied. */}
      <TouchableOpacity
        onPress={() => {
          router.push({
            pathname: '/visa-journey',
            params: {
              visa: input.visaSubclass,
              ...(prefilledAnzsco ? { anzsco: prefilledAnzsco } : {}),
            },
          } as any);
        }}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="View my step-by-step visa journey"
        style={[styles.journeyBtn, { backgroundColor: Colors.surface, borderColor: Colors.accent }]}
      >
        <Ionicons name="map-outline" size={18} color={Colors.accent} />
        <Text style={[styles.journeyBtnText, { color: Colors.accent }]}>
          View My Step-by-Step Visa {input.visaSubclass} Journey
        </Text>
        <Ionicons name="chevron-forward" size={16} color={Colors.accent} />
      </TouchableOpacity>

      {/* Off-screen snapshot card used for the share flow above (invisible). */}
      <ShareCardHost
        ref={shareCardRef}
        appVersion={Constants.expoConfig?.version}
        data={{
          kind: 'points',
          visaSubclass: input.visaSubclass,
          total: breakdown.total,
          eligible: breakdown.likelyEligible,
          threshold: 65,
        }}
      />

      {/* Visa Type */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="card-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Visa Subclass</Text>
        </View>
        <SegmentControl<VisaSubclass>
          options={['189', '190', '491']}
          labels={['189 — Independent', '190 — Nominated', '491 — Regional']}
          value={input.visaSubclass}
          onChange={(v) => set({ visaSubclass: v })}
        />
      </View>

      {/* Age */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="person-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Age</Text>
          <View style={styles.cardBadge}>
            <Text style={[styles.cardBadgeText, {color: Colors.textPrimary}]}>{breakdown.age} pts</Text>
          </View>
        </View>
        <StepperRow
          label="Your age"
          value={input.age}
          onChange={(v) => set({ age: v })}
          min={18}
          max={60}
          hint="Best score: 25–32 (30 pts)"
        />
      </View>

      {/* English */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="chatbubble-ellipses-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>English Proficiency</Text>
          <View style={styles.cardBadge}>
            <Text style={[styles.cardBadgeText, {color: Colors.textPrimary}]}>{breakdown.english} pts</Text>
          </View>
        </View>
        <SegmentControl<EnglishLevel>
          options={['competent', 'proficient', 'superior']}
          labels={['Competent\n0 pts', 'Proficient\n10 pts', 'Superior\n20 pts']}
          value={input.englishLevel}
          onChange={(v) => set({ englishLevel: v })}
        />
      </View>

      {/* Qualifications */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="school-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Highest Qualification</Text>
          <View style={styles.cardBadge}>
            <Text style={[styles.cardBadgeText, {color: Colors.textPrimary}]}>{breakdown.education} pts</Text>
          </View>
        </View>
        <SegmentControl<QualificationLevel>
          options={['none', 'diplomaOrTrade', 'bachelorOrMaster', 'doctorate']}
          labels={['None\n0 pts', 'Diploma / Trade\n10 pts', 'Bachelor / Master\n15 pts', 'Doctorate\n20 pts']}
          value={input.qualification}
          onChange={(v) => set({ qualification: v })}
        />
        <Text style={[styles.rowHint, { marginTop: Spacing.sm, color: Colors.textSecondary }]}>
          Only your highest qualification counts. "Diploma / Trade" also covers an award your assessing authority recognises as suitable for your occupation.
        </Text>
        <SwitchRow
          label="Specialist education — Australian research Masters or PhD in a STEM/ICT field"
          value={input.hasSpecialistEducation}
          onChange={(v) => set({ hasSpecialistEducation: v })}
          pts={10}
        />
      </View>

      {/* Work Experience */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="briefcase-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Work Experience</Text>
          <View style={styles.cardBadge}>
            <Text style={[styles.cardBadgeText, {color: Colors.textPrimary}]}>{breakdown.australianWork + breakdown.overseasWork} pts</Text>
          </View>
        </View>
        <StepperRow
          label="Australian work"
          value={input.australianWorkYears}
          onChange={(v) => set({ australianWorkYears: v })}
          max={10}
          hint={`${breakdown.australianWork} pts`}
        />
        <StepperRow
          label="Overseas work"
          value={input.overseasWorkYears}
          onChange={(v) => set({ overseasWorkYears: v })}
          max={10}
          hint={`${breakdown.overseasWork} pts`}
        />
      </View>

      {/* Partner — exactly one published category can apply */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="heart-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Partner Points</Text>
          <View style={styles.cardBadge}>
            <Text style={[styles.cardBadgeText, {color: Colors.textPrimary}]}>{breakdown.partner} pts</Text>
          </View>
        </View>
        {PARTNER_OPTIONS.map((opt) => {
          const selected = input.partnerCategory === opt.value;
          return (
            <TouchableOpacity
              key={opt.value}
              onPress={() => set({ partnerCategory: opt.value })}
              style={[styles.row, { borderTopColor: Colors.divider }]}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
            >
              <Ionicons
                name={selected ? 'radio-button-on' : 'radio-button-off'}
                size={18}
                color={selected ? Colors.secondary : Colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, {color: Colors.textPrimary}]}>{opt.label}</Text>
                <Text style={[styles.rowHint, {color: Colors.textSecondary}]}>{opt.hint}</Text>
              </View>
              <Text style={[styles.rowLabel, { color: selected ? Colors.secondary : Colors.textMuted, fontWeight: FontWeight.bold }]}>
                +{opt.pts}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Bonus Points */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="star-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Bonus Points</Text>
        </View>
        {input.visaSubclass !== '189' && (
          <View style={[styles.row, { borderTopColor: Colors.divider }]}>
            <Ionicons name="checkmark-circle" size={18} color={Colors.success} style={{ marginRight: 8 }} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowLabel, { color: Colors.textPrimary }]}>State/Territory Nomination</Text>
              <Text style={[styles.rowHint, { color: Colors.textSecondary }]}>
                Includes +{input.visaSubclass === '491' ? 15 : 5} points for {input.visaSubclass} nomination
              </Text>
            </View>
          </View>
        )}
        <SwitchRow
          label="Professional Year"
          value={input.hasProfessionalYear}
          onChange={(v) => set({ hasProfessionalYear: v })}
          pts={5}
        />
        <SwitchRow
          label="NAATI CCL — Credentialled Community Language"
          value={input.hasNaati}
          onChange={(v) => set({ hasNaati: v })}
          pts={5}
        />
        <SwitchRow
          label="Australian Study Requirement (2+ academic years in Australia)"
          value={input.hasAustralianStudy}
          onChange={(v) => set({ hasAustralianStudy: v })}
          pts={5}
        />
        <SwitchRow
          label="Study in Regional Australia"
          value={input.hasRegionalStudy}
          onChange={(v) => set({ hasRegionalStudy: v })}
          pts={5}
        />
      </View>

      {/* Breakdown */}
      <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="bar-chart-outline" size={18} color={Colors.secondary} />
          <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>Full Breakdown</Text>
        </View>
        {BREAKDOWN_ITEMS.map(({ label, pts, icon }) => (
          <View key={label} style={[styles.breakdownRow, { borderTopColor: Colors.divider }]}>
            <View style={styles.breakdownLeft}>
              <Ionicons name={icon as any} size={16} color={pts > 0 ? Colors.secondary : Colors.textMuted} />
              <Text style={[styles.breakdownLabel, { color: pts > 0 ? Colors.textPrimary : Colors.textSecondary }]}>{label}</Text>
            </View>
            <View style={[styles.breakdownPill, { backgroundColor: Colors.surfaceRaised }, pts > 0 && { backgroundColor: `${Colors.secondary}18` }]}>
              <Text style={[styles.breakdownPts, { color: pts > 0 ? Colors.secondary : Colors.textSecondary }]}>{pts}</Text>
            </View>
          </View>
        ))}
        <View style={[styles.breakdownTotal, { borderTopColor: Colors.border }]}>
          <Text style={[styles.breakdownTotalLabel, {color: Colors.textPrimary}]}>Total Score</Text>
          <Text style={[styles.breakdownTotalNum, { color: breakdown.likelyEligible ? Colors.success : Colors.textPrimary }]}>
            {breakdown.total} pts
          </Text>
        </View>
        <Text style={[styles.rowHint, { marginTop: 8, color: Colors.textSecondary }]}>
          Estimate against the published points table — {POINTS_TABLE_SOURCE}. Not an eligibility assessment.
        </Text>
        <TouchableOpacity
          onPress={() => sharePointsCard({ total: breakdown.total, eligibleThreshold: 65 })}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Share your points score"
          style={{
            marginTop: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingVertical: 12,
            borderRadius: Radius.md,
            backgroundColor: Colors.accent + '22',
            borderWidth: 1,
            borderColor: Colors.accent,
          }}
        >
          <Ionicons name="share-outline" size={18} color={Colors.accent} />
          <Text style={{ color: Colors.accent, fontWeight: FontWeight.semiBold, fontSize: FontSize.sm }}>
            Share your score
          </Text>
        </TouchableOpacity>

        {/* Branded footer — naturally captured by manual screenshots too. */}
        <BrandedFooter compact />
      </View>

      {/* Gap Filler — Points Improvement Tips */}
      {((): React.ReactElement | null => {
        const score = breakdown.total;
        const TARGET_BRACKETS = [65, 70, 75, 80, 85, 90, 95];
        const nextBracket = TARGET_BRACKETS.find((b) => b > score) ?? 100;
        const gap = nextBracket - score;

        const tips: Array<{ label: string; pts: number; available: boolean }> = [
          {
            label: 'NAATI CCL Credential',
            pts: 5,
            available: !input.hasNaati,
          },
          {
            label: 'Professional Year Program',
            pts: 5,
            available: !input.hasProfessionalYear,
          },
          {
            label: 'Superior English (IELTS 8+/PTE 79+)',
            pts: breakdown.english < 20 ? 20 - breakdown.english : 0,
            available: breakdown.english < 20,
          },
          {
            label: 'State Nomination 190 (+5)',
            pts: 5,
            available: input.visaSubclass === '189',
          },
          {
            label: 'State Nomination 491 (+15)',
            pts: 15,
            available: input.visaSubclass === '189',
          },
          {
            label: 'Regional Study Bonus',
            pts: 5,
            available: !input.hasRegionalStudy,
          },
          {
            label: 'Qualification — Bachelor/Master Degree',
            pts: 15 - breakdown.education,
            available: input.qualification === 'none' || input.qualification === 'diplomaOrTrade',
          },
          {
            label: 'Partner Skills Assessment',
            pts: 5,
            available: breakdown.partner === 5,
          },
        ].filter((t) => t.available && t.pts > 0);

        if (tips.length === 0) return null;

        return (
          <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <View style={styles.cardHeader}>
              <Ionicons name="trending-up" size={18} color={Colors.warning} />
              <Text style={[styles.cardTitle, {color: Colors.textPrimary}]}>🏆 Gap Filler — Reach {nextBracket}+ Points</Text>
            </View>
            <Text style={[styles.rowHint, { marginBottom: 12, color: Colors.textSecondary }]}>
              You need {gap} more point{gap === 1 ? '' : 's'} for the next bracket. Here's how:
            </Text>
            {tips.slice(0, 5).map((tip) => (
              <View key={tip.label} style={[styles.gapRow, { borderBottomColor: Colors.divider }]}>
                <View style={styles.gapLeft}>
                  <Ionicons name="add-circle-outline" size={16} color={Colors.success} />
                  <Text style={[styles.gapLabel, {color: Colors.textPrimary}]}>{tip.label}</Text>
                </View>
                <View style={[styles.gapPill, { borderColor: Colors.success + '45', backgroundColor: Colors.successLight }]}>
                  <Text style={[styles.gapPts, {color: Colors.success}]}>+{tip.pts} pts</Text>
                </View>
              </View>
            ))}
            <Text style={[styles.rowHint, { marginTop: 10, textAlign: 'center', fontSize: 11 }]}>
              Ask Aria to explain where points can be added under the published points table 🇦🇺
            </Text>
          </View>
        );
      })()}

    </ScrollView>

    <PaywallModal
      visible={showPaywall}
      onClose={() => setShowPaywall(false)}
      userId={profile?.userId || 'local_user'}
      title="Unlock Unlimited Calculations"
        message="You've used your 3 free calculations for this month. Upgrade to Pro for unlimited access and explore the published points rules without limits."
      feature="calculator"
    />
    </>
  );
}

const ring = StyleSheet.create({
  container: { marginHorizontal: Spacing.lg, marginTop: Spacing.md },
  bg: {
    borderRadius: Radius.xl,
    padding: Spacing.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  glow: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
    top: -60,
    right: -40,
  },
  inner: { alignItems: 'center', paddingVertical: Spacing.md },
  label: { fontSize: FontSize.sm, letterSpacing: 1, textTransform: 'uppercase' },
  score: { fontSize: 80, fontWeight: FontWeight.extraBold, lineHeight: 88, letterSpacing: -2 },
  pts: { fontSize: FontSize.md, marginTop: -4, marginBottom: Spacing.md },
  badge: {
    borderWidth: 1,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.xs,
  },
  badgeText: { fontSize: FontSize.sm, fontWeight: FontWeight.semiBold },
  barTrack: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 2,
    marginTop: Spacing.xl,
    overflow: 'hidden',
  },
  barFill: { height: 4, borderRadius: 2 },
  barLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Spacing.xs },
  barLabel: { fontSize: FontSize.xs },
});

const seg = StyleSheet.create({
  container: {
    flexDirection: 'row',
    borderRadius: Radius.md,
    padding: 3,
    marginTop: Spacing.sm,
    gap: 2,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  btn: {
    flex: 1,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.sm,
    alignItems: 'center',
  },
  text: { fontSize: FontSize.xs, fontWeight: FontWeight.medium, textAlign: 'center', lineHeight: 16 },
});

const styles = StyleSheet.create({
  container: { flex: 1 },

  prefillBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  prefillBannerText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },

  shareResultBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.md,
    paddingVertical: 14,
    borderRadius: Radius.lg,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  shareResultBtnText: { fontSize: FontSize.md, fontWeight: FontWeight.bold },

  journeyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    paddingVertical: 12,
    borderRadius: Radius.lg,
    borderWidth: 1.5,
  },
  journeyBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.semiBold, flexShrink: 1, textAlign: 'center' },

  card: {
    borderRadius: Radius.xl,
    padding: Spacing.lg,
    margin: Spacing.lg,
    marginBottom: 0,
    borderWidth: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  cardTitle: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.bold },
  cardBadge: {
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
  },
  cardBadgeText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.md,
    borderTopWidth: 1,
  },
  rowLabel: { fontSize: FontSize.md },
  rowHint: { fontSize: FontSize.xs, marginTop: 2 },

  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  stepBtnDisabled: { opacity: 0.4 },
  stepValue: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, minWidth: 28, textAlign: 'center' },

  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.xs + 2,
    borderTopWidth: 1,
  },
  breakdownLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  breakdownLabel: { fontSize: FontSize.sm },
  breakdownLabelActive: { },
  breakdownPill: {
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    minWidth: 32,
    alignItems: 'center',
  },
  breakdownPillActive: { },
  breakdownPts: { fontSize: FontSize.sm, fontWeight: FontWeight.semiBold },
  breakdownPtsActive: { },
  breakdownTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: Spacing.md,
    marginTop: Spacing.sm,
    borderTopWidth: 2,
  },
  breakdownTotalLabel: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
  breakdownTotalNum: { fontSize: FontSize.xl, fontWeight: FontWeight.extraBold },
  gapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  gapLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  gapLabel: { fontSize: FontSize.sm, flex: 1 },
  gapPill: {
    borderRadius: Radius.full,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderWidth: 1,
  },
  gapPts: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
});

