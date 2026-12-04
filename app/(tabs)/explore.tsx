import React from 'react';
import {
  ScrollView,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Colors, Spacing, Radius, FontSize, FontWeight, CategoryColors, FontFamily } from '../../constants/theme';
import { useColors } from '../../constants/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width } = Dimensions.get('window');
const CARD_W = (width - Spacing.lg * 2 - Spacing.md) / 2;

const TOOLS = [
  {
    icon: 'calculator-outline' as const,
    label: 'Points Calculator',
    desc: 'Estimate your SkillSelect score',
    route: '/(tabs)/calculator',
    color: Colors.accent,
  },
  {
    icon: 'briefcase-outline' as const,
    label: 'Occupations',
    desc: 'MLTSSL, STSOL & ROL lists',
    route: '/occupations',
    color: CategoryColors.purple,
  },
  {
    icon: 'map-outline' as const,
    label: 'State Requirements',
    desc: 'Compare nomination criteria',
    route: '/(tabs)/states',
    color: Colors.success,
  },
  {
    icon: 'trophy-outline' as const,
    label: 'Invitation Rounds',
    desc: 'SkillSelect round history',
    route: '/(tabs)/rounds',
    color: Colors.secondary,
  },
  {
    icon: 'book-outline' as const,
    label: 'English Tests',
    desc: 'IELTS, PTE & TOEFL guides',
    route: '/(tabs)/english-tests',
    color: CategoryColors.emerald,
  },
  {
    icon: 'ribbon-outline' as const,
    label: 'Skill Assessment',
    desc: 'Find your assessing body',
    route: '/(tabs)/skill-assessment',
    color: CategoryColors.pinkLight,
  },
  {
    icon: 'earth-outline' as const,
    label: 'Visa Pathways',
    desc: 'Browse all visa subclasses',
    route: '/visas',
    color: CategoryColors.blueLight,
  },
  {
    icon: 'time-outline' as const,
    label: 'Processing Times',
    desc: 'Current DHA processing times',
    route: '/processing-times',
    color: CategoryColors.orangeLight,
  },
] as const;

export default function ExploreScreen() {
  const Colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: Colors.background }]}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 64, paddingBottom: 100 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.headerTitle, { color: Colors.textPrimary }]}>Explore</Text>
        <Text style={[styles.headerSub, { color: Colors.textMuted }]}>All migration tools in one place</Text>
      </View>

      {/* Tool grid */}
      <View style={styles.grid}>
        {TOOLS.map((tool) => (
          <TouchableOpacity
            key={tool.route}
            style={[styles.card, { backgroundColor: Colors.surface, borderColor: tool.color + '40' }]}
            onPress={() => router.push(tool.route as any)}
            activeOpacity={0.75}
          >
            <View style={[styles.cardIcon, { backgroundColor: tool.color + '1F' }]}>
              <Ionicons name={tool.icon} size={26} color={tool.color} />
            </View>
            <Text
              style={[styles.cardLabel, { color: Colors.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {tool.label}
            </Text>
            <Text style={[styles.cardDesc, { color: Colors.textMuted }]}>{tool.desc}</Text>
            <View style={styles.cardArrow}>
              <Ionicons name="arrow-forward" size={13} color={tool.color} />
            </View>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: Spacing.lg },

  header: { marginBottom: Spacing.xl },
  headerTitle: {
    fontSize: FontSize.display,
    fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold,
    letterSpacing: -0.5,
  },
  headerSub: {
    fontFamily: FontFamily.regular, fontSize: FontSize.md,
    marginTop: Spacing.xs,
  },

  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  card: {
    width: CARD_W,
    borderRadius: Radius.xl,
    borderWidth: 1,
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.md,
    gap: Spacing.xs,
  },
  cardIcon: {
    width: 48,
    height: 48,
    borderRadius: Radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  cardLabel: {
    width: '100%',
    fontSize: FontSize.md,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold,
    lineHeight: 20,
  },
  cardDesc: {
    fontFamily: FontFamily.regular, fontSize: FontSize.xs,
    lineHeight: 16,
  },
  cardArrow: {
    marginTop: Spacing.sm,
    alignSelf: 'flex-end',
  },
});
