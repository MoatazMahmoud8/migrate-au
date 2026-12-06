/**
 * VisaJourneySteps — the published step-by-step pathway for a visa
 * subclass, absorbed into My Plan in 2.7.0 (it was the standalone
 * app/visa-journey.tsx screen; the separate route is killed per the
 * design plan §2.4 — content re-homed, not lost).
 *
 * This is the 2.7 "pathway preview" surface: the published steps for
 * the user's visa, from official sources. The tracked pathway with
 * per-step documents and progress arrives in 2.8.0.
 *
 * Copy fix on absorption (Release Standard §8): the ACE promo previously
 * claimed "500+ real questions" — the ACE bank holds 496 practice
 * questions and they are never described as "real" exam questions.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { VISA_JOURNEYS, ENGLISH_TESTS, getVisaJourney } from '../constants/visaJourney';
import { getAssessingAuthority } from '../constants/assessingAuthorities';
import { getProfile } from '../utils/storage';
import { tap as hapticTap } from '../utils/haptics';
import { openExternalUrl } from '../utils/openExternalUrl';
import { useColors } from '../constants/ThemeContext';
import { Spacing, Radius, FontSize, FontWeight, CategoryColors } from '../constants/theme';

const SUPPORTED_DEFAULT_VISAS = ['189', '190', '491'];

export default function VisaJourneySteps() {
  const Colors = useColors();
  const [expandedStep, setExpandedStep] = useState<string | null>('english');
  const [selectedVisa, setSelectedVisa] = useState('189');
  const [profileAnzsco, setProfileAnzsco] = useState<string | undefined>(undefined);
  const [entryVisa, setEntryVisa] = useState<string | undefined>(undefined);

  // Personalise from the saved profile: most recent tracked journey
  // entry's visa + the profile occupation drive the default view.
  useEffect(() => {
    let cancelled = false;
    getProfile()
      .then((p) => {
        if (cancelled) return;
        setProfileAnzsco(p.anzscoCode || undefined);
        const entry = p.journeyEntries?.[0];
        if (entry?.visaType && SUPPORTED_DEFAULT_VISAS.includes(entry.visaType)) {
          setEntryVisa(entry.visaType);
          setSelectedVisa(entry.visaType);
        }
        if (entry?.anzscoCode) setProfileAnzsco(entry.anzscoCode);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const journey = getVisaJourney(selectedVisa);

  const userAuthority = useMemo(() => {
    if (profileAnzsco) return getAssessingAuthority(profileAnzsco);
    return undefined;
  }, [profileAnzsco]);

  const visaOptions = VISA_JOURNEYS.map((v) => ({
    code: v.visaCode,
    name: `${v.visaCode} - ${v.visaName}`,
  }));

  return (
    <View>
      {/* Visa selector */}
      <View style={[styles.selectorContainer, { borderBottomColor: Colors.border }]}>
        <Text style={[styles.selectorLabel, { color: Colors.textMuted }]}>
          The published steps for a visa subclass — general information from official sources, not migration advice.
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {visaOptions.map((v) => (
            <TouchableOpacity
              key={v.code}
              style={[
                styles.visaChip,
                { backgroundColor: Colors.surfaceRaised, borderColor: Colors.border },
                selectedVisa === v.code && { backgroundColor: Colors.primary, borderColor: Colors.primary },
              ]}
              onPress={() => {
                hapticTap();
                setSelectedVisa(v.code);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedVisa === v.code }}
              accessibilityLabel={`Subclass ${v.code}`}
            >
              <Text
                style={[
                  styles.visaChipText,
                  { color: Colors.textSecondary },
                  selectedVisa === v.code && { color: Colors.white },
                ]}
              >
                {v.code}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {journey && (
        <>
          {/* Visa header */}
          <View style={styles.header}>
            <Text style={[styles.visaTitle, { color: Colors.textPrimary }]}>{journey.visaName}</Text>
            <View style={styles.badges}>
              <View style={[styles.badge, { backgroundColor: journey.type === 'Permanent' ? `${Colors.success}20` : `${Colors.warning}20` }]}>
                <Text style={[styles.badgeText, { color: journey.type === 'Permanent' ? Colors.success : Colors.warning }]}>
                  {journey.type}
                </Text>
              </View>
              {journey.pointsTested && (
                <View style={[styles.badge, { backgroundColor: `${Colors.accent}20` }]}>
                  <Text style={[styles.badgeText, { color: Colors.accent }]}>{journey.minPoints}+ Points</Text>
                </View>
              )}
            </View>
          </View>

          {/* English requirements quick view */}
          <View style={[styles.englishCard, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <View style={styles.cardTitleRow}>
              <Ionicons name="language" size={18} color={Colors.success} />
              <Text style={[styles.cardTitle, { color: Colors.textPrimary }]}>
                English Requirement: {journey.englishLevel}
              </Text>
            </View>
            <View style={styles.englishGrid}>
              {ENGLISH_TESTS.slice(0, 4).map((test) => {
                const level = journey.englishLevel.toLowerCase() as 'competent' | 'proficient' | 'superior';
                const scores = test[level];
                return (
                  <View key={test.code} style={styles.englishItem}>
                    <Text style={[styles.englishTestName, { color: Colors.textMuted }]}>{test.code}</Text>
                    <Text style={[styles.englishScore, { color: Colors.success }]}>{scores.overall}</Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* User's assessing-authority note */}
          {userAuthority && typeof userAuthority === 'object' && (
            <View style={[styles.authorityNote, { backgroundColor: `${Colors.accent}10`, borderColor: `${Colors.accent}30` }]}>
              <Ionicons name="shield-checkmark" size={16} color={Colors.accent} />
              <Text style={[styles.authorityNoteText, { color: Colors.textPrimary }]}>
                Your skills assessment: <Text style={{ fontWeight: FontWeight.bold, color: Colors.accent }}>{userAuthority.code}</Text>
                {' '}({userAuthority.name})
              </Text>
            </View>
          )}

          {/* Steps timeline (step-path motif) */}
          <Text style={[styles.sectionTitle, { color: Colors.textPrimary }]}>The steps, in order</Text>
          {journey.steps.map((step, index) => {
            const isAssessmentStep = step.id === 'skills-assessment';
            const auth = isAssessmentStep && userAuthority && typeof userAuthority === 'object' ? userAuthority : null;
            const customTitle = auth ? `Skills Assessment — ${auth.name}` : step.title;
            const customDesc = auth
              ? `Get your qualifications and experience assessed by ${auth.fullName}. They assess occupations starting with ANZSCO prefixes ${auth.occupationPrefixes.slice(0, 3).join(', ')}${auth.occupationPrefixes.length > 3 ? '…' : ''}.`
              : step.description;
            const customDuration = auth ? auth.processingTime : step.duration;
            const customCost = auth ? auth.fee : step.cost;
            const customDocs = auth ? auth.requiredDocuments : step.documents;

            const isLastStep = index === journey.steps.length - 1;
            // D12 fix: the old screen rendered a ✓ for every step above
            // the expanded one — purely positional, implying completion
            // that never happened. Steps show their NUMBER here; real
            // progress lives in the My Plan checklist above, which is
            // driven by the user's actual saved data.
            const isDone = false;

            return (
              <View key={step.id} style={styles.timelineRow}>
                <View style={styles.timelineRail}>
                  {index > 0 && (
                    <View style={[styles.timelineLine, styles.timelineLineTop, { backgroundColor: Colors.border }]} />
                  )}
                  <View
                    style={[
                      styles.stepNumber,
                      styles.timelineBadge,
                      { backgroundColor: auth ? Colors.success : Colors.accent },
                    ]}
                  >
                    {isDone ? (
                      <Ionicons name="checkmark" size={16} color="#fff" />
                    ) : (
                      <Text style={styles.stepNumberText}>{index + 1}</Text>
                    )}
                  </View>
                  {!isLastStep && (
                    <View style={[styles.timelineLine, styles.timelineLineBottom, { backgroundColor: Colors.border }]} />
                  )}
                </View>

                <TouchableOpacity
                  style={[
                    styles.stepCard,
                    styles.timelineCard,
                    { backgroundColor: Colors.surface, borderColor: Colors.border },
                    auth ? { borderColor: `${Colors.accent}50`, borderWidth: 1.5 } : {},
                  ]}
                  onPress={() => {
                    hapticTap();
                    setExpandedStep(expandedStep === step.id ? null : step.id);
                  }}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={customTitle}
                >
                  <View style={styles.stepHeader}>
                    <View style={styles.stepInfo}>
                      <Text style={[styles.stepTitle, { color: Colors.textPrimary }]}>{customTitle}</Text>
                      <View style={styles.stepMetaRow}>
                        <Ionicons name="time-outline" size={12} color={Colors.textMuted} />
                        <Text style={[styles.stepDuration, { color: Colors.textMuted }]}>
                          {customDuration}
                          {customCost && ` · ${customCost}`}
                        </Text>
                      </View>
                      {auth && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                          <Ionicons name="shield-checkmark" size={10} color={Colors.success} />
                          <Text style={{ fontSize: 10, color: Colors.success, fontWeight: FontWeight.semiBold }}>Customised for your occupation</Text>
                        </View>
                      )}
                    </View>
                    <Ionicons
                      name={expandedStep === step.id ? 'chevron-up' : 'chevron-down'}
                      size={20}
                      color={Colors.textMuted}
                    />
                  </View>

                  {expandedStep === step.id && (
                    <View style={[styles.stepExpanded, { borderTopColor: Colors.border }]}>
                      <Text style={[styles.stepDescription, { color: Colors.textSecondary }]}>{customDesc}</Text>

                      {auth && (
                        <TouchableOpacity
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, paddingVertical: 8, paddingHorizontal: 12,
                            backgroundColor: `${Colors.accent}10`, borderRadius: 8, borderWidth: 1, borderColor: `${Colors.accent}30` }}
                          activeOpacity={0.7}
                          onPress={() => void openExternalUrl(auth.website)}
                        >
                          <Ionicons name="globe-outline" size={14} color={Colors.accent} />
                          <Text style={{ fontSize: 13, color: Colors.accent, fontWeight: FontWeight.semiBold, flex: 1 }}>
                            Visit {auth.name} — Official Website
                          </Text>
                          <Ionicons name="open-outline" size={12} color={Colors.accent} />
                        </TouchableOpacity>
                      )}

                      {customDocs && customDocs.length > 0 && (
                        <View style={styles.docSection}>
                          <View style={styles.docTitleRow}>
                            <Ionicons name="document-text" size={14} color={Colors.accent} />
                            <Text style={[styles.docTitle, { color: Colors.accent }]}>
                              {auth ? `Documents for ${auth.code}` : 'Documents Required'}
                            </Text>
                          </View>
                          {customDocs.map((doc, i) => (
                            <Text key={i} style={[styles.docItem, { color: Colors.textSecondary }]}>• {doc}</Text>
                          ))}
                        </View>
                      )}

                      {step.tips && step.tips.length > 0 && (
                        <View style={[styles.tipsSection, { backgroundColor: `${Colors.warning}10`, borderColor: `${Colors.warning}30` }]}>
                          <View style={styles.tipsTitleRow}>
                            <Ionicons name="bulb" size={14} color={Colors.warning} />
                            <Text style={[styles.tipsTitle, { color: Colors.warning }]}>Tips</Text>
                          </View>
                          {step.tips.map((tip, i) => (
                            <View key={i} style={styles.tipRow}>
                              <Ionicons name="bulb-outline" size={13} color={Colors.warning} style={{ marginTop: 2 }} />
                              <Text style={[styles.tipItem, { color: Colors.textSecondary }]}>{tip}</Text>
                            </View>
                          ))}
                        </View>
                      )}

                      {/* Ace Aus Citizenship cross-promo on the citizenship step.
                          Claims verified (Release Standard §8): the ACE bank
                          holds 496 practice questions — never "real" questions. */}
                      {step.id === 'citizenship' && (
                        <TouchableOpacity
                          activeOpacity={0.85}
                          onPress={() => {
                            const url = Platform.OS === 'ios'
                              ? 'https://apps.apple.com/au/app/ace-aus-citizenship/id6767216706'
                              : 'https://play.google.com/store/apps/details?id=xyz.jsmglobal.ace&hl=en_AU';
                            void openExternalUrl(url);
                          }}
                          style={{
                            marginTop: 12,
                            borderRadius: 12,
                            overflow: 'hidden',
                            borderWidth: 1.5,
                            borderColor: `${CategoryColors.goldBright}60`,
                            backgroundColor: '#FFFDF5',
                          }}
                        >
                          <View style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            padding: 14,
                            gap: 12,
                          }}>
                            <View style={{
                              width: 44,
                              height: 44,
                              borderRadius: 10,
                              backgroundColor: '#001A3D',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}>
                              <Text style={{ fontSize: 20 }}>🇦🇺</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <Text style={{ fontSize: 14, fontWeight: FontWeight.bold, color: '#1A1A2E' }}>
                                  Ace Aus Citizenship
                                </Text>
                                <View style={{ backgroundColor: CategoryColors.goldBright, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                                  <Text style={{ fontSize: 9, fontWeight: FontWeight.bold, color: '#1A1A2E' }}>OUR APP</Text>
                                </View>
                              </View>
                              <Text style={{ fontSize: 12, color: '#666', marginTop: 2, lineHeight: 16 }}>
                                Practice for the Australian Citizenship Test with 496 practice questions, mock exams & study guides.
                              </Text>
                            </View>
                            <Ionicons name="chevron-forward" size={18} color="#999" />
                          </View>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </TouchableOpacity>
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  selectorContainer: { paddingVertical: Spacing.md, borderBottomWidth: 1 },
  selectorLabel: { fontSize: FontSize.xs, marginBottom: Spacing.sm, lineHeight: 16 },
  visaChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.full,
    marginRight: Spacing.xs,
    borderWidth: 1,
  },
  visaChipText: { fontWeight: FontWeight.semiBold, fontSize: FontSize.sm },
  header: { paddingTop: Spacing.md, paddingBottom: Spacing.sm },
  visaTitle: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, marginBottom: Spacing.xs },
  badges: { flexDirection: 'row', gap: Spacing.xs },
  badge: { paddingHorizontal: Spacing.sm, paddingVertical: 4, borderRadius: Radius.sm },
  badgeText: { fontSize: FontSize.xs, fontWeight: FontWeight.semiBold },
  englishCard: { marginVertical: Spacing.md, padding: Spacing.md, borderRadius: Radius.md, borderWidth: 1 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, marginBottom: Spacing.sm },
  cardTitle: { fontSize: FontSize.md, fontWeight: FontWeight.semiBold },
  englishGrid: { flexDirection: 'row', justifyContent: 'space-between' },
  englishItem: { alignItems: 'center' },
  englishTestName: { fontSize: FontSize.xs },
  englishScore: { fontSize: FontSize.xl, fontWeight: FontWeight.bold },
  authorityNote: {
    marginBottom: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  authorityNoteText: { fontSize: FontSize.sm, flex: 1 },
  sectionTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, paddingTop: Spacing.md, paddingBottom: Spacing.sm },
  stepCard: { marginBottom: Spacing.sm, borderRadius: Radius.md, overflow: 'hidden', borderWidth: 1 },
  timelineRow: { flexDirection: 'row', alignItems: 'stretch' },
  timelineRail: { width: 32, alignItems: 'center', paddingTop: Spacing.md, position: 'relative' },
  timelineBadge: { marginRight: 0 },
  timelineLine: { position: 'absolute', width: 2, left: '50%', marginLeft: -1 },
  timelineLineTop: { top: 0, height: Spacing.md },
  timelineLineBottom: { top: Spacing.md + 32, bottom: 0 },
  timelineCard: { flex: 1, marginLeft: Spacing.sm },
  stepHeader: { flexDirection: 'row', alignItems: 'center', padding: Spacing.md },
  stepNumber: {
    width: 32, height: 32, borderRadius: 16,
    justifyContent: 'center', alignItems: 'center',
  },
  stepNumberText: { color: '#fff', fontWeight: FontWeight.bold },
  stepInfo: { flex: 1 },
  stepTitle: { fontSize: FontSize.md, fontWeight: FontWeight.semiBold },
  stepMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  stepDuration: { fontSize: FontSize.xs },
  stepExpanded: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.md, borderTopWidth: 1 },
  stepDescription: { marginTop: Spacing.sm, lineHeight: 20, fontSize: FontSize.sm },
  docSection: { marginTop: Spacing.md },
  docTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.xs },
  docTitle: { fontWeight: FontWeight.semiBold, fontSize: FontSize.sm },
  docItem: { marginLeft: Spacing.sm, marginBottom: 4, fontSize: FontSize.sm },
  tipsSection: { marginTop: Spacing.md, padding: Spacing.sm, borderRadius: Radius.sm, borderWidth: 1 },
  tipsTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.xs },
  tipsTitle: { fontWeight: FontWeight.semiBold, fontSize: FontSize.sm },
  tipRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 4 },
  tipItem: { flex: 1, minWidth: 0, fontSize: FontSize.sm, lineHeight: 19 },
});
