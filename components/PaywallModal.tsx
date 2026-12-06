import React, { useEffect, useState } from 'react';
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
import { Colors, Spacing, Radius, FontSize, FontWeight, CategoryColors } from '../constants/theme';
import { useColors } from '../constants/ThemeContext';
import { startFreeTrialIAP, purchaseSubscription, restorePurchases, getFormattedPrice, getYearlySavings, getLifetimeSavings, manageSubscription, syncSubscriptionStatus, getOfferingPlanPrices, getYearlySavingsFromPrices, formatStoreAmount, PlanPrice } from '../utils/iap';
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

// Streamlined 4 high-value, value-oriented features (choice overload reduction)
const BENEFITS = [
  {
    icon: 'sparkles-outline',
    title: 'Unlimited Aria AI',
    text: 'Work through visa scenarios, check partner points and explore published eligibility criteria (Free limited to 3/day)',
  },
  {
    icon: 'notifications-outline',
    title: 'Round & Quota Alerts',
    text: 'Get notified when SkillSelect rounds run or your target state opens — we check official sources every few hours on weekdays',
  },
  {
    icon: 'stats-chart-outline',
    title: '18-Month Cutoff History',
    text: 'See the lowest invited scores in past rounds for your ANZSCO — history, not a prediction',
  },
  {
    icon: 'star-outline',
    title: 'Unlimited Watchlist & Pathways',
    text: 'Track multiple occupations and state nomination streams simultaneously',
  },
];

const PAYWALL_SUBTITLE =
  'Get invitation alerts when our checks detect a change, cutoff score history, and unlimited questions to the AI information guide.';

export function PaywallModal({ visible, onClose, userId, title, message, feature }: PaywallModalProps) {
  const Colors = useColors();
  const [loading, setLoading] = useState(false);
  const [selectedCycle, setSelectedCycle] = useState<'monthly' | 'yearly' | 'lifetime'>('yearly');

  const handleStartTrial = async () => {
    setLoading(true);
    try {
      const success = await startFreeTrialIAP(userId);
      if (success) {
        await syncSubscriptionStatus();
        onClose();
      } else { alert('Could not start trial. Please try again.'); }
    } catch (e: any) { alert('Error starting trial: ' + (e?.message || 'unknown error')); }
    finally { setLoading(false); }
  };

  const handlePurchase = async () => {
    hapticTap();
    setLoading(true);
    try {
      const result = await purchaseSubscription(userId, selectedCycle);
      if (result.success) {
        hapticSuccess();
        await syncSubscriptionStatus();
        onClose();
      } else if (result.cancelled) {
        // user dismissed sheet — stay silent
      } else {
        alert(result.message || 'Purchase failed. Please try again.');
      }
    } catch (e: any) { alert('Error: ' + (e?.message || 'unknown error')); }
    finally { setLoading(false); }
  };

  // Display prices come from the store offering's localized priceString
  // (RevenueCat) — never from hard-coded amounts. The legacy formatted
  // prices below are ONLY a fallback for when the offering cannot be
  // loaded (offline / billing not configured in this build).
  const [planPrices, setPlanPrices] = useState<{
    monthly: PlanPrice | null;
    yearly: PlanPrice | null;
    lifetime: PlanPrice | null;
  } | null>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    getOfferingPlanPrices()
      .then((prices) => { if (!cancelled) setPlanPrices(prices); })
      .catch(() => { if (!cancelled) setPlanPrices(null); });
    return () => { cancelled = true; };
  }, [visible]);

  const monthlyPrice = getFormattedPrice('monthly');
  const yearlyPrice  = getFormattedPrice('yearly');
  const lifetimePrice = getFormattedPrice('lifetime');

  const monthlyDisplay  = planPrices?.monthly?.priceString  ?? monthlyPrice.amount;
  const yearlyDisplay   = planPrices?.yearly?.priceString   ?? yearlyPrice.amount;
  const lifetimeDisplay = planPrices?.lifetime?.priceString ?? lifetimePrice.amount;
  // Per-month equivalent of the annual plan, derived from the store price
  // and formatted in the storefront currency (was a hard-coded "$6.67").
  const yearlyMonthlyEq = planPrices?.yearly
    ? formatStoreAmount(planPrices.yearly.price / 12, planPrices.yearly.currencyCode)
    : '$6.67';
  const yearlyDiscount =
    planPrices?.monthly && planPrices?.yearly
      ? getYearlySavingsFromPrices(planPrices.monthly, planPrices.yearly)
      : getYearlySavings();
  const isIOS = Platform.OS === 'ios';

  // Context-specific messaging
  const getFeatureMessage = () => {
    switch (feature) {
      case 'aiMessages':
        return 'You\'ve reached your free daily limit. Upgrade to Pro for unlimited AI questions.';
      case 'calculator':
        return 'Work through the published points rules as often as you like. The free tier allows 3 calculations per month — Premium is unlimited.';
      case 'anzscoSearches':
        return 'Find the perfect occupation for your visa. Free tier limits research. Search unlimited occupations.';
      case 'journey':
        return 'One visa application? You deserve to track multiple pathways (189, 491, state nomination) simultaneously.';
      case 'realtimeAlerts':
        return 'SkillSelect rounds aren\'t run to a fixed public schedule. We check the official sources every few hours on weekdays and alert you when a round or state opening is detected — not in a daily summary.';
      case 'pdfExport':
        return 'Export your visa journey as a PDF — keep official records, share with agents, save offline.';
      default:
        return message || PAYWALL_SUBTITLE;
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={[styles.backdrop, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
        <View style={[styles.modal, { backgroundColor: Colors.background }]}>
          {/* Handle bar */}
          <View style={[styles.handle, { backgroundColor: Colors.divider }]} />

          {/* Close */}
          <TouchableOpacity style={[styles.closeBtn, { backgroundColor: Colors.surface }]} onPress={onClose}>
            <Ionicons name="close" size={20} color={Colors.textMuted} />
          </TouchableOpacity>

          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} bounces={false}>
            {/* Hero */}
            <View style={styles.hero}>
              <LinearGradient colors={['#3D1F8A', '#5B2D9E']} style={styles.heroIcon}>
                <Ionicons name="star" size={32} color={Colors.secondary} />
              </LinearGradient>
              <Text style={[styles.heroTitle, { color: Colors.textPrimary }]}>{title}</Text>
              <Text style={[styles.heroSub, { color: Colors.textSecondary }]}>{getFeatureMessage()}</Text>
            </View>

            {/* Plan selector */}
            <View style={styles.planRow}>
              {/* Monthly */}
              <TouchableOpacity
                style={[
                  styles.planCard,
                  { backgroundColor: Colors.surface, borderColor: Colors.border },
                  selectedCycle === 'monthly' && { backgroundColor: `${Colors.secondary}12`, borderColor: Colors.secondary },
                ]}
                onPress={() => { hapticTap(); setSelectedCycle('monthly'); }}
                activeOpacity={0.8}
              >
                {selectedCycle === 'monthly' && (
                  <View style={styles.planCheck}>
                    <Ionicons name="checkmark-circle" size={18} color={Colors.secondary} />
                  </View>
                )}
                <Text style={[styles.planCycle, { color: Colors.textMuted }, selectedCycle === 'monthly' && styles.planCycleActive]}>Monthly</Text>
                <Text style={[styles.planPrice, { color: Colors.textPrimary }, selectedCycle === 'monthly' && styles.planPriceActive]} numberOfLines={2}>
                  {monthlyDisplay}
                </Text>
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>/month</Text>
              </TouchableOpacity>

              {/* Yearly — most popular with price anchoring */}
              <TouchableOpacity
                style={[
                  styles.planCard,
                  styles.planCardYearly,
                  { backgroundColor: Colors.surface, borderColor: Colors.border },
                  selectedCycle === 'yearly' && { backgroundColor: `${Colors.secondary}12`, borderColor: Colors.secondary },
                ]}
                onPress={() => { hapticTap(); setSelectedCycle('yearly'); }}
                activeOpacity={0.8}
              >
                <View style={styles.badgeWrap} pointerEvents="none">
                  <View style={[styles.saveBadge, { backgroundColor: Colors.secondary }]}>
                    <Text style={[styles.saveBadgeText, { color: Colors.primaryDark }]} numberOfLines={1}>SAVE {yearlyDiscount.percent}%</Text>
                  </View>
                </View>
                {selectedCycle === 'yearly' && (
                  <View style={styles.planCheck}>
                    <Ionicons name="checkmark-circle" size={18} color={Colors.secondary} />
                  </View>
                )}
                <Text style={[styles.planCycle, { color: Colors.textMuted }, selectedCycle === 'yearly' && styles.planCycleActive]}>Yearly</Text>
                {/* Price anchoring: show monthly equivalent prominently */}
                <Text style={[styles.planPrice, { color: Colors.textPrimary }, selectedCycle === 'yearly' && styles.planPriceActive]} numberOfLines={2}>
                  {yearlyMonthlyEq}
                </Text>
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>/month</Text>
                <Text style={[styles.planBilled, { color: Colors.textMuted }]}>(Billed {yearlyDisplay}/yr)</Text>
              </TouchableOpacity>

              {/* Lifetime — ultimate choice */}
              <TouchableOpacity
                style={[
                  styles.planCard,
                  { backgroundColor: Colors.surface, borderColor: Colors.border },
                  selectedCycle === 'lifetime' && { backgroundColor: `${Colors.secondary}12`, borderColor: Colors.secondary },
                ]}
                onPress={() => { hapticTap(); setSelectedCycle('lifetime'); }}
                activeOpacity={0.8}
              >
                <View style={styles.badgeWrap} pointerEvents="none">
                  <View style={[styles.saveBadge, styles.lifetimeBadge, { backgroundColor: Colors.secondary }]}>
                    <Text style={[styles.saveBadgeText, { color: Colors.primaryDark }]} numberOfLines={1}>BEST DEAL</Text>
                  </View>
                </View>
                {selectedCycle === 'lifetime' && (
                  <View style={styles.planCheck}>
                    <Ionicons name="checkmark-circle" size={18} color={Colors.secondary} />
                  </View>
                )}
                <Text style={[styles.planCycle, { color: Colors.textMuted }, selectedCycle === 'lifetime' && styles.planCycleActive]}>Lifetime</Text>
                <Text style={[styles.planPrice, { color: Colors.textPrimary }, selectedCycle === 'lifetime' && styles.planPriceActive]} numberOfLines={2}>
                  {lifetimeDisplay}
                </Text>
                <Text style={[styles.planSub, { color: Colors.textMuted }]}>one time</Text>
              </TouchableOpacity>
            </View>

            {/* CTAs — above the fold */}
            <View style={styles.actions}>
              {/* Trial CTA — annual plan hero: 7-day free trial via the
                  store-configured intro offer on the annual package. */}
              {selectedCycle === 'yearly' && (
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleStartTrial}
                  disabled={loading}
                  activeOpacity={0.85}
                >
                  <LinearGradient
                    colors={[Colors.secondary, CategoryColors.amber]}
                    start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                    style={styles.primaryBtnGrad}
                  >
                    {loading ? (
                      <ActivityIndicator color={Colors.primaryDark} />
                    ) : (
                      <>
                        <View style={styles.btnIcon}>
                          <Ionicons name="gift-outline" size={18} color={Colors.primaryDark} />
                        </View>
                        <Text style={[styles.primaryBtnText, { color: Colors.primaryDark }]}>
                          Start 7-day free trial — then {yearlyDisplay}/yr
                        </Text>
                      </>
                    )}
                  </LinearGradient>
                </TouchableOpacity>
              )}
              {/* Primary: Subscribe (highlighted) */}
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handlePurchase}
                disabled={loading}
                activeOpacity={0.85}
              >
                <LinearGradient
                  colors={[Colors.secondary, CategoryColors.amber]}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
                  style={styles.primaryBtnGrad}
                >
                  {loading ? (
                    <ActivityIndicator color={Colors.primaryDark} />
                  ) : (
                    <>
                      <View style={styles.btnIcon}>
                        <Ionicons name="flash" size={18} color={Colors.primaryDark} />
                      </View>
                      <Text style={[styles.primaryBtnText, { color: Colors.primaryDark }]}>
                        {selectedCycle === 'lifetime'
                          ? `Get Lifetime Access — ${lifetimeDisplay}`
                          : selectedCycle === 'monthly' 
                            ? `Subscribe — ${monthlyDisplay}/mo`
                            : `Subscribe — ${yearlyMonthlyEq}/mo`}
                      </Text>
                    </>
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </View>

            {/* Trust badge & fine print */}
            <View style={styles.trustSection}>
              <View style={styles.trustBadgeRow}>
                <Ionicons name="lock-closed" size={12} color={Colors.textMuted} />
                <Text style={[styles.trustBadge, { color: Colors.textMuted }]}>
                  Secure payment · Cancel anytime in {isIOS ? 'App Store' : 'Google Play'}
                </Text>
              </View>
              <Text style={[styles.fineprint, { color: Colors.textMuted }]}>
                {selectedCycle === 'lifetime'
                  ? `One-time payment · No recurring charges`
                  : selectedCycle === 'yearly'
                    ? `Billed annually at ${yearlyDisplay} · Auto-renews`
                    : `${monthlyDisplay}/month · Auto-renews`}
              </Text>
              <Text style={[styles.fineprint, { color: Colors.textMuted }]}>
                General information from official sources only — not migration advice. For advice about your situation, consult a registered migration agent (OMARA register).
              </Text>
            </View>

            {/* Subscription legal links */}
            <View style={styles.legalLinks}>
              <TouchableOpacity onPress={async () => {
                hapticTap();
                setLoading(true);
                const result = await restorePurchases();
                setLoading(false);
                if (result.restored) { hapticSuccess(); await syncSubscriptionStatus(); onClose(); }
                Alert.alert(result.restored ? 'Restored ✓' : 'Not Found', result.message);
              }}>
                <Text style={[styles.legalLinkText, {color: Colors.accent}]}>Restore Purchases</Text>
              </TouchableOpacity>
              <Text style={[styles.legalSeparator, {color: Colors.textPrimary}]}>·</Text>
              <TouchableOpacity onPress={() => void openExternalUrl('https://jsmglobal.xyz/migration-privacy.html')}>
                <Text style={[styles.legalLinkText, {color: Colors.textPrimary}]}>Privacy Policy</Text>
              </TouchableOpacity>
              {isIOS && (
                <>
                  <Text style={[styles.legalSeparator, {color: Colors.textPrimary}]}>·</Text>
                  <TouchableOpacity onPress={() => void openExternalUrl('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/')}>
                    <Text style={[styles.legalLinkText, {color: Colors.textPrimary}]}>Terms of Use (EULA)</Text>
                  </TouchableOpacity>
                </>
              )}
              <Text style={[styles.legalSeparator, {color: Colors.textPrimary}]}>·</Text>
              <TouchableOpacity onPress={async () => {
                hapticTap();
                const result = await manageSubscription();
                if (!result.opened) {
                  Alert.alert('Unable to Open Subscription', result.message);
                }
              }}>
                <Text style={[styles.legalLinkText, {color: Colors.textPrimary}]}>Manage Subscriptions</Text>
              </TouchableOpacity>
            </View>

            {/* Benefits — below the fold as supporting detail */}
            <View style={styles.benefitsDivider}>
              <View style={[styles.benefitsDividerLine, { backgroundColor: Colors.border }]} />
              <Text style={[styles.benefitsDividerText, { color: Colors.textMuted }]}>What you get</Text>
              <View style={[styles.benefitsDividerLine, { backgroundColor: Colors.border }]} />
            </View>
            <View style={[styles.benefits, { borderColor: Colors.border }]}>
              {BENEFITS.map(({ icon, title, text }) => (
                <View key={title} style={styles.benefitRow}>
                  <View style={[styles.benefitIcon, { backgroundColor: `${Colors.secondary}15` }]}>
                    <Ionicons name={icon as any} size={14} color={Colors.secondary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.benefitTitle, { color: Colors.textPrimary }]}>{title}</Text>
                    <Text style={[styles.benefitText, { color: Colors.textSecondary }]}>{text}</Text>
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  modal: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: 48,
    maxHeight: '92%',
  },
  handle: {
    width: 40, height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: Spacing.lg,
  },
  closeBtn: {
    position: 'absolute',
    top: Spacing.xl,
    right: Spacing.lg,
    zIndex: 10,
    width: 32, height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Social Proof */
  socialProof: {
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  socialProofText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
    textAlign: 'center',
  },

  /* Hero */
  hero: { alignItems: 'center', paddingTop: Spacing.sm, paddingBottom: Spacing.md },
  heroIcon: {
    width: 52, height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  heroTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.extraBold,
    textAlign: 'center',
    marginBottom: Spacing.xs,
  },
  heroSub: {
    fontSize: FontSize.xs,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: Spacing.xl,
  },

  /* Plan cards */
  planRow: {
    flexDirection: 'row',
    gap: Spacing.md,
    marginBottom: Spacing.md,
  },
  planCard: {
    flex: 1,
    borderRadius: Radius.xl,
    borderWidth: 2,
    padding: Spacing.sm,
    alignItems: 'center',
    paddingTop: Spacing.xl,
    position: 'relative',
    minHeight: 110,
    justifyContent: 'center',
  },
  planCardYearly: {
  },
  planCardActive: {},
  planCheck: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
  },
  badgeWrap: {
    position: 'absolute',
    top: -10,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 2,
  },
  saveBadge: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: Radius.full,
    maxWidth: '95%',
  },
  lifetimeBadge: {
  },
  saveBadgeText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.4,
  },
  planCycle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  planCycleActive: { },
  planPrice: {
    // Prices must NEVER ellipsize: no flexShrink, no single-line clamp —
    // the text may wrap ("AUD" / "$199.99") inside the narrow plan card.
    fontSize: FontSize.lg,
    fontWeight: FontWeight.extraBold,
    flexShrink: 0,
    textAlign: 'center',
    width: '100%',
  },
  planPriceActive: { },
  planSub: {
    fontSize: 10,
    marginTop: 1,
  },
  planBilled: {
    fontSize: 9,
    marginTop: 2,
    opacity: 0.8,
  },

  /* Benefits */
  benefitsDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.lg,
    marginBottom: Spacing.md,
  },
  benefitsDividerLine: {
    flex: 1,
    height: 1,
  },
  benefitsDividerText: {
    fontSize: FontSize.xs,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  benefits: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.md,
    gap: Spacing.sm,
    marginBottom: Spacing.xl,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  benefitIcon: {
    width: 24, height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  benefitTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semiBold,
    marginBottom: 2,
  },
  benefitText: {
    flex: 1,
    fontSize: FontSize.xs,
    lineHeight: 17,
  },

  /* Actions */
  actions: { gap: Spacing.sm, marginBottom: Spacing.sm },
  primaryBtn: {
    borderRadius: Radius.lg,
    overflow: 'hidden',
  },
  primaryBtnGrad: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md + 4,
    // Horizontal padding keeps the icon and text off the button edges;
    // without it the trial CTA ran edge-to-edge and clipped its icon.
    paddingHorizontal: Spacing.lg,
  },
  btnIcon: { flexShrink: 0 },
  primaryBtnText: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
    // Shrink-and-wrap (never single-line-clipped): long CTA strings that
    // embed a price wrap to a second line instead of running off the edge.
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'center',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    borderRadius: Radius.lg,
    borderWidth: 1.5,
    paddingVertical: Spacing.md,
  },
  secondaryBtnText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semiBold,
  },

  /* Trust & Fine print */
  trustSection: {
    alignItems: 'center',
    gap: 4,
    marginBottom: Spacing.xs,
  },
  trustBadge: {
    fontSize: FontSize.xs,
    textAlign: 'center',
  },
  trustBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  fineprint: {
    fontSize: 10,
    textAlign: 'center',
    lineHeight: 14,
  },
  legalLinks: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: Spacing.sm,
    flexWrap: 'wrap',
  },
  legalLinkText: {
    fontSize: FontSize.xs,
    textDecorationLine: 'underline',
  },
  legalSeparator: {
    fontSize: FontSize.xs,
    marginHorizontal: 6,
  },
});

export default PaywallModal;
