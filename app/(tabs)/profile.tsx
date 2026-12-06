import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  ScrollView,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  Alert,
  ActivityIndicator,
  AppState,
  Modal,
  Platform,
  Switch,
  Keyboard,
  Linking,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { getProfile, saveProfile } from '../../utils/storage';
import { UserProfile, JourneyEntry, JourneyStageKey, JourneyVisaType } from '../../constants/types';
import { Colors, Spacing, Radius, FontSize, FontWeight, CategoryColors, Gradients, OnDark, Scrim, MinTouch, FontFamily } from '../../constants/theme';
import { useColors, useTheme } from '../../constants/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { restorePurchases, getRevenueCatUserId, syncSubscriptionStatus, manageSubscription, getSubscriptionStatus, SubscriptionStatus } from '../../utils/iap';
import PaywallModal from '../../components/PaywallModal';
import { tap as hapticTap, success as hapticSuccess } from '../../utils/haptics';
import { openExternalUrl } from '../../utils/openExternalUrl';
import { shareReferral } from '../../utils/growth';
import {
  applyNotificationPreferences,
  preferencesFromProfile,
  notificationStatesFromProfile,
  getNotificationPermissionState,
  enableNotifications,
  type NotificationPermissionState,
} from '../../utils/notifications';
import { getWatchlistUid } from '../../utils/firebaseAuth';
import type { SkilledOccupation } from '../../constants/skilledOccupations';
import { getSkilledOccupations, searchOccupations } from '../../utils/skilledOccupations';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { canAddJourneyEntry, canAddStateSubscription } from '../../utils/paywall';
import { askToRate } from '../../utils/rateApp';
import { Sentry } from '../../utils/sentry';
import { generateJourneyPDF, sharePDF } from '../../utils/pdfExport';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';

const SUPPORT_EMAIL = 'support@jsmglobal.xyz';

const JOURNEY_STAGES: Array<{ key: JourneyStageKey; label: string; desc: string }> = [
  { key: 'assess', label: 'Skills Assessment', desc: 'Skills assessment & English test preparation' },
  { key: 'eoi',    label: 'EOI Submitted',     desc: 'Expression of Interest on SkillSelect' },
  { key: 'invite', label: 'Invited (ITA)',      desc: 'Received Invitation to Apply' },
  { key: 'apply',  label: 'Application Lodged', desc: 'Lodge visa application with Home Affairs' },
  { key: 'grant',  label: 'Visa Granted',       desc: '\uD83C\uDF89 Visa granted \u2014 welcome to Australia!' },
];

const VISA_TYPES: JourneyVisaType[] = ['189', '190', '491', '186', '482', '408', 'Other'];
const STATE_OPTS = ['Federal', 'NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

const VISA_COLORS: Record<string, string> = {
  '189': CategoryColors.cyan, '190': CategoryColors.green, '491': CategoryColors.amber,
  '186': CategoryColors.pink, '482': CategoryColors.purple, '408': CategoryColors.orange, 'Other': CategoryColors.slate,
};
function visaColor(v: string) { return VISA_COLORS[v] ?? CategoryColors.slate; }

function getAppVersionLabel(): string {
  const nativeVersion = Constants.nativeApplicationVersion;
  const nativeBuild = Constants.nativeBuildVersion;
  if (nativeVersion) return nativeBuild ? `v${nativeVersion} (${nativeBuild})` : `v${nativeVersion}`;
  if (Platform.OS === 'web' || __DEV__) return 'Local preview';
  return Constants.expoConfig?.version ? `v${Constants.expoConfig.version}` : 'Version unavailable';
}

/** "12 Jan 2027" — for subscription renewal/expiry dates from RevenueCat. */
function formatSubDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatJourneyDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return iso; }
}
function parseInputDate(input: string): string | null {
  const match = input.trim().match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function dateToInput(iso: string): string {
  const calendarDate = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (calendarDate) return `${calendarDate[3]}/${calendarDate[2]}/${calendarDate[1]}`;

  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  } catch { return iso; }
}
function daysBetween(a: string, b: string): number {
  return Math.round(Math.abs(new Date(b).getTime() - new Date(a).getTime()) / 86400000);
}
function daysLabel(n: number): string {
  if (n < 31) return `${n}d`;
  if (n < 365) return `${Math.round(n / 30.5)}mo`;
  return `${(n / 365).toFixed(1)}yr`;
}

// Age Bracket Alerts (v1.0 — local-only storage, no Firebase sync yet)
function calculateAgeBracketAlert(birthDateISO: string | undefined): {
  currentAge: number;
  nextMilestone: number;
  daysUntilMilestone: number;
  alert: string | null;
} | null {
  if (!birthDateISO) return null;

  try {
    const birthDate = new Date(birthDateISO);
    const today = new Date();
    const thisYearBirthday = new Date(today.getFullYear(), birthDate.getMonth(), birthDate.getDate());

    let currentAge = today.getFullYear() - birthDate.getFullYear();
    if (today < thisYearBirthday) currentAge--;

    // Critical milestones: 33, 40, 45
    const milestones = [33, 40, 45];
    let nextMilestone = milestones.find(m => m > currentAge) || 45;

    // Calculate next milestone birthday
    const nextMilestoneBirthday = new Date(
      currentAge === nextMilestone - 1 ? today.getFullYear() : today.getFullYear() + (nextMilestone - currentAge),
      birthDate.getMonth(),
      birthDate.getDate()
    );

    const daysUntil = Math.ceil((nextMilestoneBirthday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    let alert: string | null = null;
    if (currentAge >= 45) {
      alert = 'ℹ️ Age 45+ milestone reached';
    } else if (daysUntil <= 30) {
      alert = `⚠️ Turning ${nextMilestone} in ${daysLabel(daysUntil)}`;
    } else if (daysUntil <= 90) {
      alert = `📌 Age ${nextMilestone} milestone in ${daysLabel(daysUntil)}`;
    }

    return { currentAge, nextMilestone, daysUntilMilestone: daysUntil, alert };
  } catch {
    return null;
  }
}

export default function ProfileScreen() {
  const Colors = useColors();
  const { isDark, setLightMode } = useTheme();
  const [profile, setProfile] = useState<UserProfile>({
    name: '',
    anzscoCode: '',
    isPremium: false,
    subscribedStates: [],
    subscribedOccupation: '',
    journeyStage: 0,
    journeyEntries: [],
    pinnedStates: [],
    onboardingComplete: false,
  });
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [showPaywall, setShowPaywall] = useState(false);
  // Subscription truth comes from RevenueCat (getSubscriptionStatus),
  // NOT the home-grown Firestore billing ledger (utils/billing) whose
  // locally-computed expiry produced the on-device "Renews in 0 days"
  // defect: its status came back 'expired' with 0 days while the old
  // banner only special-cased 'expiring_soon', so an expired record
  // rendered as "Renews in 0 days" under a green Premium card.
  const [subStatus, setSubStatus] = useState<SubscriptionStatus | null>(null);
  const [rcUserId, setRcUserId] = useState<string>('');
  const [restoring, setRestoring] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  // Journey
  const [journeyEntries, setJourneyEntries] = useState<JourneyEntry[]>([]);
  const [allOccupations, setAllOccupations] = useState<SkilledOccupation[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddJourney, setShowAddJourney] = useState(false);
  const [newVisa, setNewVisa] = useState<JourneyVisaType>('189');
  const [newState, setNewState] = useState('Federal');
  const [newAnzsco, setNewAnzsco] = useState('');
  const [occQuery, setOccQuery] = useState('');
  const [selectedJourneyOcc, setSelectedJourneyOcc] = useState<SkilledOccupation | null>(null);
  const [showDateModal, setShowDateModal] = useState(false);
  const [dateTarget, setDateTarget] = useState<{ entryId: string; stageKey: JourneyStageKey } | null>(null);
  const [dateInput, setDateInput] = useState('');
  const [showBirthDatePicker, setShowBirthDatePicker] = useState(false);
  const [birthDateInput, setBirthDateInput] = useState('');
  const [permState, setPermState] = useState<NotificationPermissionState | 'unknown'>('unknown');
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const adminTapCount = useRef(0);
  const adminTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleAvatarTap = () => {
    adminTapCount.current += 1;
    if (adminTapTimer.current) clearTimeout(adminTapTimer.current);
    adminTapTimer.current = setTimeout(() => { adminTapCount.current = 0; }, 2000);
    if (adminTapCount.current >= 5) {
      adminTapCount.current = 0;
      router.push('/admin/login' as any);
    }
  };

  useEffect(() => {
    getProfile().then((p) => {
      setProfile(p);
      setJourneyEntries(p.journeyEntries ?? []);
      if (p.birthDate) {
        setBirthDateInput(dateToInput(p.birthDate));
      }
      if (p.isPremium) {
        getSubscriptionStatus().then(setSubStatus).catch(() => {});
      }
    }).catch(() => {});
    getRevenueCatUserId().then(setRcUserId).catch(() => {});
    getNotificationPermissionState().then(setPermState).catch(() => {});
    getSkilledOccupations()
      .then((snapshot) => setAllOccupations(snapshot.items))
      .catch((err) => console.warn('[profile] Occupations refresh failed:', err));

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      // The user may have changed the OS permission in Settings — refresh
      // the Notification Preferences status row when they come back.
      void getNotificationPermissionState().then(setPermState).catch(() => {});
      void getSkilledOccupations()
        .then((snapshot) => setAllOccupations(snapshot.items))
        .catch((err) => console.warn('[profile] Occupations refresh failed:', err));
      void syncSubscriptionStatus()
        .then(() => getProfile())
        .then(setProfile)
        .catch((err) => console.warn('[profile] Subscription refresh failed:', err));
    });
    return () => appStateSubscription.remove();
  }, []);

  // Refresh profile after paywall closes (purchase may have set isPremium)
  const handlePaywallClose = async () => {
    setShowPaywall(false);
    await syncSubscriptionStatus();
    const updated = await getProfile();
    setProfile(updated);
    if (updated.isPremium) {
      getSubscriptionStatus().then(setSubStatus).catch(() => {});
    } else {
      setSubStatus(null);
    }
  };

  // ── Notification Preferences ──────────────────────────────────────────
  // Every toggle persists to the profile AND reconciles the device's FCM
  // topic subscriptions immediately, so what Profile shows is what the
  // backend can actually target.
  const updateNotifPref = async (patch: Partial<UserProfile>) => {
    hapticTap();
    const nextProfile = { ...profile, ...patch };
    setProfile(nextProfile);
    try { await saveProfile(patch); } catch {}
    try {
      await applyNotificationPreferences(
        preferencesFromProfile(nextProfile),
        notificationStatesFromProfile(nextProfile),
      );
    } catch {}
  };

  const handleEnableNotifications = async () => {
    hapticTap();
    if (permState === 'denied') {
      // After a denial the OS will not show the prompt again — the only
      // re-enable path is the system Settings app.
      try { await Linking.openSettings(); } catch {}
      return;
    }
    try {
      const [userId, rcId] = await Promise.all([
        getWatchlistUid().catch(() => undefined),
        getRevenueCatUserId().catch(() => undefined),
      ]);
      await enableNotifications(
        notificationStatesFromProfile(profile),
        userId ?? undefined,
        rcId ?? undefined,
        preferencesFromProfile(profile),
      );
    } catch {}
    getNotificationPermissionState().then(setPermState).catch(() => {});
  };

  const saveName = async () => {
    Keyboard.dismiss();
    const trimmed = nameInput.trim();
    try {
      await saveProfile({ name: trimmed });
      setProfile({ ...profile, name: trimmed });
      setEditingName(false);
    } catch (e) {
      Alert.alert('Could not save', 'Your name could not be saved. Please try again.');
    }
  };

  const handleUpgrade = () => setShowPaywall(true);

  const handleManagePlans = () => {
    hapticTap();
    setShowPaywall(true);
  };

  const handleReportBug = async () => {
    hapticTap();
    const subject = encodeURIComponent(`MigrateAU bug report (${getAppVersionLabel()})`);
    const body = encodeURIComponent([
      'Hi MigrateAU team,',
      '',
      'I found an issue or bug in the app.',
      '',
      `App version: ${getAppVersionLabel()}`,
      `Account ID: ${rcUserId || 'unknown'}`,
      `Platform: ${Platform.OS}`,
      '',
      'What happened:',
      '',
      'Steps to reproduce:',
      '',
    ].join('\n'));
    const opened = await openExternalUrl(`mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`);
    if (!opened) {
      Alert.alert('Report issue or bug', `Please email ${SUPPORT_EMAIL} with the details above.`);
    }
  };

  // Journey helpers
  const addJourneyEntry = async () => {
    // Check if user has exceeded journey entry limit
    if (!canAddJourneyEntry(profile)) {
      setShowPaywall(true);
      return;
    }

    const occ = selectedJourneyOcc;
    const entry: JourneyEntry = {
      id: Date.now().toString(),
      visaType: newVisa,
      anzscoCode: occ?.anzsco || undefined,
      occupationName: occ?.name || undefined,
      state: newState === 'Federal' ? undefined : newState,
      currentStage: 0,
      stageDates: {},
      createdAt: new Date().toISOString(),
    };
    const updated = [...journeyEntries, entry];
    setJourneyEntries(updated);
    await saveProfile({ journeyEntries: updated });
    setShowAddJourney(false);
    setNewVisa('189'); setNewState('Federal'); setNewAnzsco(''); setOccQuery(''); setSelectedJourneyOcc(null);
    setExpandedId(entry.id);
    hapticSuccess();
  };

  const journeyOccResults = useMemo(
    () => (occQuery.trim() ? searchOccupations(allOccupations, occQuery, 8) : []),
    [allOccupations, occQuery]
  );

  const deleteJourneyEntry = (id: string) => {
    Alert.alert('Remove Journey', 'Remove this visa application journey?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: async () => {
          const updated = journeyEntries.filter((e) => e.id !== id);
          setJourneyEntries(updated);
          await saveProfile({ journeyEntries: updated });
          if (expandedId === id) setExpandedId(null);
        },
      },
    ]);
  };

  const advanceStage = async (entryId: string, stage: number) => {
    const updated = journeyEntries.map((e) =>
      e.id === entryId ? { ...e, currentStage: stage } : e
    );
    setJourneyEntries(updated);
    await saveProfile({ journeyEntries: updated });
    hapticSuccess();
  };

  const persistStageDate = async (
    entryId: string,
    stageKey: JourneyStageKey,
    iso: string | undefined
  ) => {
    const updated = journeyEntries.map((e) =>
      e.id === entryId
        ? { ...e, stageDates: { ...e.stageDates, [stageKey]: iso } }
        : e
    );
    setJourneyEntries(updated);
    await saveProfile({ journeyEntries: updated });
    hapticSuccess();
  };

  const handleExportPDF = async () => {
    if (!profile) return;

    if (!profile.isPremium) {
      setShowPaywall(true);
      return;
    }

    const pdfContent = generateJourneyPDF(profile);
    const shared = await sharePDF(pdfContent, profile);

    if (shared && Platform.OS === 'web') {
      Alert.alert('📄 Journey Exported', 'Your visa journey summary has been downloaded.');
    } else if (!shared) {
      Alert.alert('Export Unavailable', 'Could not export your journey right now. Please try again.');
    }
  };

  const openDateModal = (entryId: string, stageKey: JourneyStageKey) => {
    const entry = journeyEntries.find((e) => e.id === entryId);
    const existing = entry?.stageDates?.[stageKey];
    const initial = existing ? new Date(existing) : new Date();

    if (Platform.OS === 'android') {
      // Android: open native dialog directly, no JS modal needed
      DateTimePickerAndroid.open({
        value: initial,
        mode: 'date',
        maximumDate: new Date(),
        onChange: (event, selected) => {
          if (event.type === 'set' && selected) {
            const iso = selected.toISOString().split('T')[0];
            persistStageDate(entryId, stageKey, iso);
          }
        },
      });
      return;
    }

    // iOS: render inline spinner inside modal
    setDateTarget({ entryId, stageKey });
    setDateInput(existing ? dateToInput(existing) : dateToInput(initial.toISOString()));
    setShowDateModal(true);
  };

  const saveStageDateInput = async () => {
    if (!dateTarget) return;
    const iso = parseInputDate(dateInput);
    if (!iso && dateInput.trim()) {
      Alert.alert('Invalid date', 'Please pick a date');
      return;
    }
    await persistStageDate(dateTarget.entryId, dateTarget.stageKey, iso ?? undefined);
    setShowDateModal(false);
  };

  const saveBirthDate = async (inputStr: string) => {
    if (!inputStr.trim()) {
      // Clear birthdate
      const updated = { ...profile, birthDate: undefined };
      setProfile(updated);
      await saveProfile({ birthDate: undefined });
      setBirthDateInput('');
      setShowBirthDatePicker(false);
      return;
    }

    const iso = parseInputDate(inputStr);
    if (!iso) {
      Alert.alert('Invalid date', 'Please enter a valid date (DD/MM/YYYY)');
      return;
    }

    // Verify it's a past date
    if (new Date(iso) > new Date()) {
      Alert.alert('Invalid date', 'Birth date must be in the past');
      return;
    }

    const updated = { ...profile, birthDate: iso };
    setProfile(updated);
    await saveProfile({ birthDate: iso });
    setBirthDateInput(dateToInput(iso));
    setShowBirthDatePicker(false);
  };

  const openBirthDatePicker = (existingIso?: string) => {
    const initial = existingIso ? new Date(existingIso) : new Date(1990, 0, 1);
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: initial,
        mode: 'date',
        maximumDate: new Date(),
        onChange: (event, selected) => {
          if (event.type === 'set' && selected) {
            saveBirthDate(dateToInput(selected.toISOString()));
          }
        },
      });
    } else {
      setBirthDateInput(existingIso ? dateToInput(existingIso) : '');
      setShowBirthDatePicker(true);
    }
  };

  const handleCopyUserId = async () => {
    if (!rcUserId) return;
    hapticTap();
    await Clipboard.setStringAsync(rcUserId);
    Alert.alert('Copied!', 'Your Account ID has been copied to clipboard.');
  };

  const handleRestore = async () => {
    setRestoring(true);
    try {
      const result = await restorePurchases();
      if (result.restored) {
        await syncSubscriptionStatus();
        const updated = await getProfile();
        setProfile(updated);
      }
      Alert.alert(result.restored ? 'Restored ✓' : 'Not Found', result.message);
    } finally {
      setRestoring(false);
    }
  };

  const handleManageSubscription = async () => {
    hapticTap();
    const result = await manageSubscription();
    if (!result.opened) {
      Alert.alert('Unable to Open Subscription', result.message);
    }
  };

  const initials = profile.name
    ? profile.name.trim().split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2)
    : '?';

  return (
    <View style={{ flex: 1, backgroundColor: Colors.background }}>
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 100 }}
      keyboardShouldPersistTaps="handled"
    >
      {/* Header with avatar */}
      <LinearGradient
        colors={Gradients.profileHeader}
        style={[styles.header, { paddingTop: insets.top + 60 }]}
      >
        {/* Decorative orb */}
        <View style={styles.headerOrb} />

        <TouchableOpacity style={styles.avatarWrap} onPress={handleAvatarTap} activeOpacity={0.8}>
          <LinearGradient colors={[Colors.secondary, CategoryColors.amber]} style={styles.avatar}>
            <Text style={[styles.avatarText, { color: Colors.primaryDark }]}>{initials}</Text>
          </LinearGradient>
          {profile.isPremium && (
            <View style={styles.premiumBadgeSmall}>
              <Ionicons name="star" size={10} color={Colors.primaryDark} />
            </View>
          )}
        </TouchableOpacity>

        {editingName ? (
          <View style={styles.nameEditRow}>
            <TextInput
              style={[styles.nameInput, { color: Colors.white, borderBottomColor: OnDark.textMuted }]}
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Your name"
              placeholderTextColor={OnDark.textMuted}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={saveName}
            />
            <TouchableOpacity onPress={saveName} style={[styles.saveBtn, { backgroundColor: Colors.secondary }]}>
              <Text style={[styles.saveBtnText, { color: Colors.primaryDark }]}>Save</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            onPress={() => { setNameInput(profile.name); setEditingName(true); }}
            style={styles.nameRow}
          >
            <Text style={[styles.profileName, { color: Colors.white }]}>{profile.name || 'Tap to set your name'}</Text>
            <Ionicons name="pencil" size={14} color={OnDark.icon} />
          </TouchableOpacity>
        )}

        <View style={styles.planBadge}>
          {profile.isPremium
            ? /* Passive status badge — NOT an entry point. 2.6.0 had THREE
                 tappable routes to the same paywall on this one screen
                 (this pill, the banner card, its Manage Plans button, plus
                 a settings row); 2.7.0 keeps exactly ONE: the subscription
                 card below. */
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.xs }}>
                <Ionicons name="star" size={12} color={Colors.secondary} />
                <Text style={[styles.planText, { color: Colors.white }]}>Premium Member</Text>
              </View>
            : <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.xs }}>
                  <Ionicons name="person-outline" size={12} color={OnDark.textStrong} />
                  <Text style={[styles.planText, { color: Colors.white }]}>Free Plan</Text>
                </View>
                <TouchableOpacity
                  onPress={handleUpgrade}
                  style={[styles.subscribeNowBtn, { backgroundColor: Colors.secondary }]}
                >
                  <Text style={[styles.subscribeNowText, { color: Colors.primaryDark }]}>Upgrade Now</Text>
                </TouchableOpacity>
              </>
          }
        </View>

      </LinearGradient>

      {/* My Journey */}
      <View style={styles.section}>
        <View style={jStyles.sectionHeader}>
          <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>My Journey</Text>
          <View style={jStyles.headerActions}>
            {journeyEntries.length > 0 && profile?.isPremium && (
              <TouchableOpacity style={[jStyles.exportBtn, { backgroundColor: Colors.surface }]} onPress={handleExportPDF} activeOpacity={0.8}>
                <Ionicons name="document-outline" size={14} color={Colors.secondary} />
                <Text style={[jStyles.exportBtnText, {color: Colors.textPrimary}]}>Export</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[jStyles.addBtn, { backgroundColor: Colors.secondary }]} onPress={() => setShowAddJourney(true)} activeOpacity={0.8}>
              <Ionicons name="add" size={15} color={Colors.primaryDark} />
              <Text style={[jStyles.addBtnText, { color: Colors.primaryDark }]}>Add</Text>
            </TouchableOpacity>
          </View>
        </View>

        {journeyEntries.length === 0 && (
          <TouchableOpacity style={[jStyles.emptyCard, { backgroundColor: Colors.surface, borderColor: Colors.border }]} onPress={() => setShowAddJourney(true)} activeOpacity={0.8}>
            <Ionicons name="map-outline" size={28} color={Colors.textMuted} />
            <Text style={[jStyles.emptyTitle, {color: Colors.textPrimary}]}>Track your visa journey</Text>
            <Text style={[jStyles.emptyDesc, {color: Colors.textPrimary}]}>Add a visa application to track your progress and key milestone dates</Text>
          </TouchableOpacity>
        )}

        {journeyEntries.map((entry) => {
          const isOpen = expandedId === entry.id;
          const color = visaColor(entry.visaType);
          return (
            <View key={entry.id} style={[jStyles.entryCard, isOpen && { borderColor: color }]}>
              {/* Card header */}
              <TouchableOpacity
                style={jStyles.entryHeader}
                onPress={() => { hapticTap(); setExpandedId(isOpen ? null : entry.id); }}
                activeOpacity={0.8}
              >
                <View style={[jStyles.visaBadge, { backgroundColor: `${color}22`, borderColor: color }]}>
                  <Text style={[jStyles.visaBadgeText, { color }]}>SC {entry.visaType}</Text>
                </View>
                {entry.state && (
                  <View style={jStyles.stateBadge}>
                    <Text style={[jStyles.stateBadgeText, {color: Colors.textPrimary}]}>{entry.state}</Text>
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  {(entry.anzscoCode || entry.occupationName) && (
                    <Text style={[jStyles.entryAnzsco, {color: Colors.textPrimary}]} numberOfLines={1}>
                      {entry.anzscoCode}{entry.occupationName ? ` · ${entry.occupationName}` : ''}
                    </Text>
                  )}
                  <Text style={[jStyles.entryStage, { color: isOpen ? color : Colors.textSecondary }]} numberOfLines={1}>
                    {JOURNEY_STAGES[entry.currentStage]?.label ?? 'Skills Assessment'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => deleteJourneyEntry(entry.id)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons name="trash-outline" size={15} color={Colors.error} />
                </TouchableOpacity>
                <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={Colors.textMuted} />
              </TouchableOpacity>

              {/* Expanded stage list */}
              {isOpen && (
                <View style={jStyles.stageList}>
                  {JOURNEY_STAGES.map((stage, idx) => {
                    const isCompleted = idx < entry.currentStage;
                    const isCurrent   = idx === entry.currentStage;
                    const date    = entry.stageDates?.[stage.key];
                    const prevKey = idx > 0 ? JOURNEY_STAGES[idx - 1].key : null;
                    const prevDate = prevKey ? entry.stageDates?.[prevKey] : null;
                    const gap = date && prevDate ? daysBetween(prevDate, date) : null;
                    return (
                      <View key={stage.key} style={jStyles.stageRow}>
                        {/* Dot + line connector */}
                        <View style={jStyles.stageConnector}>
                          <View style={[
                            jStyles.stageDot,
                            isCompleted && { backgroundColor: Colors.success, borderColor: Colors.success },
                            isCurrent   && { backgroundColor: color,          borderColor: color },
                          ]}>
                            {isCompleted
                              ? <Ionicons name="checkmark" size={10} color={Colors.white} />
                              : <Text style={[jStyles.stageDotNum, isCurrent && { color: Colors.white }]}>{idx + 1}</Text>
                            }
                          </View>
                          {idx < JOURNEY_STAGES.length - 1 && (
                            <View style={[jStyles.stageLine, isCompleted && { backgroundColor: Colors.success }]} />
                          )}
                        </View>

                        {/* Stage content */}
                        <View style={jStyles.stageInfo}>
                          <TouchableOpacity
                            style={jStyles.stageNameRow}
                            onPress={() => advanceStage(entry.id, idx)}
                            activeOpacity={0.75}
                          >
                            <Text style={[
                              jStyles.stageName,
                              isCompleted && { color: Colors.success },
                              isCurrent   && { color, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
                            ]}>{stage.label}</Text>
                            {isCurrent && (
                              <View style={[jStyles.currentBadge, { backgroundColor: `${color}22`, borderColor: color }]}>
                                <Text style={[jStyles.currentBadgeText, { color }]}>Current</Text>
                              </View>
                            )}
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => openDateModal(entry.id, stage.key)} activeOpacity={0.7}>
                            {date ? (
                              <View style={jStyles.datePill}>
                                <Ionicons name="calendar-outline" size={11} color={Colors.accent} />
                                <Text style={[jStyles.datePillText, {color: Colors.textPrimary}]}>{formatJourneyDate(date)}</Text>
                                {gap !== null && (
                                  <View style={jStyles.gapPill}>
                                    <Text style={[jStyles.gapText, {color: Colors.textPrimary}]}>+{daysLabel(gap)}</Text>
                                  </View>
                                )}
                              </View>
                            ) : (
                              <Text style={[jStyles.addDateText, {color: Colors.textPrimary}]}>+ Add date</Text>
                            )}
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
      </View>

      {/* Age Bracket Alerts (v1.0 — local-only, premium feature) */}
      {profile.isPremium && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Age Bracket Alerts</Text>
          <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            {profile.birthDate ? (() => {
              const bracketAlert = calculateAgeBracketAlert(profile.birthDate);
              if (!bracketAlert) return <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Invalid birth date</Text>;

              return (
                <>
                  <View style={jStyles.bracketRow}>
                    <View>
                      <Text style={[jStyles.bracketLabel, {color: Colors.textPrimary}]}>Current Age</Text>
                      <Text style={[jStyles.bracketValue, {color: Colors.textPrimary}]}>{bracketAlert.currentAge}</Text>
                    </View>
                    <View>
                      <Text style={[jStyles.bracketLabel, {color: Colors.textPrimary}]}>Next Milestone</Text>
                      <Text style={[jStyles.bracketValue, {color: Colors.textPrimary}]}>{bracketAlert.nextMilestone}</Text>
                    </View>
                    <View>
                      <Text style={[jStyles.bracketLabel, {color: Colors.textPrimary}]}>Days Until</Text>
                      <Text style={[jStyles.bracketValue, {color: Colors.textPrimary}]}>{daysLabel(bracketAlert.daysUntilMilestone)}</Text>
                    </View>
                  </View>
                  {bracketAlert.alert && (
                    <View style={jStyles.bracketAlert}>
                      <Text style={[jStyles.bracketAlertText, {color: Colors.textPrimary}]}>{bracketAlert.alert}</Text>
                    </View>
                  )}
                  <TouchableOpacity
                    onPress={() => openBirthDatePicker(profile.birthDate)}
                    style={jStyles.editBirthDateBtn}
                  >
                    <Text style={[jStyles.editBirthDateText, {color: Colors.textPrimary}]}>Edit Birth Date</Text>
                  </TouchableOpacity>
                </>
              );
            })() : (
              <TouchableOpacity
                onPress={() => openBirthDatePicker()}
                style={jStyles.addBirthDateBtn}
              >
                <Ionicons name="calendar-outline" size={16} color={Colors.secondary} />
                <Text style={[jStyles.addBirthDateText, {color: Colors.textPrimary}]}>Add your birth date to track age milestones</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* Subscription card — THE single subscription entry point on this
          screen (2.7.0 consolidation). The whole card opens the paywall
          surface, which for a subscriber renders the subscription status
          view (plan, renewal/expiry, manage). All text comes from
          RevenueCat via getSubscriptionStatus — never from the old
          Firestore billing ledger. */}
      {profile.isPremium ? (
        <View style={styles.section}>
          <TouchableOpacity
            onPress={handleManagePlans}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Your Premium subscription — view plan, renewal and manage options"
          >
            <LinearGradient
              colors={Gradients.premium}
              style={styles.premiumCard}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
            >
              <View style={styles.premiumGlow} />
              <View style={styles.premiumLeft}>
                <View style={[styles.premiumIcon, { backgroundColor: CategoryColors.green + '33' }]}>
                  <Ionicons name="checkmark-circle" size={20} color={Colors.success} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.premiumTitle, {color: Colors.textPrimary}]}>
                    {subStatus?.planName ?? 'Premium Plan'}
                  </Text>
                  <Text style={[styles.premiumSub, {color: Colors.textPrimary}]}>
                    {subStatus?.isTrialPeriod && subStatus.expirationDate
                      ? `Free trial — ends ${formatSubDate(subStatus.expirationDate)}`
                      : subStatus?.expirationDate
                        ? subStatus.willRenew
                          ? `Renews ${formatSubDate(subStatus.expirationDate)}`
                          : `Expires ${formatSubDate(subStatus.expirationDate)}`
                        : 'Active subscription'}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={Colors.textSecondary} />
            </LinearGradient>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Settings rows */}
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Display</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          {/* Dark mode is FREE for everyone since 2.7.0 (a system setting,
              not a paid feature) — the toggle renders for all users. The
              old locked "Dark Mode — Premium" row for free users was a
              leftover gate the tester flagged. */}
          <View style={styles.settingRow}>
            <View style={styles.settingContent}>
              <Ionicons name={isDark ? 'moon-outline' : 'sunny-outline'} size={18} color={Colors.secondary} />
              <View style={styles.settingTextContainer}>
                <Text style={[styles.settingLabel, { color: Colors.textPrimary }]}>Dark Mode</Text>
                <Text style={[styles.settingValue, { color: Colors.textSecondary }]}>Use the dark app theme</Text>
              </View>
            </View>
            <Switch
              value={isDark}
              onValueChange={(darkOn) => { hapticTap(); setLightMode(!darkOn); }}
              trackColor={{ false: Colors.border, true: Colors.secondary + '70' }}
              thumbColor={isDark ? Colors.secondary : Colors.textMuted}
              accessibilityLabel="Dark mode"
            />
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Notification Preferences</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          {permState === 'denied' ? (
            <SettingRow
              icon="notifications-off-outline"
              label="Notifications are off"
              value="Open Settings to re-enable"
              onPress={handleEnableNotifications}
              showArrow
              stacked
            />
          ) : permState === 'undetermined' ? (
            <SettingRow
              icon="notifications-outline"
              label="Turn on notifications"
              value="Off"
              onPress={handleEnableNotifications}
              showArrow
            />
          ) : (
            /* Truthful status line (the OS permission is the real master
               gate) — and it is actionable: tapping opens the system
               settings page for this app, the only place the permission
               can actually be changed once granted. */
            <SettingRow
              icon="notifications-outline"
              label="Notifications"
              value={permState === 'granted' ? 'On' : '…'}
              onPress={() => { hapticTap(); void Linking.openSettings().catch(() => {}); }}
              showArrow={permState === 'granted'}
            />
          )}
          {/* Visa & law changes is MANDATORY (every approval publishes to
              the au_migration topic for every user) — so it is shown as
              information, NOT as a switch. 2.6.0 rendered a disabled
              toggle captioned "Always on", which is a contradiction: a
              control that cannot be changed is not a control. */}
          <SettingRow
            icon="scale-outline"
            label="Visa & law changes"
            value="Always on — law changes go to every user"
            stacked
          />
          {/* Category toggles — audited 6 Dec 2026: the scheduled-draft
              send path honours each draft's requestedTopic and the
              change-detection scrapers tag SkillSelect / processing-time
              / occupation-list drafts with exactly these topics, so the
              toggles gate real pushes. (The admin approval path still
              broadcasts to all users — see the release report.) The
              Daily briefing toggle WAS removed: no sender publishes to
              its topic at all (the briefing goes out via au_migration),
              so it changed nothing. */}
          <ToggleRow
            icon="mail-open-outline"
            label="SkillSelect rounds"
            subtitle="Invitation rounds and points cut-offs"
            value={profile.notifSkillselect ?? true}
            onValueChange={(v) => void updateNotifPref({ notifSkillselect: v })}
          />
          <ToggleRow
            icon="time-outline"
            label="Processing times"
            subtitle="Visa processing-time changes"
            value={profile.notifProcessingTimes ?? true}
            onValueChange={(v) => void updateNotifPref({ notifProcessingTimes: v })}
          />
          <ToggleRow
            icon="list-outline"
            label="Occupation list changes"
            subtitle="Occupations added or removed from skilled lists"
            value={profile.notifOccupationLists ?? true}
            onValueChange={(v) => void updateNotifPref({ notifOccupationLists: v })}
          />
          <ToggleRow
            icon="map-outline"
            label="State nominations"
            subtitle={
              notificationStatesFromProfile(profile).length > 0
                ? `For: ${notificationStatesFromProfile(profile).join(', ')}`
                : 'Pick states in the States tab to target these'
            }
            value={profile.notifStateNominations ?? true}
            onValueChange={(v) => void updateNotifPref({ notifStateNominations: v })}
          />
          <ToggleRow
            icon="mail-outline"
            label="Weekly digest"
            subtitle="A Friday summary of the week's updates — in addition to your alerts, not instead of them"
            value={profile.weeklyDigest ?? false}
            onValueChange={(v) => void updateNotifPref({ weeklyDigest: v })}
          />
          <SettingRow
            icon="location-outline"
            label="States you follow"
            value={
              notificationStatesFromProfile(profile).length > 0
                ? notificationStatesFromProfile(profile).join(', ')
                : 'None selected'
            }
            onPress={() => router.push('/(tabs)/states' as any)}
            showArrow
            stacked
          />
          <SettingRow
            icon="eye-outline"
            label="Occupation Watchlist"
            value={profile.isPremium ? 'Pro' : 'Free (1 item)'}
            onPress={() => router.push('/watchlist')}
            showArrow
            last
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Subscription</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <SettingRow
            icon={profile.isPremium ? 'star' : 'star-outline'}
            label="Current Plan"
            value={profile.isPremium ? (subStatus?.planName ?? 'Premium') : 'Free'}
          />
          {profile.isPremium && (
            /* No "Manage Plans" row here any more — it duplicated the
               subscription card above (the one entry point). The store
               row below is a different function: billing/cancellation at
               the store itself. Its label is platform-correct via
               manageSubscription(). */
            <SettingRow
              icon="card-outline"
              label={Platform.OS === 'ios' ? 'Manage App Store Subscription' : 'Manage Google Play Subscription'}
              value="Billing, renewal, or cancellation"
              onPress={handleManageSubscription}
              showArrow
            />
          )}
          <SettingRow
            icon="refresh-outline"
            label="Restore Purchases"
            onPress={handleRestore}
            showArrow
            loading={restoring}
            last
          />
        </View>
      </View>



      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Resources</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <SettingRow
            icon="globe-outline"
            label="Official Source"
            value="immi.homeaffairs.gov.au"
            onPress={() => void openExternalUrl('https://immi.homeaffairs.gov.au')}
            showArrow
          />
          <SettingRow
            icon="person-circle-outline"
            label="Find a MARA Agent"
            value="portal.mara.gov.au"
            onPress={() => void openExternalUrl('https://portal.mara.gov.au')}
            showArrow
          />
          <SettingRow
            icon="library-outline"
            label="Sources & disclaimer"
            value="Official gov sources we use"
            onPress={() => { hapticTap(); router.push('/sources' as any); }}
            showArrow
            last
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Support</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <SettingRow
            icon="star-outline"
            label="Ask for a rating"
            value="Show the review popup"
            onPress={() => { hapticTap(); askToRate(true); }}
            showArrow
          />
          <SettingRow
            icon="bug-outline"
            label="Report issue or bug"
            value="Send a quick support email"
            onPress={handleReportBug}
            showArrow
          />
          <SettingRow
            icon="gift-outline"
            label="Refer a friend"
            value="Share MigrateAU with a friend"
            onPress={() => { hapticTap(); void shareReferral(); }}
            showArrow
          />
          <SettingRow
            icon="chatbubble-ellipses-outline"
            label="Send Feedback"
            value="Ideas, complaints, suggestions"
            onPress={() => setShowFeedback(true)}
            showArrow
            last
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>About</Text>
        <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
          <SettingRow icon="information-circle-outline" label="MigrateAU" value={getAppVersionLabel()} />
          <SettingRow
            icon="shield-outline"
            label="Privacy Policy"
            onPress={() => void openExternalUrl('https://jsmglobal.xyz/migration-privacy.html')}
            showArrow
          />
          <SettingRow
            icon="key-outline"
            label="Account ID"
            value={rcUserId ? rcUserId.slice(0, 20) + '…' : '—'}
            onPress={handleCopyUserId}
            showArrow
            last
          />
          <Text style={{ paddingHorizontal: 16, paddingBottom: 12, fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textMuted }}>
            Tap to copy full ID for support
          </Text>
        </View>
      </View>

      {__DEV__ && (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: Colors.textMuted }]}>Developer</Text>
          <View style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <SettingRow
              icon="bug-outline"
              label="Send test error to Sentry"
              value="Verifies crash reporting"
              onPress={() => {
                Sentry.captureException(new Error(`MigrateAU test error @ ${new Date().toISOString()}`));
                Alert.alert('Sent', 'Check sentry.io → Issues to confirm it arrived.');
              }}
              showArrow
            />
            <SettingRow
              icon="warning-outline"
              label="Trigger native crash"
              value="Will hard-crash the app"
              onPress={() => {
                Sentry.nativeCrash();
              }}
              showArrow
              last
            />
          </View>
        </View>
      )}

      <View style={[styles.disclaimer, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
        <Ionicons name="alert-circle-outline" size={14} color={Colors.textMuted} />
        <Text style={[styles.disclaimerText, {color: Colors.textPrimary}]}>
          MigrateAU is an independent app and is not affiliated with, endorsed by,
          or authorised to facilitate services on behalf of the Australian Government.
          Information is general in nature and drawn from{' '}
          <Text
            style={styles.disclaimerLink}
            onPress={() => router.push('/sources' as any)}
          >
            official sources
          </Text>
          . Always consult a{' '}
          <Text
            style={styles.disclaimerLink}
            onPress={() => void openExternalUrl('https://portal.mara.gov.au')}
          >
            MARA-registered migration agent
          </Text>
          {' '}for formal advice.
        </Text>
      </View>

      <PaywallModal
        visible={showPaywall}
        onClose={handlePaywallClose}
        userId={rcUserId || 'anonymous'}
        title="Upgrade to Premium"
        message="Unlock ANZSCO tracking, custom state alerts, and unlimited Aria AI."
        feature="premium"
      />

    </ScrollView>

      {/* Birth Date Picker Modal */}
      <Modal
        visible={showBirthDatePicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowBirthDatePicker(false)}
      >
        <View style={jStyles.dateBackdrop}>
          <View style={[jStyles.dateSheet, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <Text style={[jStyles.modalTitle, {color: Colors.textPrimary}]}>Birth Date</Text>
            <Text style={[jStyles.modalSub, {color: Colors.textPrimary}]}>For age bracket milestone alerts</Text>

            {Platform.OS === 'web' ? (
              <input
                type="date"
                value={birthDateInput.split('/').reverse().join('-') || ''}
                max={new Date().toISOString().split('T')[0]}
                onChange={(e) => {
                  if (e.target.value) {
                    const [y, m, d] = e.target.value.split('-');
                    setBirthDateInput(`${d}/${m}/${y}`);
                  }
                }}
                style={{
                  padding: '12px',
                  borderRadius: '10px',
                  borderWidth: 1,
                  borderColor: Colors.border,
                  fontSize: '16px',
                  color: Colors.textPrimary,
                  backgroundColor: Colors.background,
                  marginBottom: Spacing.lg,
                  cursor: 'pointer',
                } as any}
              />
            ) : (
              <DateTimePicker
                value={(() => {
                  const iso = parseInputDate(birthDateInput);
                  return iso ? new Date(iso) : new Date();
                })()}
                mode="date"
                display="spinner"
                maximumDate={new Date()}
                onChange={(_, selected) => {
                  if (selected) setBirthDateInput(dateToInput(selected.toISOString()));
                }}
                style={{ alignSelf: 'stretch' }}
              />
            )}

            <View style={jStyles.dateActions}>
              <TouchableOpacity
                style={[jStyles.saveBtn, { flex: 1, backgroundColor: Colors.accent }]}
                onPress={() => saveBirthDate(birthDateInput)}
                activeOpacity={0.85}
              >
                <Text style={[jStyles.saveBtnText, {color: Colors.primaryDark}]}>Save</Text>
              </TouchableOpacity>
              {profile.birthDate && (
                <TouchableOpacity
                  style={[jStyles.cancelBtn, { flex: 1, marginTop: 0, marginLeft: Spacing.sm, borderColor: Colors.border }]}
                  onPress={() => saveBirthDate('')}
                >
                  <Text style={[jStyles.cancelBtnText, { color: Colors.error }]}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity onPress={() => setShowBirthDatePicker(false)} style={{ marginTop: Spacing.sm, alignItems: 'center' }}>
              <Text style={[jStyles.cancelBtnText, {color: Colors.textPrimary}]}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add Journey modal */}
      <Modal
        visible={showAddJourney}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAddJourney(false)}
      >
        <View style={[jStyles.modalBackdrop, { backgroundColor: Scrim.standard }]}>
          <View style={[jStyles.modalSheet, { backgroundColor: Colors.surface, paddingBottom: insets.bottom + 24 }]}>
            <View style={[jStyles.modalHandle, { backgroundColor: Colors.border }]} />
            <Text style={[jStyles.modalTitle, {color: Colors.textPrimary}]}>New Visa Journey</Text>
            <Text style={[jStyles.modalSub, {color: Colors.textPrimary}]}>Track progress and dates for one application</Text>

            <Text style={[jStyles.fieldLabel, {color: Colors.textPrimary}]}>Visa subclass</Text>
            <View style={jStyles.pillRow}>
              {VISA_TYPES.map((v) => {
                const active = newVisa === v;
                const c = visaColor(v);
                return (
                  <TouchableOpacity
                    key={v}
                    style={[jStyles.pill, { borderColor: Colors.border }, active && { backgroundColor: `${c}22`, borderColor: c }]}
                    onPress={() => setNewVisa(v)}
                    activeOpacity={0.8}
                  >
                    <Text style={[jStyles.pillText, { color: Colors.textSecondary }, active && { color: c }]}>SC {v}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[jStyles.fieldLabel, {color: Colors.textPrimary}]}>State / jurisdiction</Text>
            <View style={jStyles.pillRow}>
              {STATE_OPTS.map((s) => {
                const active = newState === s;
                return (
                  <TouchableOpacity
                    key={s}
                    style={[jStyles.pill, { borderColor: Colors.border }, active && { backgroundColor: `${Colors.accent}22`, borderColor: Colors.accent }]}
                    onPress={() => setNewState(s)}
                    activeOpacity={0.8}
                  >
                    <Text style={[jStyles.pillText, { color: Colors.textSecondary }, active && { color: Colors.accent }]}>{s}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[jStyles.fieldLabel, {color: Colors.textPrimary}]}>Occupation <Text style={[jStyles.fieldOptional, {color: Colors.textPrimary}]}>(optional)</Text></Text>
            {selectedJourneyOcc ? (
              <View style={[jStyles.selectedOcc, { backgroundColor: Colors.background, borderColor: Colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[jStyles.selectedOccName, { color: Colors.textPrimary }]} numberOfLines={1}>
                    {selectedJourneyOcc.name}
                  </Text>
                  <Text style={[jStyles.selectedOccCode, { color: Colors.textSecondary }]}>
                    ANZSCO {selectedJourneyOcc.anzsco}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setSelectedJourneyOcc(null)} hitSlop={10}>
                  <Ionicons name="close-circle" size={22} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TextInput
                  style={[jStyles.textInput, {color: Colors.textPrimary, borderColor: Colors.border}]}
                  value={occQuery}
                  onChangeText={setOccQuery}
                  placeholder="Search by title or ANZSCO code (e.g. 2613, Nurse)"
                  placeholderTextColor={Colors.textMuted}
                  returnKeyType="search"
                  autoCorrect={false}
                />
                {journeyOccResults.length > 0 && (
                  <View style={[jStyles.occResultsBox, { backgroundColor: Colors.background, borderColor: Colors.border }]}>
                    {journeyOccResults.map((occ) => (
                      <TouchableOpacity
                        key={occ.anzsco}
                        style={[jStyles.occResultRow, { borderBottomColor: Colors.border }]}
                        onPress={() => { setSelectedJourneyOcc(occ); setOccQuery(''); }}
                      >
                        <Text style={[jStyles.occResultCode, { color: Colors.textSecondary }]}>{occ.anzsco}</Text>
                        <Text style={[jStyles.occResultName, { color: Colors.textPrimary }]} numberOfLines={1}>
                          {occ.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {occQuery.trim().length > 0 && journeyOccResults.length === 0 && (
                  <Text style={[jStyles.fieldOptional, { color: Colors.textSecondary, marginTop: 4 }]}>No matches</Text>
                )}
              </>
            )}

            <TouchableOpacity style={[jStyles.saveBtn, { backgroundColor: Colors.accent }]} onPress={addJourneyEntry} activeOpacity={0.85}>
              <Text style={[jStyles.saveBtnText, {color: Colors.primaryDark}]}>Add Journey</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[jStyles.cancelBtn, { borderColor: Colors.border }]}
              onPress={() => {
                setShowAddJourney(false);
                setOccQuery('');
                setSelectedJourneyOcc(null);
              }}
            >
              <Text style={[jStyles.cancelBtnText, {color: Colors.textPrimary}]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Date picker modal */}
      <Modal
        visible={showDateModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDateModal(false)}
      >
        <View style={jStyles.dateBackdrop}>
          <View style={[jStyles.dateSheet, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <Text style={[jStyles.modalTitle, {color: Colors.textPrimary}]}>
              {dateTarget ? JOURNEY_STAGES.find(s => s.key === dateTarget.stageKey)?.label : 'Date'}
            </Text>
            <Text style={[jStyles.modalSub, {color: Colors.textPrimary}]}>Pick the date for this milestone</Text>

            {Platform.OS === 'web' ? (
              <input
                type="date"
                value={dateInput.split('/').reverse().join('-') || ''}
                max={new Date().toISOString().split('T')[0]}
                onChange={(e) => {
                  if (e.target.value) {
                    const [y, m, d] = e.target.value.split('-');
                    setDateInput(`${d}/${m}/${y}`);
                  }
                }}
                style={{
                  padding: '12px',
                  borderRadius: '10px',
                  borderWidth: 1,
                  borderColor: Colors.border,
                  fontSize: '16px',
                  color: Colors.textPrimary,
                  backgroundColor: Colors.background,
                  marginBottom: Spacing.lg,
                  cursor: 'pointer',
                } as any}
              />
            ) : (
              <DateTimePicker
                value={(() => {
                  const iso = parseInputDate(dateInput);
                  return iso ? new Date(iso) : new Date();
                })()}
                mode="date"
                display="spinner"
                maximumDate={new Date()}
                onChange={(_, selected) => {
                  if (selected) setDateInput(dateToInput(selected.toISOString()));
                }}
                style={{ alignSelf: 'stretch' }}
              />
            )}
            <View style={jStyles.dateActions}>
              <TouchableOpacity
                style={[jStyles.saveBtn, { flex: 1, backgroundColor: Colors.accent }]}
                onPress={saveStageDateInput}
                activeOpacity={0.85}
              >
                <Text style={[jStyles.saveBtnText, {color: Colors.primaryDark}]}>Save</Text>
              </TouchableOpacity>
              {dateInput.trim() !== '' && (
                <TouchableOpacity
                  style={[jStyles.cancelBtn, { flex: 1, marginTop: 0, marginLeft: Spacing.sm, borderColor: Colors.border }]}
                  onPress={async () => {
                    if (!dateTarget) return;
                    const updated = journeyEntries.map((e) =>
                      e.id === dateTarget.entryId
                        ? { ...e, stageDates: { ...e.stageDates, [dateTarget.stageKey]: undefined } }
                        : e
                    );
                    setJourneyEntries(updated);
                    await saveProfile({ journeyEntries: updated });
                    setShowDateModal(false);
                  }}
                >
                  <Text style={[jStyles.cancelBtnText, { color: Colors.error }]}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity onPress={() => setShowDateModal(false)} style={{ marginTop: Spacing.sm, alignItems: 'center' }}>
              <Text style={[jStyles.cancelBtnText, {color: Colors.textPrimary}]}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Feedback sheet */}
      <Modal
        visible={showFeedback}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFeedback(false)}
      >
        <View style={[feedbackStyles.backdrop, { backgroundColor: Scrim.standard }]}>
          <View style={[feedbackStyles.sheet, { backgroundColor: Colors.surface, paddingBottom: insets.bottom + 24 }]}>
            <View style={[feedbackStyles.handle, { backgroundColor: Colors.border }]} />
            <Text style={[feedbackStyles.title, {color: Colors.textPrimary}]}>Get in Touch</Text>
            <Text style={[feedbackStyles.subtitle, {color: Colors.textPrimary}]}>We read every message and aim to reply within 48 hours.</Text>

            {([
              {
                icon: 'bulb-outline',
                label: 'Suggestion',
                desc: 'Feature idea or improvement',
                subject: 'MigrateAU – Suggestion',
                body: 'Hi MigrateAU team,\n\nI have a suggestion:\n\n',
              },
              {
                icon: 'happy-outline',
                label: 'Feedback',
                desc: 'Tell us what you think',
                subject: 'MigrateAU – Feedback',
                body: 'Hi MigrateAU team,\n\nHere is my feedback:\n\n',
              },
              {
                icon: 'bug-outline',
                label: 'Report a Bug',
                desc: 'Something not working right',
                subject: 'MigrateAU – Bug Report',
                body: 'Hi MigrateAU team,\n\nI found an issue:\n\nSteps to reproduce:\n1. \n\nExpected behaviour:\n\nActual behaviour:\n\n',
              },
              {
                icon: 'alert-circle-outline',
                label: 'Complaint',
                desc: 'Let us know what went wrong',
                subject: 'MigrateAU – Complaint',
                body: 'Hi MigrateAU team,\n\nI would like to raise a concern:\n\n',
              },
            ] as const).map((item, i, arr) => (
              <TouchableOpacity
                key={item.label}
                style={[feedbackStyles.option, i < arr.length - 1 && feedbackStyles.optionBorder]}
                activeOpacity={0.75}
                onPress={() => {
                  setShowFeedback(false);
                  const mailto = `mailto:support@jsmglobal.xyz?subject=${encodeURIComponent(item.subject)}&body=${encodeURIComponent(item.body)}`;
                  void openExternalUrl(mailto);
                }}
              >
                <View style={feedbackStyles.optionIcon}>
                  <Ionicons name={item.icon as any} size={20} color={Colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[feedbackStyles.optionLabel, {color: Colors.textPrimary}]}>{item.label}</Text>
                  <Text style={[feedbackStyles.optionDesc, {color: Colors.textPrimary}]}>{item.desc}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              style={feedbackStyles.cancelBtn}
              onPress={() => setShowFeedback(false)}
              activeOpacity={0.8}
            >
              <Text style={[feedbackStyles.cancelText, {color: Colors.textPrimary}]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </View>
  );
}

function SettingRow({
  icon, label, value, badge, locked, onPress, showArrow, last, loading, stacked,
}: {
  icon: string; label: string; value?: string; badge?: string; locked?: boolean; onPress?: () => void; showArrow?: boolean; last?: boolean; loading?: boolean; stacked?: boolean;
}) {
  const Colors = useColors();
  return (
    <TouchableOpacity
      style={[rowStyles.row, !last && rowStyles.rowBorder, !last && { borderBottomColor: Colors.divider }]}
      onPress={onPress}
      activeOpacity={onPress ? 0.7 : 1}
      disabled={(!onPress && !showArrow) || loading}
    >
      <View style={[rowStyles.iconWrap, { backgroundColor: Colors.background }]}>
        <Ionicons name={icon as any} size={18} color={locked ? Colors.textMuted : Colors.textSecondary} />
      </View>
      {stacked ? (
        // Stacked layout: label on top, value as a subtitle beneath it.
        // Used when BOTH strings are long (e.g. the notification-permission
        // status row) — a side-by-side row cannot fit both at 360dp without
        // ellipsizing one of them.
        <View style={rowStyles.stackedText}>
          <Text style={[rowStyles.labelPlain, { color: Colors.textPrimary }, locked && { color: Colors.textMuted }]}>
            {label}
          </Text>
          {value && <Text style={[rowStyles.stackedValue, { color: Colors.textMuted }]}>{value}</Text>}
        </View>
      ) : (
        <Text
          style={[rowStyles.label, { color: Colors.textPrimary }, locked && { color: Colors.textMuted }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      )}
      <View style={rowStyles.right}>
        {loading
          ? <ActivityIndicator size="small" color={Colors.textMuted} />
          : <>
              {!stacked && value && <Text style={[rowStyles.value, { color: Colors.textMuted }]} numberOfLines={1}>{value}</Text>}
              {badge && <View style={rowStyles.badge}><Text style={[rowStyles.badgeText, {color: Colors.textPrimary}]}>{badge}</Text></View>}
              {locked && <Ionicons name="lock-closed" size={14} color={Colors.textMuted} />}
              {showArrow && <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />}
            </>
        }
      </View>
    </TouchableOpacity>
  );
}

function ToggleRow({
  icon, label, subtitle, value, onValueChange, disabled, last,
}: {
  icon: string; label: string; subtitle?: string; value: boolean;
  onValueChange: (v: boolean) => void; disabled?: boolean; last?: boolean;
}) {
  const Colors = useColors();
  return (
    <View style={[rowStyles.row, !last && rowStyles.rowBorder, !last && { borderBottomColor: Colors.divider }]}>
      <View style={[rowStyles.iconWrap, { backgroundColor: Colors.background }]}>
        <Ionicons name={icon as any} size={18} color={disabled ? Colors.textMuted : Colors.textSecondary} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[rowStyles.label, { color: Colors.textPrimary }]} numberOfLines={1}>{label}</Text>
        {subtitle ? (
          <Text style={{ fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 1 }} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: Colors.border, true: Colors.secondary + '70' }}
        thumbColor={value ? Colors.secondary : Colors.textMuted}
        accessibilityLabel={label}
      />
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    gap: Spacing.md,
  },
  rowBorder: { borderBottomWidth: 1 },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // flexBasis must stay 'auto' (content-sized): with flex:1's basis of 0,
  // Yoga assigns the whole row deficit to the label and ellipsizes it
  // instead of shrinking the right-hand value.
  label: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontFamily: FontFamily.regular, fontSize: FontSize.md },
  labelPlain: { fontFamily: FontFamily.regular, fontSize: FontSize.md },
  stackedText: { flex: 1, minWidth: 0 },
  stackedValue: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, marginTop: 2 },
  labelMuted: { },
  right: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexShrink: 1, minWidth: 0, justifyContent: 'flex-end' },
  value: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, flexShrink: 1, minWidth: 0, textAlign: 'right' },
  badge: {
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
  },
  badgeText: { fontSize: FontSize.xs, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
});

const feedbackStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: Scrim.standard,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
  },
  handle: {
    width: 36, height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: Spacing.lg,
  },
  title: {
    fontSize: FontSize.lg,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold,
    marginBottom: 4,
  },
  subtitle: {
    fontFamily: FontFamily.regular, fontSize: FontSize.sm,
    marginBottom: Spacing.lg,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    gap: Spacing.md,
  },
  optionBorder: { borderBottomWidth: 1 },
  optionIcon: {
    width: 38, height: 38,
    borderRadius: Radius.md,
    backgroundColor: `${Colors.accent}18`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionLabel: {
    fontSize: FontSize.md,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
  },
  optionDesc: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, marginTop: 2 },
  cancelBtn: {
    marginTop: Spacing.lg,
    paddingVertical: 14,
    borderRadius: Radius.md,
    alignItems: 'center',
  },
  cancelText: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
});

const jStyles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.sm,
  },
  headerActions: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
  },
  addBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: Radius.full,
    paddingHorizontal: Spacing.md, paddingVertical: 5,
  },
  addBtnText: { fontSize: FontSize.xs, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  exportBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: Radius.full,
    paddingHorizontal: Spacing.md, paddingVertical: 5,
    borderWidth: 1,
  },
  exportBtnText: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },

  emptyCard: { borderRadius: Radius.xl,
    padding: Spacing.xl, borderWidth: 1,
    alignItems: 'center', gap: Spacing.sm,
  },
  emptyTitle: { fontSize: FontSize.md, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  emptyDesc:  { fontFamily: FontFamily.regular, fontSize: FontSize.sm, textAlign: 'center', lineHeight: 18 },

  entryCard: { borderRadius: Radius.xl,
    borderWidth: 1, marginBottom: Spacing.sm, overflow: 'hidden',
  },
  entryHeader: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.md,
  },
  visaBadge: {
    paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.full,
    borderWidth: 1,
  },
  visaBadgeText: { fontSize: FontSize.xs, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  stateBadge: {
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: Radius.full,
    borderWidth: 1,
  },
  stateBadgeText: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  entryAnzsco: { fontFamily: FontFamily.regular, fontSize: FontSize.caption },
  entryStage: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },

  stageList: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.md },

  stageRow: { flexDirection: 'row', minHeight: 64 },
  stageConnector: { width: 32, alignItems: 'center' },
  stageDot: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center', zIndex: 1,
  },
  stageDotNum: { fontSize: FontSize.caption, fontFamily: FontFamily.bold, fontWeight: '700' as const },
  stageLine: { width: 2, flex: 1, marginTop: 1, marginBottom: 1 },

  stageInfo: { flex: 1, paddingLeft: Spacing.sm, paddingBottom: Spacing.md },
  stageNameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, flexWrap: 'wrap' },
  stageName: { fontFamily: FontFamily.regular, fontSize: FontSize.sm },
  currentBadge: {
    borderRadius: Radius.full, borderWidth: 1,
    paddingHorizontal: 6, paddingVertical: 1,
  },
  currentBadgeText: { fontSize: FontSize.caption, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  datePill: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3, flexWrap: 'wrap' },
  datePillText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs },
  gapPill: {
    backgroundColor: `${Colors.warning}22`, borderRadius: Radius.full,
    paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1, borderColor: `${Colors.warning}55`,
  },
  gapText: { fontSize: FontSize.caption, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  addDateText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, marginTop: 3 },

  /* Modals */
  modalBackdrop: { flex: 1, backgroundColor: Scrim.strong, justifyContent: 'flex-end' },
  modalSheet: { borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl,
    paddingHorizontal: Spacing.lg, paddingTop: Spacing.md,
  },
  modalHandle: {
    width: 36, height: 4, borderRadius: 2,
    alignSelf: 'center', marginBottom: Spacing.lg,
  },
  modalTitle: { fontSize: FontSize.lg, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  modalSub: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, marginTop: 4, marginBottom: Spacing.lg },
  fieldLabel: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: Spacing.sm },
  fieldOptional: { fontSize: FontSize.xs, fontFamily: FontFamily.regular, fontWeight: FontWeight.regular ?? '400', textTransform: 'none' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: Spacing.lg },
  pill: {
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: Radius.full, borderWidth: 1,
  },
  pillText: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  textInput: { borderRadius: Radius.md, padding: Spacing.md,
    fontFamily: FontFamily.regular, fontSize: FontSize.md, borderWidth: 1,
    marginBottom: Spacing.lg,
  },
  selectedOcc: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: Radius.md, borderWidth: 1,
    padding: Spacing.md, marginBottom: Spacing.lg,
  },
  selectedOccName: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  selectedOccCode: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, marginTop: 2 },
  occResultsBox: {
    borderRadius: Radius.md, borderWidth: 1,
    marginTop: -Spacing.md, marginBottom: Spacing.lg,
    overflow: 'hidden',
  },
  occResultRow: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
  },
  occResultCode: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, width: 56 },
  occResultName: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, flex: 1 },
  saveBtn: { borderRadius: Radius.md,
    paddingVertical: 13, alignItems: 'center', justifyContent: 'center',
    marginBottom: Spacing.sm,
  },
  saveBtnText: { fontFamily: FontFamily.bold, fontWeight: FontWeight.bold, fontSize: FontSize.md },
  cancelBtn: { borderRadius: Radius.md,
    paddingVertical: 12, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, marginTop: Spacing.xs,
  },
  cancelBtnText: { fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, fontSize: FontSize.md },

  dateBackdrop: { flex: 1, backgroundColor: Scrim.strong, justifyContent: 'center', paddingHorizontal: Spacing.xl },
  dateSheet: { borderRadius: Radius.xl, padding: Spacing.xl,
    borderWidth: 1,
  },
  dateActions: { flexDirection: 'row', gap: Spacing.sm },

  // Age Bracket Alerts
  bracketRow: {
    flexDirection: 'row', justifyContent: 'space-around', paddingVertical: Spacing.lg,
    borderBottomWidth: 1, marginBottom: Spacing.lg,
  },
  bracketLabel: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, marginBottom: 4 },
  bracketValue: { fontSize: FontSize.lg, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  bracketAlert: {
    backgroundColor: `${Colors.secondary}18`,
    borderLeftWidth: 3,
    borderLeftColor: Colors.secondary,
    padding: Spacing.md,
    borderRadius: Radius.md,
    marginBottom: Spacing.lg,
  },
  bracketAlertText: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  editBirthDateBtn: {
    paddingVertical: Spacing.sm,
    alignItems: 'center',
  },
  editBirthDateText: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  addBirthDateBtn: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    paddingVertical: Spacing.lg, justifyContent: 'center',
  },
  addBirthDateText: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
});

const styles = StyleSheet.create({
  container: { flex: 1 },

  header: {
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.xxl,
    overflow: 'hidden',
  },
  headerOrb: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
    opacity: 0.04,
    top: -60,
    right: -40,
  },
  avatarWrap: { position: 'relative', marginBottom: Spacing.md },
  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: FontSize.xxl, fontFamily: FontFamily.extraBold, fontWeight: FontWeight.extraBold },
  manageBillingBtn: {
    backgroundColor: OnDark.fill,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    minHeight: MinTouch,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: OnDark.border,
  },
  manageBillingText: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
  },
  premiumBadgeSmall: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.secondary,
    borderWidth: 2,
    borderColor: Colors.white,
  },

  nameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginBottom: Spacing.sm },
  profileName: { fontSize: FontSize.xl, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  nameEditRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginBottom: Spacing.sm },
  nameInput: {
    fontSize: FontSize.xl,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold,
    borderBottomWidth: 2,
    minWidth: 160,
    paddingBottom: 2,
  },
  saveBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    minHeight: MinTouch,
    justifyContent: 'center',
    borderRadius: Radius.full,
  },
  saveBtnText: { fontFamily: FontFamily.bold, fontWeight: FontWeight.bold, fontSize: FontSize.sm },

  planBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    backgroundColor: Colors.glass,
    borderRadius: Radius.full,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderWidth: 1,
    borderColor: Colors.glassStrong,
  },
  planText: { fontSize: FontSize.sm, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold },
  subscribeNowBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    minHeight: MinTouch,
    justifyContent: 'center',
    borderRadius: Radius.full,
    marginTop: Spacing.xs,
  },
  subscribeNowText: { fontSize: FontSize.xs, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },

  section: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.xl },
  sectionLabel: { fontSize: FontSize.xs, fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold, letterSpacing: 1, textTransform: 'uppercase', marginBottom: Spacing.sm },

  card: {
    borderRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    borderWidth: 1,
  },

  // Settings row with switch
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.md,
  },
  settingContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  settingTextContainer: {
    flex: 1,
  },
  settingLabel: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
    marginBottom: 2,
  },
  settingValue: {
    fontFamily: FontFamily.regular, fontSize: FontSize.xs,
  },

  // Premium card
  premiumCard: {
    borderRadius: Radius.xl,
    padding: Spacing.lg,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
  },
  premiumGlow: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: CategoryColors.purple + '33',
    top: -40,
    right: -20,
  },
  premiumLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  premiumIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.secondary + '26',
    borderWidth: 1,
    borderColor: Colors.secondary + '4D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  premiumTitle: { fontSize: FontSize.md, fontFamily: FontFamily.bold, fontWeight: FontWeight.bold },
  premiumSub: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, marginTop: 2, maxWidth: 200 },
  premiumArrow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: OnDark.fillSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },

  disclaimer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.xl,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  disclaimerText: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 16 },
  disclaimerLink: { textDecorationLine: 'underline' },

  /* Journey NEW styles */
  journeyCard: { },
  journeyHint: { display: 'none' },
  journeyTrack: { display: 'none' },
  journeyStep: { display: 'none' },
  journeyDot: { display: 'none' },
  journeyDotActive: {},
  journeyDotDone: {},
  journeyDotNum: {},
  journeyLabel: {},
  journeyLabelActive: {},
  journeyLabelDone: {},
  journeyLine: { display: 'none' },
  journeyLineDone: {},
  journeyDetail: { display: 'none' },
  journeyDetailTitle: {},
  journeyDetailSub: {},
});
