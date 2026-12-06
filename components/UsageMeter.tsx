import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import { UserProfile } from '../constants/types';

interface UsageMeterProps {
  feature: 'calculator' | 'aiMessages' | 'anzscoSearches';
  remaining: number | null;
  onUpgradePress: () => void;
  isPremium: boolean;
}

export function UsageMeter({ feature, remaining, onUpgradePress, isPremium }: UsageMeterProps) {
  const Colors = useColors();
  if (isPremium || remaining === null) return null;

  const featureLabel: Record<typeof feature, { name: string; icon: string }> = {
    calculator: { name: 'Points Calculations', icon: 'calculator-outline' },
    aiMessages: { name: 'AI Questions', icon: 'sparkles-outline' },
    anzscoSearches: { name: 'Occupation Searches', icon: 'briefcase-outline' },
  };

  const { name, icon } = featureLabel[feature];
  const total = { calculator: 3, aiMessages: 3, anzscoSearches: 10 }[feature];
  const isLow = remaining === 0;
  const isWarning = remaining === 1;
  const statusColor = isLow ? Colors.error : isWarning ? Colors.warning : Colors.secondary;

  return (
    <View style={[styles.meter, { backgroundColor: Colors.surface, borderLeftColor: statusColor }]}>
      <View style={styles.content}>
        <View style={styles.iconContainer}>
          <Ionicons 
            name={icon as any} 
            size={16} 
            color={statusColor}
          />
        </View>
        <View style={styles.textContainer}>
          <Text style={[styles.label, {color: Colors.textPrimary}]}>{name}</Text>
          <Text style={[styles.remaining, { color: Colors.textSecondary }]}>
            {/* D10 fix: Aria's quota is 3 per rolling 24 hours, not per
                month — the period label follows the feature's real
                window (this component's only live use is Aria). */}
            {remaining > 0
              ? `${remaining} of ${total} remaining ${feature === 'aiMessages' ? 'today' : 'this month'}`
              : 'Free tier exhausted'}
          </Text>
        </View>
      </View>

      {remaining === 0 && (
        <TouchableOpacity onPress={onUpgradePress}>
          <Text style={[styles.upgradeBtn, { color: Colors.accent }]}>Upgrade →</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  meter: {
    marginHorizontal: Spacing.lg,
    marginBottom: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderLeftWidth: 3,
  },
  content: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  iconContainer: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textContainer: {
    flex: 1,
  },
  label: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  remaining: {
    fontSize: FontSize.xs,
    marginTop: 2,
  },
  upgradeBtn: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
});
