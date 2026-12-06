import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ActivityIndicator,
  ScrollView,
  Alert,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Spacing, Radius, FontSize, FontWeight, FontFamily, CategoryColors } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import {
  startFreeTrialIAP,
  purchaseSubscription,
  restorePurchases,
  manageSubscription,
  syncSubscriptionStatus,
  getOfferingPlanPrices,
  getSubscriptionStatus,
  getYearlySavingsFromPrices,
  formatStoreAmount,
  PlanPrice,
  SubscriptionStatus,
} from '../utils/iap';
import { openExternalUrl } from '../utils/openExternalUrl';
import { tap as hapticTap, success as hapticSuccess } from '../utils/haptics';

interface PaywallModalProps {
  visible: boolean;
  onClose: () => void;
  userId: string;
  title: string;
  message: string;
  feature?: string;
}

type Cycle = 'monthly' | 'yearly' | 'lifetime';

/**
 * Itemised benefits — alerts first (the product), Aria last (weakest hook).
 * Each row states the Premium entitlement AND the free-tier limit beside
 * it, so the user can see exactly what paying changes (Mo, 6 Dec 2026:
 * at the moment of purchase it must be unmistakable what they are paying
 * for and exactly what they get).
 */
const BENEFITS = [
  {
    icon: 'notifications-outline',
    title: 'Round & state alerts for your occupation',
    text: 'We check the official sources every few hours on weekdays and alert you when a SkillSelect round runs or a state program you follow opens or changes.',
    freeNote: 'Free: general updates only',
  },
  {
    icon: 'map-outline',
    title: 'Unlimited watchlist & pathways',
    text: 'Track as many occupations, states and visa pathways as you need, side by side.',
    freeNote: 'Free: 1 watchlist entry',
  },
  {
    icon: 'stats-chart-outline',
    title: '18-month cutoff history',
    text: 'The lowest invited scores in past rounds for your occupation — history, not a prediction.',
    freeNote: 'Free: latest round only',
  },
  {
    icon: 'time-outline',
    title: 'Full alert history',
    text: 'Every alert we have sent you, searchable — nothing scrolls away.',
    freeNote: 'Free: last 7 days',
  },
  {
    icon: 'sparkles-outline',
    title: 'Unlimited Aria AI',
    text: 'Ask the AI information guide about published visa rules, points and deadlines without a daily cap.',
    freeNote: 'Free: 3 questions/day',
  },
] as const;

const FREE_SUMMARY =
  'Free always includes: migration news headlines, the full points calculator, reference data in Explore, and 1 watchlist entry.';

export function PaywallModal({ visible, onClose, userId, title, message, feature }: PaywallModalProps) {
  const Colors = useColors();
  const [loading, setLoading] = useState(false);
  const [selectedCycle, setSelectedCycle] = useState<Cycle>('yearly');
  const [planPrices, setPlanPrices] = useState<{
    monthly: PlanPrice | null;
    yearly: PlanPrice | null;
    lifetime: PlanPrice | null;
  } | null>(null);
  const [pricesState, setPricesState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);

  const isIOS = Platform.OS === 'ios';
  const storeName = isIOS ? 'the App Store' : 'Google Play';

  // Prices come ONLY from the store offering's localized priceString
  // (RevenueCat) — never hard-coded (Global Release Standard §3). If the
  // offering cannot be loaded we show an error + retry, not fake prices.
  const loadPrices = useCallback(async () => {
    setPricesState('loading');
    try {
      const [prices, subStatus] = await Promise.all([
        getOfferingPlanPrices(),
        getSubscriptionStatus().catch(() => null),
      ]);
      if (prices && (prices.monthly || prices.yearly || prices.lifetime)) {
        setPlanPrices(prices);
        setPricesState('ready');
      } else {
        setPricesState('error');
      }
      setStatus(subStatus);
    } catch {
      setPricesState('error');
    }
  }, []);

  useEffect(() => {
    if (visible) void loadPrices();
  }, [visible, loadPrices]);

  const selectedPrice: PlanPrice | null =
    selectedCycle === 'monthly'
      ? planPrices?.monthly ?? null
      : selectedCycle === 'yearly'
        ? planPrices?.yearly ?? null
        : planPrices?.lifetime ?? null;

  const yearlyMonthlyEq =
    planPrices?.yearly
      ? formatStoreAmount(planPrices.yearly.price / 12, planPrices.yearly.currencyCode)
      : null;
  const yearlySavings =
    planPrices?.monthly && planPrices?.yearly
      ? getYearlySavingsFromPrices(planPrices.monthly, planPrices.yearly)
      : null;

  const planName = (cycle: Cycle) =>
    cycle === 'monthly' ? 'Premium Monthly' : cycle === 'yearly' ? 'Premium Yearly' : 'Premium Lifetime';

  // ── The single purchase action ────────────────────────────────────────
  // One CTA only, in the sticky footer, labelled for the selected plan.
  // Yearly goes through the trial entry point (the store applies the
  // 7-day free-trial intro offer configured on the annual product);
  // every other plan purchases directly.
  const handlePrimary = async () => {
    hapticTap();
    setLoading(true);
    try {
      if (selectedCycle === 'yearly') {
        const ok = await startFreeTrialIAP(userId);
        if (ok) {
          hapticSuccess();
          await syncSubscriptionStatus();
          onClose();
        } else {
          Alert.alert('Could not start', 'The free trial could not be started. You have not been charged — please try again.');
        }
        return;
      }
      const result = await purchaseSubscription(userId, selectedCycle);
      if (result.success) {
        hapticSuccess();
        await syncSubscriptionStatus();
        onClose();
      } else if (result.cancelled) {
        // user dismissed the store sheet — stay silent
      } else {
        Alert.alert('Purchase failed', result.message || 'Please try again. You have not been charged if the purchase did not complete.');
      }
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async () => {
    hapticTap();
    setLoading(true);
    const result = await restorePurchases();
    setLoading(false);
    if (result.restored) {
      hapticSuccess();
      await syncSubscriptionStatus();
      onClose();
    }
    Alert.alert(result.restored ? 'Restored ✓' : 'Not Found', result.message);
  };

  const handleManage = async () => {
    hapticTap();
    const result = await manageSubscription();
    if (!result.opened) {
      Alert.alert('Unable to Open Subscription', result.message);
    }
  };

  const ctaLabel = () => {
    if (!selectedPrice) return 'Loading prices…';
    if (selectedCycle === 'yearly') return `Start 7-day free trial — then ${selectedPrice.priceString}/yr`;
    if (selectedCycle === 'monthly') return `Subscribe — ${selectedPrice.priceString}/month`;
    return `Get Lifetime — ${selectedPrice.priceString} once`;
  };

  const termsLine = () => {
    if (selectedCycle === 'lifetime') return 'One-time payment · No renewals · No further charges';
    if (selectedCycle === 'yearly') return '7 days free · Then auto-renews yearly · Cancel anytime';
    return 'Auto-renews monthly · Cancel anytime';
  };

  // Plain-language "what happens" per plan — shown BEFORE purchase.
  const whatHappens = () => {
    if (!selectedPrice) return null;
    const cancel =
      `Cancel anytime in ${storeName} subscription settings. Cancelling stops the renewal — ` +
      'you keep Premium until the end of the period you have paid for.';
    if (selectedCycle === 'yearly') {
      return `You pay nothing today. If you do not cancel before the 7-day trial ends, ${selectedPrice.priceString} is charged and the plan renews every year until cancelled. ${cancel}`;
    }
    if (selectedCycle === 'monthly') {
      return `${selectedPrice.priceString} is charged today and renews every month until cancelled. ${cancel}`;
    }
    return `${selectedPrice.priceString} is charged once, today. There are no renewals and no further charges — Premium stays active on this account.`;
  };

  const getFeatureMessage = () => {
    switch (feature) {
      case 'aiMessages':
        return 'You\'ve reached your free daily limit for Aria questions. Here is exactly what Premium changes:';
      case 'calculator':
        return 'The points calculator itself is free, as often as you like. Premium adds the tracking and alerts around your score:';
      case 'anzscoSearches':
        return 'Free research is limited each month. Here is exactly what Premium changes:';
      case 'journey':
        return 'One pathway is free. Track multiple occupations, states and visa journeys at the same time with Premium:';
      case 'realtimeAlerts':
        return 'SkillSelect rounds are not run to a fixed public schedule. Premium alerts you when our checks detect a round or a state opening:';
      case 'pdfExport':
        return 'Export your tracked pathways and watchlist as a PDF record with Premium:';
      default:
        return message || 'Here is exactly what Premium includes — and what stays free:';
    }
  };

  const renderPlanRow = (cycle: Cycle) => {
    const price = planPrices?.[cycle === 'yearly' ? 'yearly' : cycle] ?? null;
    if (pricesState === 'ready' && !price) return null; // plan not in the offering — don't invent it
    const selected = selectedCycle === cycle;
    return (
      <TouchableOpacity
        key={cycle}
        style={[
          styles.planRow,
          { backgroundColor: Colors.surface, borderColor: Colors.border },
          selected && { borderColor: Colors.secondary, backgroundColor: `${Colors.secondary}12` },
        ]}
        onPress={() => { hapticTap(); setSelectedCycle(cycle); }}
        activeOpacity={0.8}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        accessibilityLabel={planName(cycle)}
      >
        <View style={{ flex: 1 }}>
          <View style={styles.planNameRow}>
            <Text style={[styles.planName, { color: Colors.textPrimary }]}>{planName(cycle)}</Text>
            {cycle === 'yearly' && (
              <View style={[styles.trialBadge, { backgroundColor: Colors.secondary }]}>
                <Text style={[styles.trialBadgeText, { color: Colors.primaryDark }]}>7-DAY FREE TRIAL</Text>
              </View>
            )}
          </View>
          {pricesState === 'loading' ? (
            <Text style={[styles.planSub, { color: Colors.textMuted }]}>Loading store price…</Text>
          ) : price ? (
            <>
              <Text style={[styles.planPrice, { color: Colors.textPrimary }]}>
                {price.priceString}
                <Text style={[styles.planPeriod, { color: Colors.textMuted }]}>
                  {cycle === 'monthly' ? ' /month' : cycle === 'yearly' ? ' /year' : ' one-time'}
                </Text>
              </Text>
              {cycle === 'yearly' && yearlyMonthlyEq ? (
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>
                  {yearlyMonthlyEq}/month, billed yearly
                  {yearlySavings && yearlySavings.percent > 0
                    ? ` · Save ${yearlySavings.percent}% vs monthly`
                    : ''}
                </Text>
              ) : null}
              {cycle === 'monthly' ? (
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>Billed monthly · renews until cancelled</Text>
              ) : null}
              {cycle === 'lifetime' ? (
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>Single payment · never renews</Text>
              ) : null}
            </>
          ) : null}
        </View>
        <Ionicons
          name={selected ? 'checkmark-circle' : 'ellipse-outline'}
          size={24}
          color={selected ? Colors.secondary : Colors.textMuted}
        />
      </TouchableOpacity>
    );
  };

  const endDateLabel = status?.expirationDate
    ? new Date(status.expirationDate).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : null;

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={[styles.modal, { backgroundColor: Colors.background }]}>
          <View style={[styles.handle, { backgroundColor: Colors.divider }]} />
          <TouchableOpacity
            style={[styles.closeBtn, { backgroundColor: Colors.surface }]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Ionicons name="close" size={20} color={Colors.textMuted} />
          </TouchableOpacity>

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} bounces={false}>
            {/* Hero — outcome first, brand colours (navy/gold) */}
            <View style={styles.hero}>
              <View style={[styles.heroIcon, { backgroundColor: Colors.primary }]}>
                <Ionicons name="map" size={30} color={Colors.secondary} />
              </View>
              <Text style={[styles.heroTitle, { color: Colors.textPrimary }]}>{title}</Text>
              <Text style={[styles.heroSub, { color: Colors.textSecondary }]}>{getFeatureMessage()}</Text>
            </View>

            {status?.isPremium ? (
              /* ── Already Premium: show the subscription itself ─────── */
              <View style={[styles.statusCard, { backgroundColor: Colors.surface, borderColor: Colors.secondary }]}>
                <View style={styles.statusRow}>
                  <Ionicons name="checkmark-circle" size={22} color={Colors.secondary} />
                  <Text style={[styles.statusTitle, { color: Colors.textPrimary }]}>You are Premium</Text>
                </View>
                <Text style={[styles.statusLine, { color: Colors.textSecondary }]}>
                  Plan: {status.planName || 'Premium'}
                  {status.isTrialPeriod ? ' (free trial)' : ''}
                </Text>
                {endDateLabel ? (
                  <Text style={[styles.statusLine, { color: Colors.textSecondary }]}>
                    {status.willRenew
                      ? `Renews on ${endDateLabel} — Premium continues after that date while the subscription is active.`
                      : `Premium ends on ${endDateLabel}. It will not renew.`}
                  </Text>
                ) : null}
                <TouchableOpacity
                  style={[styles.manageBtn, { borderColor: Colors.border }]}
                  onPress={handleManage}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.manageBtnText, { color: Colors.textPrimary }]}>
                    Manage in {storeName}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {/* ── What you get — itemised, above everything else ── */}
                <View style={[styles.benefits, { borderColor: Colors.border, backgroundColor: Colors.surface }]}>
                  {BENEFITS.map(({ icon, title: bTitle, text, freeNote }) => (
                    <View key={bTitle} style={styles.benefitRow}>
                      <View style={[styles.benefitIcon, { backgroundColor: `${Colors.secondary}15` }]}>
                        <Ionicons name={icon as any} size={15} color={Colors.secondary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.benefitTitle, { color: Colors.textPrimary }]}>{bTitle}</Text>
                        <Text style={[styles.benefitText, { color: Colors.textSecondary }]}>{text}</Text>
                        <Text style={[styles.freeNote, { color: Colors.textMuted }]}>{freeNote}</Text>
                      </View>
                    </View>
                  ))}
                </View>
                <Text style={[styles.freeSummary, { color: Colors.textMuted }]}>{FREE_SUMMARY}</Text>

                {/* ── Plans — prices only from the store ─────────────── */}
                <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Choose your plan</Text>
                {pricesState === 'error' ? (
                  <View style={[styles.errorCard, { borderColor: Colors.border, backgroundColor: Colors.surface }]}>
                    <Ionicons name="cloud-offline-outline" size={22} color={Colors.textMuted} />
                    <Text style={[styles.errorText, { color: Colors.textSecondary }]}>
                      We couldn't load the store prices, so we won't show you a price we can't guarantee. Check your connection and try again.
                    </Text>
                    <TouchableOpacity
                      style={[styles.retryBtn, { borderColor: Colors.secondary }]}
                      onPress={() => void loadPrices()}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.retryText, { color: Colors.secondary }]}>Retry</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.planList}>
                    {renderPlanRow('yearly')}
                    {renderPlanRow('monthly')}
                    {renderPlanRow('lifetime')}
                  </View>
                )}

                {/* ── What happens next — plain language, pre-purchase ── */}
                {pricesState === 'ready' && whatHappens() ? (
                  <View style={[styles.whatHappens, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
                    <View style={styles.whatHappensHead}>
                      <Ionicons name="receipt-outline" size={15} color={Colors.accent} />
                      <Text style={[styles.whatHappensTitle, { color: Colors.textPrimary }]}>
                        What happens with {planName(selectedCycle)}
                      </Text>
                    </View>
                    <Text style={[styles.whatHappensText, { color: Colors.textSecondary }]}>{whatHappens()}</Text>
                  </View>
                ) : null}
              </>
            )}

            {/* Subscription links */}
            <View style={styles.legalLinks}>
              <TouchableOpacity onPress={handleRestore} accessibilityRole="button">
                <Text style={[styles.legalLinkText, { color: Colors.accent }]}>Restore Purchases</Text>
              </TouchableOpacity>
              <Text style={[styles.legalSeparator, { color: Colors.textMuted }]}>·</Text>
              <TouchableOpacity onPress={() => void openExternalUrl('https://jsmglobal.xyz/migration-privacy.html')} accessibilityRole="button">
                <Text style={[styles.legalLinkText, { color: Colors.textPrimary }]}>Privacy Policy</Text>
              </TouchableOpacity>
              {isIOS && (
                <>
                  <Text style={[styles.legalSeparator, { color: Colors.textMuted }]}>·</Text>
                  <TouchableOpacity onPress={() => void openExternalUrl('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/')} accessibilityRole="button">
                    <Text style={[styles.legalLinkText, { color: Colors.textPrimary }]}>Terms of Use (EULA)</Text>
                  </TouchableOpacity>
                </>
              )}
              <Text style={[styles.legalSeparator, { color: Colors.textMuted }]}>·</Text>
              <TouchableOpacity onPress={handleManage} accessibilityRole="button">
                <Text style={[styles.legalLinkText, { color: Colors.textPrimary }]}>Manage Subscriptions</Text>
              </TouchableOpacity>
            </View>

            {/* Legal line — last, small (benefits sit above it) */}
            <Text style={[styles.legalLine, { color: Colors.textMuted }]}>
              General information from official sources only — not migration advice. For advice about your situation, consult a registered migration agent (OMARA register).
            </Text>
            <View style={{ height: Spacing.lg }} />
          </ScrollView>

          {/* ── Sticky footer: ONE primary CTA, always reachable ─────── */}
          {!status?.isPremium && (
            <View style={[styles.footer, { borderTopColor: Colors.border, backgroundColor: Colors.background }]}>
              <TouchableOpacity
                style={[styles.primaryBtn, (loading || pricesState !== 'ready' || !selectedPrice) && styles.primaryBtnDisabled]}
                onPress={handlePrimary}
                disabled={loading || pricesState !== 'ready' || !selectedPrice}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel={ctaLabel()}
              >
                <LinearGradient
                  colors={[Colors.secondary, CategoryColors.amber]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.primaryBtnGrad}
                >
                  {loading ? (
                    <ActivityIndicator color={Colors.primaryDark} />
                  ) : (
                    <Text style={[styles.primaryBtnText, { color: Colors.primaryDark }]}>{ctaLabel()}</Text>
                  )}
                </LinearGradient>
              </TouchableOpacity>
              <View style={styles.footerTermsRow}>
                <Ionicons name="lock-closed" size={11} color={Colors.textMuted} />
                <Text style={[styles.footerTerms, { color: Colors.textMuted }]}>
                  Secure payment via {storeName} · {termsLine()}
                </Text>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'flex-end',
  },
  modal: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    maxHeight: '94%',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: Spacing.md,
  },
  closeBtn: {
    position: 'absolute',
    top: Spacing.lg,
    right: Spacing.lg,
    zIndex: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Hero */
  hero: { alignItems: 'center', paddingTop: Spacing.xs, paddingBottom: Spacing.md },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  heroTitle: {
    fontSize: FontSize.lg,
    fontFamily: FontFamily.extraBold,
    fontWeight: FontWeight.extraBold,
    textAlign: 'center',
    marginBottom: Spacing.xs,
  },
  heroSub: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.regular,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: Spacing.md,
  },

  /* Already-premium status */
  statusCard: {
    borderRadius: Radius.xl,
    borderWidth: 1.5,
    padding: Spacing.lg,
    gap: Spacing.xs,
    marginBottom: Spacing.md,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  statusTitle: { fontSize: FontSize.md, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  statusLine: { fontSize: FontSize.sm, fontFamily: FontFamily.regular, lineHeight: 19 },
  manageBtn: {
    marginTop: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  manageBtnText: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },

  /* Benefits */
  benefits: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.md,
    marginBottom: Spacing.sm,
  },
  benefitRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  benefitIcon: {
    width: 26,
    height: 26,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  benefitTitle: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, marginBottom: 2 },
  benefitText: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, lineHeight: 17 },
  freeNote: { fontSize: FontSize.xs, fontFamily: FontFamily.medium, marginTop: 2 },
  freeSummary: {
    fontSize: FontSize.xs,
    fontFamily: FontFamily.regular,
    lineHeight: 16,
    marginBottom: Spacing.lg,
    paddingHorizontal: Spacing.xs,
  },

  /* Plans */
  sectionLabel: {
    fontSize: FontSize.xs,
    fontFamily: FontFamily.semiBold,
    fontWeight: FontWeight.semiBold,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: Spacing.sm,
  },
  planList: { gap: Spacing.sm, marginBottom: Spacing.md },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.xl,
    borderWidth: 2,
    padding: Spacing.md,
  },
  planNameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  planName: { fontSize: FontSize.md, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  trialBadge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: Radius.full,
  },
  trialBadgeText: { fontSize: 9, fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold, letterSpacing: 0.5 },
  planPrice: { fontSize: FontSize.xl, fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold, marginTop: 2 },
  planPeriod: { fontSize: FontSize.sm, fontFamily: FontFamily.regular },
  planSub: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, marginTop: 2 },
  errorCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.md,
  },
  errorText: { fontSize: FontSize.sm, fontFamily: FontFamily.regular, textAlign: 'center', lineHeight: 19 },
  retryBtn: {
    borderWidth: 1.5,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.sm,
  },
  retryText: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },

  /* What happens */
  whatHappens: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  whatHappensHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  whatHappensTitle: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  whatHappensText: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, lineHeight: 17 },

  /* Links + legal */
  legalLinks: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: Spacing.xs,
  },
  legalLinkText: { fontSize: FontSize.xs, textDecorationLine: 'underline' },
  legalSeparator: { fontSize: FontSize.xs, marginHorizontal: 6 },
  legalLine: {
    fontSize: 10,
    fontFamily: FontFamily.regular,
    textAlign: 'center',
    lineHeight: 14,
    marginTop: Spacing.md,
    paddingHorizontal: Spacing.sm,
  },

  /* Sticky footer CTA */
  footer: {
    borderTopWidth: 1,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xl,
  },
  primaryBtn: { borderRadius: Radius.lg, overflow: 'hidden' },
  primaryBtnDisabled: { opacity: 0.55 },
  primaryBtnGrad: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.md + 4,
    paddingHorizontal: Spacing.lg,
    minHeight: 52,
  },
  primaryBtnText: {
    fontSize: FontSize.md,
    fontFamily: FontFamily.bold,
    fontWeight: FontWeight.bold,
    textAlign: 'center',
    flexShrink: 1,
  },
  footerTermsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginTop: Spacing.sm,
  },
  footerTerms: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, textAlign: 'center' },
});

export default PaywallModal;
