/**
 * SoftPaywallCard — the ONE soft paywall moment (design plan §3 step 4).
 *
 * Two variants, one dismissal memory:
 *  - 'result': shown on the calculator result screen right under the
 *    user's first result. One contextual offer, one CTA, dismissible.
 *    Once dismissed it NEVER appears on the result screen again.
 *  - 'quiet': the same offer as a quiet card inside My Plan — rendered
 *    only after the result-screen offer was dismissed, so the offer
 *    survives without ever nagging as a modal.
 *
 * Never renders for Premium users. The CTA opens the (rebuilt)
 * PaywallModal via the parent's onUpgrade.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Spacing, Radius, FontSize, FontWeight, FontFamily } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import { getProfile } from '../utils/storage';
import { recordEngagement } from '../utils/rateApp';
import { tap as hapticTap } from '../utils/haptics';

export const SOFT_PAYWALL_DISMISSED_KEY = 'amg_soft_paywall_dismissed_v1';

interface Props {
  variant: 'result' | 'quiet';
  /** Occupation name/code for the contextual copy, when known. */
  occupationLabel?: string;
  onUpgrade: () => void;
}

export default function SoftPaywallCard({ variant, occupationLabel, onUpgrade }: Props) {
  const Colors = useColors();
  const [state, setState] = useState<'unknown' | 'show' | 'hide'>('unknown');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [profile, dismissed] = await Promise.all([
          getProfile().catch(() => null),
          AsyncStorage.getItem(SOFT_PAYWALL_DISMISSED_KEY).catch(() => null),
        ]);
        if (cancelled) return;
        if (profile?.isPremium) {
          setState('hide');
          return;
        }
        const wasDismissed = dismissed === '1';
        // result: show only if never dismissed. quiet: show only if dismissed.
        const show = variant === 'result' ? !wasDismissed : wasDismissed;
        setState(show ? 'show' : 'hide');
        if (show) void recordEngagement(`soft_paywall_${variant}_viewed`);
      } catch {
        if (!cancelled) setState('hide');
      }
    })();
    return () => { cancelled = true; };
  }, [variant]);

  if (state !== 'show') return null;

  const handleDismiss = async () => {
    hapticTap();
    setState('hide');
    void recordEngagement('soft_paywall_dismissed');
    try {
      await AsyncStorage.setItem(SOFT_PAYWALL_DISMISSED_KEY, '1');
    } catch {}
  };

  const occ = occupationLabel?.trim();

  if (variant === 'quiet') {
    return (
      <View style={[styles.quietCard, { backgroundColor: Colors.surface, borderColor: Colors.secondary }]}>
        <View style={[styles.iconWrap, { backgroundColor: `${Colors.secondary}18` }]}>
          <Ionicons name="notifications-outline" size={18} color={Colors.secondary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.quietTitle, { color: Colors.textPrimary }]}>Premium is still here when you're ready</Text>
          <Text style={[styles.quietText, { color: Colors.textSecondary }]}>
            Round alerts for your occupation, unlimited watchlist and full alert history.
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => { hapticTap(); onUpgrade(); }}
          accessibilityRole="button"
          accessibilityLabel="See Premium plans"
          hitSlop={8}
        >
          <Text style={[styles.quietCta, { color: Colors.accent }]}>See plans</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.secondary }]}>
      <View style={styles.headRow}>
        <View style={[styles.iconWrap, { backgroundColor: `${Colors.secondary}18` }]}>
          <Ionicons name="notifications-outline" size={18} color={Colors.secondary} />
        </View>
        <Text style={[styles.title, { color: Colors.textPrimary, flex: 1 }]}>
          {occ ? `Rounds for ${occ} are published without warning` : 'Invitation rounds are published without warning'}
        </Text>
        <TouchableOpacity onPress={handleDismiss} hitSlop={10} accessibilityRole="button" accessibilityLabel="Not now">
          <Ionicons name="close" size={18} color={Colors.textMuted} />
        </TouchableOpacity>
      </View>
      <Text style={[styles.text, { color: Colors.textSecondary }]}>
        Get the alert when your round runs — and track this score against the published cutoffs. Your score and its full workings stay free, always.
      </Text>
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.cta, { backgroundColor: Colors.secondary }]}
          onPress={() => { hapticTap(); void recordEngagement('soft_paywall_cta'); onUpgrade(); }}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Start 7-day free trial"
        >
          <Text style={[styles.ctaText, { color: Colors.primaryDark }]}>Start 7-day free trial</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleDismiss}
          style={styles.notNow}
          accessibilityRole="button"
          accessibilityLabel="Not now"
        >
          <Text style={[styles.notNowText, { color: Colors.textMuted }]}>Not now</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderWidth: 1.5,
    padding: Spacing.md,
    marginTop: Spacing.md,
  },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  iconWrap: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, lineHeight: 21 },
  text: { fontSize: FontSize.sm, fontFamily: FontFamily.regular, lineHeight: 19, marginTop: Spacing.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md },
  cta: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.full,
  },
  ctaText: { fontSize: FontSize.sm, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  notNow: { paddingVertical: Spacing.sm, paddingHorizontal: Spacing.xs },
  notNowText: { fontSize: FontSize.sm, fontFamily: FontFamily.medium },
  quietCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
    marginTop: Spacing.lg,
  },
  quietTitle: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  quietText: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, lineHeight: 16, marginTop: 2 },
  quietCta: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
});
