/**
 * JourneyChecklist — the 5-step guided checklist, absorbed into My Plan
 * in 2.7.0 (it was the standalone app/journey.tsx screen; the separate
 * route is killed per the design plan §2.4 — content re-homed, not lost).
 *
 * - Duolingo pattern: current step highlighted, past steps checked,
 *   future steps tappable so users can peek ahead.
 * - Progress hero shows overall % complete.
 * - Data: profile drives completeness; each step routes into the
 *   existing screen — no logic duplication.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';

import { useColors } from '../constants/ThemeContext';
import { Spacing, Radius, FontSize, FontWeight, FontFamily } from '../constants/theme';
import { getProfile, saveProfile } from '../utils/storage';
import { UserProfile } from '../constants/types';

type StepKey = 'points' | 'occupation' | 'english' | 'state' | 'documents';

interface Step {
  key: StepKey;
  title: string;
  goal: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: string;
}

const STEPS: Step[] = [
  { key: 'points',      title: 'Points check',      goal: 'Confirm you meet the 65-point threshold.',                icon: 'calculator-outline', route: '/(tabs)/calculator' },
  { key: 'occupation',  title: 'Choose occupation', goal: 'Pick an ANZSCO occupation on the current lists.',         icon: 'briefcase-outline', route: '/occupations' },
  { key: 'english',     title: 'English test',      goal: 'Book / record IELTS, PTE, or an equivalent test score.',  icon: 'language-outline', route: '/(tabs)/english-tests' },
  { key: 'state',       title: 'State program',     goal: 'Follow at least one state or territory nomination program.', icon: 'flag-outline', route: '/(tabs)/states' },
  { key: 'documents',   title: 'Documents ready',   goal: 'Have skills assessment result + identity docs on file.',  icon: 'documents-outline', route: '/(tabs)/skill-assessment' },
];

function computeStatus(profile: UserProfile | null): Record<StepKey, boolean> {
  if (!profile) return { points: false, occupation: false, english: false, state: false, documents: false };
  const manual = profile.journeyManualComplete || {};
  return {
    // Points is done if the calc storage has been touched (Home reads it too).
    points: !!manual.points || !!profile.anzscoCode || !!profile.subscribedOccupation,
    occupation: !!manual.occupation || !!(profile.anzscoCode && profile.anzscoCode.length >= 4),
    // English + Documents are user-driven: the user marks them done here.
    english: !!manual.english,
    state:
      !!manual.state ||
      (Array.isArray(profile.subscribedStates) && profile.subscribedStates.length > 0) ||
      (Array.isArray(profile.pinnedStates) && profile.pinnedStates.length > 0),
    documents:
      !!manual.documents ||
      (Array.isArray(profile.journeyEntries) && profile.journeyEntries.some((e) => e.currentStage >= 1)),
  };
}

export default function JourneyChecklist() {
  const Colors = useColors();
  const router = useRouter();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const styles = useMemo(() => makeStyles(Colors), [Colors]);

  const load = useCallback(async () => {
    try {
      const p = await getProfile();
      setProfile(p);
    } catch {}
  }, []);

  const toggleStepDone = useCallback(async (key: StepKey) => {
    if (!profile) return;
    const nextManual: Record<string, boolean> = {
      ...(profile.journeyManualComplete || {}),
      [key]: !((profile.journeyManualComplete || {})[key]),
    };
    setProfile({ ...profile, journeyManualComplete: nextManual });
    try { await saveProfile({ journeyManualComplete: nextManual }); } catch {}
  }, [profile]);

  useEffect(() => { void load(); }, [load]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const status = useMemo(() => computeStatus(profile), [profile]);
  const completed = Object.values(status).filter(Boolean).length;
  const pct = Math.round((completed / STEPS.length) * 100);
  const nextStepKey = STEPS.find((s) => !status[s.key])?.key ?? STEPS[STEPS.length - 1].key;

  return (
    <View>
      {/* Progress hero */}
      <LinearGradient
        colors={[Colors.primaryDark, Colors.primary]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.heroLabel}>Your progress</Text>
          <Text style={styles.heroNumber}>{pct}%</Text>
          <Text style={styles.heroSub}>{completed} of {STEPS.length} steps complete</Text>
        </View>
        <View style={styles.heroRingWrap}>
          <View style={[styles.heroRingTrack, { borderColor: 'rgba(255,255,255,0.15)' }]} />
          <View
            style={[
              styles.heroRingTrack,
              {
                borderColor: 'transparent',
                borderTopColor: Colors.secondary,
                borderRightColor: pct >= 25 ? Colors.secondary : 'transparent',
                borderBottomColor: pct >= 50 ? Colors.secondary : 'transparent',
                borderLeftColor: pct >= 75 ? Colors.secondary : 'transparent',
                transform: [{ rotate: '-45deg' }],
              },
            ]}
          />
          <Text style={styles.heroRingText}>{completed}/{STEPS.length}</Text>
        </View>
      </LinearGradient>

      {/* Steps — rendered with the step-path motif: numbered nodes on a
          connecting line, the recurring graphic device of Direction 1. */}
      <View style={{ marginTop: Spacing.lg }}>
        {STEPS.map((step, index) => {
          const done = status[step.key];
          const isNext = step.key === nextStepKey && !done;
          return (
            <View key={step.key} style={styles.stepRow}>
              <View style={styles.rail}>
                <View
                  style={[
                    styles.node,
                    { borderColor: Colors.border, backgroundColor: Colors.surface },
                    done && { backgroundColor: Colors.success, borderColor: Colors.success },
                    isNext && { borderColor: Colors.secondary, backgroundColor: Colors.primary },
                  ]}
                >
                  {done ? (
                    <Ionicons name="checkmark" size={15} color={Colors.white} />
                  ) : (
                    <Text style={[styles.nodeText, { color: isNext ? Colors.secondary : Colors.textSecondary }]}>
                      {index + 1}
                    </Text>
                  )}
                </View>
                {index < STEPS.length - 1 && (
                  <View style={[styles.railLine, { backgroundColor: done ? Colors.success : Colors.border }]} />
                )}
              </View>
              <TouchableOpacity
                style={[
                  styles.stepCard,
                  isNext && { borderColor: Colors.secondary },
                ]}
                onPress={() => router.push(step.route as any)}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={`${step.title}: ${done ? 'done' : (isNext ? 'next' : 'not started')}`}
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.stepTitleRow}>
                    <Ionicons name={step.icon} size={17} color={done ? Colors.success : (isNext ? Colors.accent : Colors.textSecondary)} />
                    <Text style={styles.stepTitle}>{step.title}</Text>
                    {isNext && (
                      <View style={[styles.nextPill, { backgroundColor: Colors.infoLight, borderColor: Colors.accent }]}>
                        <Text style={[styles.nextPillText, { color: Colors.accent }]}>NEXT</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.stepGoal}>{step.goal}</Text>
                </View>
                <TouchableOpacity
                  onPress={(ev) => { ev.stopPropagation?.(); void toggleStepDone(step.key); }}
                  accessibilityRole="button"
                  accessibilityLabel={done ? `Mark ${step.title} as not done` : `Mark ${step.title} as done`}
                  style={[
                    styles.markPill,
                    { borderColor: Colors.border, backgroundColor: Colors.background },
                    done && { backgroundColor: Colors.success + '22', borderColor: Colors.success },
                  ]}
                >
                  <Ionicons
                    name={done ? 'checkmark' : 'ellipse-outline'}
                    size={14}
                    color={done ? Colors.success : Colors.textSecondary}
                  />
                  <Text style={[styles.markPillText, { color: done ? Colors.success : Colors.textSecondary }]}>
                    {done ? 'Done' : 'Mark done'}
                  </Text>
                </TouchableOpacity>
                <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>
          );
        })}
      </View>

      <Text style={styles.foot}>
        Progress reflects the data saved on this device. Nothing here is legal advice — for formal guidance consult a MARA-registered migration agent.
      </Text>
    </View>
  );
}

function makeStyles(Colors: ReturnType<typeof useColors>) {
  return StyleSheet.create({
    hero: {
      flexDirection: 'row', alignItems: 'center',
      borderRadius: Radius.lg, padding: Spacing.lg,
    },
    heroLabel: { color: 'rgba(255,255,255,0.7)', fontSize: FontSize.xs, textTransform: 'uppercase', letterSpacing: 1, fontFamily: FontFamily.semiBold },
    heroNumber: { color: '#FFFFFF', fontSize: FontSize.display, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold, marginTop: 4 },
    heroSub: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.sm, fontFamily: FontFamily.regular, marginTop: 2 },
    heroRingWrap: { width: 84, height: 84, alignItems: 'center', justifyContent: 'center' },
    heroRingTrack: { position: 'absolute', width: 84, height: 84, borderRadius: 42, borderWidth: 8 },
    heroRingText: { color: '#FFFFFF', fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
    stepRow: { flexDirection: 'row', gap: Spacing.md },
    rail: { width: 36, alignItems: 'center' },
    node: {
      width: 32, height: 32, borderRadius: 16,
      borderWidth: 2,
      alignItems: 'center', justifyContent: 'center',
      zIndex: 1,
    },
    nodeText: { fontSize: FontSize.sm, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
    railLine: { width: 2, flex: 1, marginTop: 2, marginBottom: 2 },
    stepCard: {
      flex: 1,
      flexDirection: 'row', alignItems: 'center',
      backgroundColor: Colors.surface,
      borderColor: Colors.border, borderWidth: 1,
      borderRadius: Radius.lg,
      padding: Spacing.md,
      marginBottom: Spacing.sm,
      gap: Spacing.sm,
    },
    stepTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    stepTitle: { color: Colors.textPrimary, fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
    stepGoal: { color: Colors.textSecondary, fontSize: FontSize.sm, fontFamily: FontFamily.regular, marginTop: 4 },
    nextPill: {
      borderWidth: 1,
      borderRadius: Radius.full, paddingHorizontal: 8, paddingVertical: 2,
    },
    nextPillText: { fontSize: 10, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold, letterSpacing: 0.5 },
    markPill: {
      flexDirection: 'row', alignItems: 'center', gap: 4,
      paddingHorizontal: 10, paddingVertical: 6,
      borderRadius: Radius.full,
      borderWidth: 1,
    },
    markPillText: { fontSize: 11, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, letterSpacing: 0.3 },
    foot: { color: Colors.textMuted, fontSize: FontSize.xs, fontFamily: FontFamily.regular, textAlign: 'center', lineHeight: 16, marginTop: Spacing.sm },
  });
}
