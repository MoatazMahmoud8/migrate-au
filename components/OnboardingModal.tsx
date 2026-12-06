/**
 * OnboardingModal — intake-lite (2.7.0 rebuild, design plan §2.6).
 *
 * Was: three marketing slides that wrote nothing. Now: three questions
 * that write the profile the rest of the app personalises from —
 *   Q1 occupation  → profile.anzscoCode + subscribedOccupation
 *   Q2 target states → profile.pinnedStates
 *   Q3 English status → profile.englishScore (+ journey "english" step
 *      marked done when a test level is chosen)
 * — then a step-map preview of the user's pathway, then Start.
 * Every question is skippable; Skip (top-right) exits without saving
 * (the parent marks onboarding complete either way, as before).
 */
import React, { useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Spacing, Radius, FontSize, FontWeight, FontFamily } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import { SKILLED_OCCUPATIONS, STATE_CODES, StateCode } from '../constants/skilledOccupations';
import { getProfile, saveProfile } from '../utils/storage';
import { tap as hapticTap } from '../utils/haptics';

interface Props {
  visible: boolean;
  onClose: () => void;
}

const ENGLISH_OPTIONS = [
  { id: 'none', label: 'Not tested yet', desc: 'No English test booked or taken' },
  { id: 'competent', label: 'Competent', desc: 'IELTS 6.0 · PTE 50 · or equivalent' },
  { id: 'proficient', label: 'Proficient', desc: 'IELTS 7.0 · PTE 65 · or equivalent' },
  { id: 'superior', label: 'Superior', desc: 'IELTS 8.0 · PTE 79 · or equivalent' },
] as const;

const PATHWAY_STEPS = ['Points check', 'Choose occupation', 'English test', 'State program', 'Documents ready'];

export default function OnboardingModal({ visible, onClose }: Props) {
  const Colors = useColors();
  const [page, setPage] = useState(0);
  const [occQuery, setOccQuery] = useState('');
  const [occupation, setOccupation] = useState<{ anzsco: string; name: string } | null>(null);
  const [states, setStates] = useState<StateCode[]>([]);
  const [english, setEnglish] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const occResults = useMemo(() => {
    const q = occQuery.trim().toLowerCase();
    const pool = q
      ? SKILLED_OCCUPATIONS.filter(
          (o) => o.name.toLowerCase().includes(q) || o.anzsco.startsWith(q),
        )
      : SKILLED_OCCUPATIONS;
    return pool.slice(0, 8);
  }, [occQuery]);

  const toggleState = (code: StateCode) => {
    hapticTap();
    setStates((prev) =>
      prev.includes(code) ? prev.filter((s) => s !== code) : prev.length >= 3 ? prev : [...prev, code],
    );
  };

  const finish = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const p = await getProfile();
      const manual = { ...(p.journeyManualComplete || {}) };
      if (english && english !== 'none') manual.english = true;
      if (occupation) manual.occupation = true;
      if (states.length > 0) manual.state = true;
      await saveProfile({
        ...(occupation
          ? { anzscoCode: occupation.anzsco, subscribedOccupation: occupation.name }
          : {}),
        ...(states.length > 0 ? { pinnedStates: states } : {}),
        ...(english ? { englishScore: english } : {}),
        journeyManualComplete: manual,
      });
    } catch {}
    setSaving(false);
    onClose();
  };

  const pages = 5; // welcome, Q1, Q2, Q3, preview
  const next = () => {
    hapticTap();
    if (page < pages - 1) setPage(page + 1);
    else void finish();
  };
  const back = () => {
    if (page > 0) setPage(page - 1);
  };

  return (
    <Modal visible={visible} animationType="fade" transparent={false}>
      <View style={[styles.container, { backgroundColor: Colors.background }]}>
        <TouchableOpacity style={styles.skipBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Skip onboarding">
          <Text style={[styles.skipText, { color: Colors.textPrimary }]}>Skip</Text>
        </TouchableOpacity>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pageWrap} keyboardShouldPersistTaps="handled">
          {page === 0 && (
            <View style={styles.centerBlock}>
              <LinearGradient colors={[`${Colors.secondary}30`, `${Colors.secondary}05`]} style={styles.iconWrap}>
                <Ionicons name="compass-outline" size={64} color={Colors.secondary} />
              </LinearGradient>
              <Text style={[styles.title, { color: Colors.textPrimary }]}>Welcome to MigrateAU</Text>
              <Text style={[styles.desc, { color: Colors.textSecondary }]}>
                Three quick questions — under a minute — and the app builds your personal pathway: your occupation, your states, your next step. Everything comes from official published sources.
              </Text>
            </View>
          )}

          {page === 1 && (
            <View>
              <Text style={[styles.qLabel, { color: Colors.accent }]}>Question 1 of 3</Text>
              <Text style={[styles.qTitle, { color: Colors.textPrimary }]}>What's your occupation?</Text>
              <Text style={[styles.qSub, { color: Colors.textSecondary }]}>
                We match invitation rounds, state programs and fees to it. You can change it any time.
              </Text>
              <View style={[styles.searchWrap, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                <Ionicons name="search" size={17} color={Colors.textMuted} />
                <TextInput
                  value={occQuery}
                  onChangeText={setOccQuery}
                  placeholder="Search occupation or ANZSCO code"
                  placeholderTextColor={Colors.textMuted}
                  style={[styles.searchInput, { color: Colors.textPrimary }]}
                  accessibilityLabel="Search your occupation"
                />
              </View>
              {occResults.map((o) => {
                const selected = occupation?.anzsco === o.anzsco;
                return (
                  <TouchableOpacity
                    key={o.anzsco}
                    style={[
                      styles.optionRow,
                      { backgroundColor: Colors.surface, borderColor: Colors.border },
                      selected && { borderColor: Colors.secondary, backgroundColor: `${Colors.secondary}10` },
                    ]}
                    onPress={() => { hapticTap(); setOccupation({ anzsco: o.anzsco, name: o.name }); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${o.name}, ANZSCO ${o.anzsco}`}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.optionTitle, { color: Colors.textPrimary }]}>{o.name}</Text>
                      <Text style={[styles.optionSub, { color: Colors.textMuted }]}>ANZSCO {o.anzsco}</Text>
                    </View>
                    {selected && <Ionicons name="checkmark-circle" size={20} color={Colors.secondary} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {page === 2 && (
            <View>
              <Text style={[styles.qLabel, { color: Colors.accent }]}>Question 2 of 3</Text>
              <Text style={[styles.qTitle, { color: Colors.textPrimary }]}>Which states are you considering?</Text>
              <Text style={[styles.qSub, { color: Colors.textSecondary }]}>
                Pick up to 3. We'll watch their nomination programs for changes.
              </Text>
              <View style={styles.chipWrap}>
                {STATE_CODES.map((code) => {
                  const selected = states.includes(code);
                  return (
                    <TouchableOpacity
                      key={code}
                      style={[
                        styles.chip,
                        { backgroundColor: Colors.surface, borderColor: Colors.border },
                        selected && { backgroundColor: Colors.primary, borderColor: Colors.primary },
                      ]}
                      onPress={() => toggleState(code)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`State ${code}`}
                    >
                      <Text style={[styles.chipText, { color: selected ? Colors.white : Colors.textPrimary }]}>{code}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {states.length >= 3 && (
                <Text style={[styles.qSub, { color: Colors.textMuted, marginTop: Spacing.sm }]}>
                  That's 3 — the maximum for now. You can change them later in States.
                </Text>
              )}
            </View>
          )}

          {page === 3 && (
            <View>
              <Text style={[styles.qLabel, { color: Colors.accent }]}>Question 3 of 3</Text>
              <Text style={[styles.qTitle, { color: Colors.textPrimary }]}>Where are you with English?</Text>
              <Text style={[styles.qSub, { color: Colors.textSecondary }]}>
                Your level changes your points. Pick the closest match.
              </Text>
              {ENGLISH_OPTIONS.map((opt) => {
                const selected = english === opt.id;
                return (
                  <TouchableOpacity
                    key={opt.id}
                    style={[
                      styles.optionRow,
                      { backgroundColor: Colors.surface, borderColor: Colors.border },
                      selected && { borderColor: Colors.secondary, backgroundColor: `${Colors.secondary}10` },
                    ]}
                    onPress={() => { hapticTap(); setEnglish(opt.id); }}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${opt.label}. ${opt.desc}`}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.optionTitle, { color: Colors.textPrimary }]}>{opt.label}</Text>
                      <Text style={[styles.optionSub, { color: Colors.textMuted }]}>{opt.desc}</Text>
                    </View>
                    {selected && <Ionicons name="checkmark-circle" size={20} color={Colors.secondary} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {page === 4 && (
            <View>
              <Text style={[styles.qLabel, { color: Colors.accent }]}>Your pathway</Text>
              <Text style={[styles.qTitle, { color: Colors.textPrimary }]}>
                {occupation ? `The road for ${occupation.name}` : 'Your step-by-step pathway'}
              </Text>
              <Text style={[styles.qSub, { color: Colors.textSecondary }]}>
                Five steps, in order. Your checklist, visa steps and alerts live in the My Plan tab.
                {states.length > 0 ? ` Watching: ${states.join(', ')}.` : ''}
              </Text>
              <View style={{ marginTop: Spacing.md }}>
                {PATHWAY_STEPS.map((label, i) => {
                  const done =
                    (i === 1 && !!occupation) ||
                    (i === 2 && !!english && english !== 'none') ||
                    (i === 3 && states.length > 0);
                  return (
                    <View key={label} style={styles.miniStepRow}>
                      <View
                        style={[
                          styles.miniNode,
                          { borderColor: Colors.border, backgroundColor: Colors.surface },
                          done && { backgroundColor: Colors.success, borderColor: Colors.success },
                        ]}
                      >
                        {done ? (
                          <Ionicons name="checkmark" size={13} color={Colors.white} />
                        ) : (
                          <Text style={[styles.miniNodeText, { color: Colors.textSecondary }]}>{i + 1}</Text>
                        )}
                      </View>
                      <Text style={[styles.miniStepLabel, { color: Colors.textPrimary }]}>{label}</Text>
                      {done && <Text style={[styles.miniDone, { color: Colors.success }]}>Set up</Text>}
                    </View>
                  );
                })}
              </View>
              <Text style={[styles.qSub, { color: Colors.textMuted, marginTop: Spacing.md }]}>
                General information from official sources — not migration advice.
              </Text>
            </View>
          )}
        </ScrollView>

        <View style={styles.footer}>
          <View style={styles.dots}>
            {Array.from({ length: pages }).map((_, i) => (
              <View
                key={i}
                style={[
                  styles.dot,
                  { backgroundColor: Colors.divider },
                  i === page && styles.dotActive,
                  i === page && { backgroundColor: Colors.secondary },
                ]}
              />
            ))}
          </View>
          <View style={styles.footerRow}>
            {page > 0 ? (
              <TouchableOpacity onPress={back} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
                <Text style={[styles.backText, { color: Colors.textSecondary }]}>Back</Text>
              </TouchableOpacity>
            ) : (
              <View style={{ width: 64 }} />
            )}
            <TouchableOpacity onPress={next} activeOpacity={0.8} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={page === pages - 1 ? 'Start my plan' : 'Next'}>
              <LinearGradient
                colors={[Colors.secondary, '#FFB800']}
                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                style={styles.nextBtn}
              >
                <Text style={[styles.nextText, { color: Colors.primaryDark }]}>
                  {page === 0 ? 'Get started' : page === pages - 1 ? (saving ? 'Saving…' : 'Start my plan') : 'Next'}
                </Text>
                <Ionicons name="arrow-forward" size={16} color={Colors.primaryDark} />
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  skipBtn: {
    position: 'absolute',
    top: 60, right: 24,
    zIndex: 10,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
  },
  skipText: { fontSize: FontSize.sm, fontWeight: '600' },
  pageWrap: {
    paddingHorizontal: Spacing.xl,
    paddingTop: 110,
    paddingBottom: Spacing.xl,
  },
  centerBlock: { alignItems: 'center', paddingTop: 40 },
  iconWrap: {
    width: 140, height: 140,
    borderRadius: 70,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xxl,
  },
  title: {
    fontSize: FontSize.xxl,
    fontWeight: FontWeight.extraBold,
    textAlign: 'center',
    marginBottom: Spacing.md,
    letterSpacing: -0.5,
  },
  desc: {
    fontSize: FontSize.md,
    textAlign: 'center',
    lineHeight: 24,
    maxWidth: 340,
  },
  qLabel: {
    fontSize: FontSize.xs,
    letterSpacing: 1,
    textTransform: 'uppercase',
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
    marginBottom: Spacing.xs,
  },
  qTitle: {
    fontSize: FontSize.xxl,
    fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold,
    letterSpacing: -0.5,
    marginBottom: Spacing.sm,
  },
  qSub: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.regular,
    lineHeight: 20,
    marginBottom: Spacing.lg,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    marginBottom: Spacing.md,
  },
  searchInput: { flex: 1, fontSize: FontSize.md, fontFamily: FontFamily.regular, paddingVertical: 2 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    marginBottom: Spacing.sm,
  },
  optionTitle: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  optionSub: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, marginTop: 2 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chip: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  chipText: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  miniStepRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.sm },
  miniNode: {
    width: 28, height: 28, borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
  },
  miniNodeText: { fontSize: FontSize.sm, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  miniStepLabel: { flex: 1, fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  miniDone: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  footer: {
    paddingHorizontal: Spacing.xl,
    paddingBottom: 50,
    paddingTop: Spacing.lg,
    gap: Spacing.lg,
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  backBtn: { width: 64, alignItems: 'center', paddingVertical: Spacing.md },
  backText: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  dot: {
    width: 8, height: 8,
    borderRadius: 4,
  },
  dotActive: {
    width: 24,
  },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingVertical: 16,
    borderRadius: Radius.full,
  },
  nextText: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
  },
});
