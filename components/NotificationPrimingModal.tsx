import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Spacing, Radius, FontSize, FontWeight } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';

/**
 * Value-first notification priming.
 *
 * Shown AFTER the user has seen what the app does (post-onboarding, or on a
 * later launch if they never decided) and BEFORE any OS permission prompt.
 * The OS dialog is only ever triggered by the "Turn on notifications"
 * button here (or the re-enable action in Profile) — never cold on first
 * launch — so the user knows exactly what they are agreeing to.
 */

const BENEFITS: Array<{ icon: string; text: string }> = [
  { icon: 'scale-outline', text: 'Visa law and policy changes — we check official sources every few hours on weekdays' },
  { icon: 'mail-open-outline', text: 'SkillSelect invitation rounds and points cut-offs' },
  { icon: 'map-outline', text: 'Nomination openings and closures for the states you follow' },
  { icon: 'time-outline', text: 'Processing-time changes for your visa subclass' },
];

interface Props {
  visible: boolean;
  onEnable: () => void;
  onSkip: () => void;
}

export default function NotificationPrimingModal({ visible, onEnable, onSkip }: Props) {
  const Colors = useColors();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onSkip}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <View style={[styles.iconWrap, { backgroundColor: Colors.background }]}>
            <Ionicons name="notifications-outline" size={30} color={Colors.secondary} />
          </View>
          <Text style={[styles.title, { color: Colors.textPrimary }]}>
            Never miss a visa change
          </Text>
          <Text style={[styles.subtitle, { color: Colors.textSecondary }]}>
            Migration rules change without warning. Turn on alerts so you hear
            about it first — not after a deadline passes.
          </Text>

          <View style={styles.benefits}>
            {BENEFITS.map((b) => (
              <View key={b.text} style={styles.benefitRow}>
                <Ionicons name={b.icon as any} size={18} color={Colors.secondary} />
                <Text style={[styles.benefitText, { color: Colors.textPrimary }]}>{b.text}</Text>
              </View>
            ))}
          </View>

          <Text style={[styles.finePrint, { color: Colors.textMuted }]}>
            You choose the categories — and can change or mute them any time
            in Profile → Notification Preferences.
          </Text>

          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: Colors.secondary }]}
            onPress={onEnable}
            accessibilityRole="button"
            accessibilityLabel="Turn on notifications"
          >
            <Text style={[styles.primaryBtnText, { color: Colors.primaryDark }]}>
              Turn on notifications
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.skipBtn}
            onPress={onSkip}
            accessibilityRole="button"
            accessibilityLabel="Not now"
          >
            <Text style={[styles.skipBtnText, { color: Colors.textMuted }]}>Not now</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: Radius.lg,
    padding: Spacing.xl,
    alignItems: 'center',
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.md,
  },
  title: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    textAlign: 'center',
    marginBottom: Spacing.sm,
  },
  subtitle: {
    fontSize: FontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: Spacing.lg,
  },
  benefits: {
    alignSelf: 'stretch',
    gap: Spacing.md,
    marginBottom: Spacing.lg,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  benefitText: {
    flex: 1,
    fontSize: FontSize.sm,
    lineHeight: 19,
  },
  finePrint: {
    fontSize: FontSize.xs,
    textAlign: 'center',
    lineHeight: 16,
    marginBottom: Spacing.lg,
  },
  primaryBtn: {
    alignSelf: 'stretch',
    borderRadius: Radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  primaryBtnText: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
  },
  skipBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  skipBtnText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semiBold,
  },
});
