/**
 * Explore — search-first hub (2.7.0 rebuild, design plan §2.3).
 *
 * Was: 8 rainbow two-column cards, each a different colour. Now: one
 * search field on top, then nine UNIFORM rows (navy icon chip, label,
 * one-line description, chevron) covering every reference destination.
 * Typing filters the rows live; submitting (or tapping the occupations
 * shortcut row that appears while typing) jumps to Occupations, whose
 * own search takes over.
 */
import React, { useMemo, useState } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Spacing, Radius, FontSize, FontWeight, FontFamily } from '../../constants/theme';
import { useColors } from '../../constants/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface Segment {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  desc: string;
  route: string;
  keywords: string;
}

const SEGMENTS: Segment[] = [
  { icon: 'calculator-outline', label: 'Points Calculator', desc: 'Estimate your SkillSelect score — free and unlimited', route: '/(tabs)/calculator', keywords: 'points score calculator skillselect 65' },
  { icon: 'briefcase-outline', label: 'Occupations', desc: 'Skilled occupation lists and state availability', route: '/occupations', keywords: 'occupation anzsco job csol mltssl stsol rol list' },
  { icon: 'map-outline', label: 'States', desc: 'Compare state and territory nomination criteria', route: '/(tabs)/states', keywords: 'state nomination territory nsw vic qld wa sa tas act nt' },
  { icon: 'ribbon-outline', label: 'Invitation Rounds', desc: 'SkillSelect round history and cutoffs', route: '/(tabs)/rounds', keywords: 'rounds invitations skillselect cutoff eoi' },
  { icon: 'earth-outline', label: 'Visas', desc: 'Browse all visa subclasses and fees', route: '/visas', keywords: 'visa subclass fees 189 190 491 482 186 partner student' },
  { icon: 'time-outline', label: 'Processing Times', desc: 'Current Home Affairs processing times', route: '/processing-times', keywords: 'processing times wait how long' },
  { icon: 'book-outline', label: 'English Tests', desc: 'IELTS, PTE and other accepted tests compared', route: '/(tabs)/english-tests', keywords: 'english ielts pte toefl oet language test' },
  { icon: 'school-outline', label: 'Skill Assessment', desc: 'Find your assessing authority and its requirements', route: '/(tabs)/skill-assessment', keywords: 'skills assessment authority vetassess engineers australia acs' },
  { icon: 'library-outline', label: 'Sources', desc: 'The official sources every figure in this app comes from', route: '/sources', keywords: 'sources official home affairs legislation references' },
];

export default function ExploreScreen() {
  const Colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SEGMENTS;
    return SEGMENTS.filter(
      (s) => s.label.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q) || s.keywords.includes(q),
    );
  }, [query]);

  // Carry the typed term into Occupations (it reads the `q` param and
  // pre-fills its search) — the tester flagged that the term was dropped
  // and users had to retype it.
  const goOccupations = () =>
    router.push({
      pathname: '/occupations',
      params: query.trim() ? { q: query.trim() } : {},
    } as any);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: Colors.background }]}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 64, paddingBottom: 100 }]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.headerTitle, { color: Colors.textPrimary }]}>Explore</Text>
        <Text style={[styles.headerSub, { color: Colors.textMuted }]}>Every reference tool, one tap away</Text>
      </View>

      {/* Search first */}
      <View style={[styles.searchWrap, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <Ionicons name="search" size={18} color={Colors.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search tools, occupations, visas…"
          placeholderTextColor={Colors.textMuted}
          style={[styles.searchInput, { color: Colors.textPrimary }]}
          returnKeyType="search"
          onSubmitEditing={goOccupations}
          accessibilityLabel="Search Explore"
        />
        {query.length > 0 && (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={Colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      {query.trim().length > 0 && (
        <TouchableOpacity
          style={[styles.occShortcut, { backgroundColor: Colors.infoLight, borderColor: Colors.accent }]}
          onPress={goOccupations}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Search occupations"
        >
          <Ionicons name="briefcase-outline" size={18} color={Colors.accent} />
          <Text style={[styles.occShortcutText, { color: Colors.accent }]}>
            Search occupations for “{query.trim()}”
          </Text>
          <Ionicons name="arrow-forward" size={15} color={Colors.accent} />
        </TouchableOpacity>
      )}

      {/* Uniform segment rows */}
      <View style={styles.list}>
        {filtered.map((seg) => (
          <TouchableOpacity
            key={seg.route + seg.label}
            style={[styles.row, { backgroundColor: Colors.surface, borderColor: Colors.border }]}
            onPress={() => router.push(seg.route as any)}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`${seg.label}. ${seg.desc}`}
          >
            <View style={[styles.rowIcon, { backgroundColor: Colors.infoLight }]}>
              <Ionicons name={seg.icon} size={21} color={Colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowLabel, { color: Colors.textPrimary }]}>{seg.label}</Text>
              <Text style={[styles.rowDesc, { color: Colors.textMuted }]} numberOfLines={1}>{seg.desc}</Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={Colors.textMuted} />
          </TouchableOpacity>
        ))}
        {filtered.length === 0 && (
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: Colors.textMuted }]}>
              No tool matches “{query.trim()}”. Try the occupations search above.
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: Spacing.lg },

  header: { marginBottom: Spacing.lg },
  headerTitle: {
    fontSize: FontSize.display,
    fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold,
    letterSpacing: -0.5,
  },
  headerSub: {
    fontFamily: FontFamily.regular, fontSize: FontSize.md,
    marginTop: Spacing.xs,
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
  searchInput: {
    flex: 1,
    fontSize: FontSize.md,
    fontFamily: FontFamily.regular,
    paddingVertical: 2,
  },
  occShortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    marginBottom: Spacing.md,
  },
  occShortcutText: { flex: 1, fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },

  list: { gap: Spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  rowIcon: {
    width: 42,
    height: 42,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    fontSize: FontSize.md,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
  },
  rowDesc: {
    fontFamily: FontFamily.regular, fontSize: FontSize.xs,
    marginTop: 2,
  },
  empty: { paddingVertical: Spacing.xl, alignItems: 'center' },
  emptyText: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, textAlign: 'center' },
});
