/**
 * notifications.ts
 *
 * Handles everything notification-related for MigrateAU:
 *  - Permission flow (value-first priming — see NotificationPrimingModal;
 *    the OS prompt is only ever shown after the user has seen the value
 *    and tapped "Turn on notifications", or from Profile)
 *  - Preference-driven FCM topic subscriptions (Profile → Notification
 *    Preferences is the single source of truth; `au_migration` is always
 *    on because it carries law changes)
 *  - Registering the FCM token with Firebase
 *  - Foreground, background (setBackgroundMessageHandler, module scope
 *    below) and tap notification handlers — all funnel into the same
 *    navigation helper so routing is identical in every app state
 *  - Firestore-based in-app notification feed
 */

import { Platform } from 'react-native';
import { notificationTarget } from './notificationNavigation';
import * as Notifications from 'expo-notifications';
import messaging from '@react-native-firebase/messaging';
import firestore from '@react-native-firebase/firestore';
import app from '@react-native-firebase/app';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { registerWatchlistDevice } from './watchlist';
import { isNotificationVisible } from './notificationVisibility';

// Verify Firebase is initialized
if (Platform.OS !== 'web') {
  try {
    const currentApp = app.app();
    console.log('[notifications] Firebase app is initialized:', currentApp?.name);
  } catch (err) {
    console.warn('[notifications] Firebase not yet initialized, will be auto-initialized on first use');
  }
}

// ─── FCM Topics ──────────────────────────────────────────────────────────────

/**
 * The one always-on topic. It carries law / legislative changes, which the
 * product treats as non-optional: every install stays subscribed and no
 * preference toggle can unsubscribe it.
 */
export const GLOBAL_TOPIC = 'au_migration';

export const TOPIC_SKILLSELECT = 'skillselect';            // SkillSelect invitation rounds
export const TOPIC_ANZSCO = 'anzsco';                       // Occupation list changes
export const TOPIC_PROCESSING_TIMES = 'processing_times';   // Processing time updates
export const WEEKLY_DIGEST_TOPIC = 'weekly_digest';         // One summary per week
export const DAILY_BRIEFING_TOPIC = 'daily_briefing';       // Opt-in daily briefing push

/** Every topic this module manages (used when diffing subscriptions). */
const MANAGED_TOPICS = [
  GLOBAL_TOPIC,
  TOPIC_SKILLSELECT,
  TOPIC_ANZSCO,
  TOPIC_PROCESSING_TIMES,
  WEEKLY_DIGEST_TOPIC,
  DAILY_BRIEFING_TOPIC,
];

/** One topic per state/territory */
export const STATE_TOPICS: Record<string, string> = {
  NSW: 'state_NSW',
  VIC: 'state_VIC',
  QLD: 'state_QLD',
  WA:  'state_WA',
  SA:  'state_SA',
  TAS: 'state_TAS',
  ACT: 'state_ACT',
  NT:  'state_NT',
};

for (const topic of Object.values(STATE_TOPICS)) MANAGED_TOPICS.push(topic);

// ─── Notification preferences ────────────────────────────────────────────────

/**
 * The user's push preferences — edited in Profile → Notification
 * Preferences and persisted on the UserProfile. `au_migration` (visa &
 * law changes) is deliberately NOT a toggle: it is always on.
 */
export interface NotificationPreferences {
  /** SkillSelect invitation rounds → `skillselect` */
  skillselectRounds: boolean;
  /** Processing-time changes → `processing_times` */
  processingTimes: boolean;
  /** Occupation list changes → `anzsco` */
  occupationLists: boolean;
  /** Master switch for state nomination topics (`state_XX`) */
  stateNominations: boolean;
  /** Weekly digest → `weekly_digest` */
  weeklyDigest: boolean;
  /** Daily briefing push → `daily_briefing` (opt-in, default off) */
  dailyBriefingPush: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  skillselectRounds: true,
  processingTimes: true,
  occupationLists: true,
  stateNominations: true,
  weeklyDigest: false,
  dailyBriefingPush: false,
};

/** Minimal structural view of UserProfile needed to derive preferences. */
export interface ProfileNotificationFields {
  notifSkillselect?: boolean;
  notifProcessingTimes?: boolean;
  notifOccupationLists?: boolean;
  notifStateNominations?: boolean;
  weeklyDigest?: boolean;
  dailyBriefingPush?: boolean;
  subscribedStates?: string[];
  pinnedStates?: string[];
}

export function preferencesFromProfile(
  profile: ProfileNotificationFields | null | undefined,
): NotificationPreferences {
  if (!profile) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  return {
    skillselectRounds: profile.notifSkillselect ?? DEFAULT_NOTIFICATION_PREFERENCES.skillselectRounds,
    processingTimes: profile.notifProcessingTimes ?? DEFAULT_NOTIFICATION_PREFERENCES.processingTimes,
    occupationLists: profile.notifOccupationLists ?? DEFAULT_NOTIFICATION_PREFERENCES.occupationLists,
    stateNominations: profile.notifStateNominations ?? DEFAULT_NOTIFICATION_PREFERENCES.stateNominations,
    weeklyDigest: profile.weeklyDigest ?? DEFAULT_NOTIFICATION_PREFERENCES.weeklyDigest,
    dailyBriefingPush: profile.dailyBriefingPush ?? DEFAULT_NOTIFICATION_PREFERENCES.dailyBriefingPush,
  };
}

/** The state codes whose topics the user should receive, from a profile. */
export function notificationStatesFromProfile(
  profile: ProfileNotificationFields | null | undefined,
): string[] {
  if (!profile) return [];
  if (profile.subscribedStates && profile.subscribedStates.length > 0) {
    return profile.subscribedStates;
  }
  return profile.pinnedStates ?? [];
}

/** Compute the exact FCM topic set a user with these preferences should have. */
export function desiredTopics(
  prefs: NotificationPreferences,
  stateCodes: string[],
): string[] {
  const topics = new Set<string>([GLOBAL_TOPIC]); // law changes — always on
  // Topic honesty audit (6 Dec 2026, tester-verified):
  // - skillselect / processing_times / anzsco: a real send path exists —
  //   the scheduled-draft sender in the Cloud Functions publishes to
  //   `draft.requestedTopic`, and the change-detection scrapers tag
  //   their drafts with these topics, so the toggles genuinely gate
  //   those pushes. KNOWN LIMITATION: the admin approval path
  //   (approveNotification) broadcasts to au_migration + state topics
  //   regardless, so these toggles do not filter approval-sent updates.
  // - daily_briefing: NO send path exists at all (the daily briefing
  //   script publishes via au_migration), so it is NOT desired here;
  //   it stays in MANAGED_TOPICS so reconcile unsubscribes devices
  //   that were subscribed to the silent topic.
  if (prefs.skillselectRounds) topics.add(TOPIC_SKILLSELECT);
  if (prefs.processingTimes) topics.add(TOPIC_PROCESSING_TIMES);
  if (prefs.occupationLists) topics.add(TOPIC_ANZSCO);
  if (prefs.weeklyDigest) topics.add(WEEKLY_DIGEST_TOPIC);
  if (prefs.stateNominations) {
    for (const code of stateCodes) {
      const topic = STATE_TOPICS[code];
      if (topic) topics.add(topic);
    }
  }
  return [...topics];
}

const SUBSCRIBED_TOPICS_KEY = '@migrate_au_fcm_subscribed_topics';

async function getStoredSubscribedTopics(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(SUBSCRIBED_TOPICS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter(t => typeof t === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

async function storeSubscribedTopics(topics: Set<string>): Promise<void> {
  try {
    await AsyncStorage.setItem(SUBSCRIBED_TOPICS_KEY, JSON.stringify([...topics]));
  } catch (err) {
    console.warn('[notifications] Failed to persist subscribed topics:', err);
  }
}

/**
 * Reconcile this device's FCM topic subscriptions with the user's
 * preferences: subscribe to newly-wanted topics, unsubscribe from topics
 * the user turned off (or states they no longer follow). This is what
 * makes state targeting and category toggles real instead of cosmetic —
 * call it on startup and whenever a preference or followed state changes.
 */
export async function applyNotificationPreferences(
  prefs: NotificationPreferences,
  stateCodes: string[],
): Promise<void> {
  if (Platform.OS === 'web') return;
  const desired = new Set(desiredTopics(prefs, stateCodes));
  const current = await getStoredSubscribedTopics();

  const toSubscribe = [...desired].filter(t => !current.has(t));
  const toUnsubscribe = [...current].filter(t => MANAGED_TOPICS.includes(t) && !desired.has(t));

  await Promise.allSettled([
    ...toSubscribe.map(async topic => {
      await messaging().subscribeToTopic(topic);
      current.add(topic);
      console.log('[notifications] ✅ Subscribed to topic:', topic);
    }),
    ...toUnsubscribe.map(async topic => {
      await messaging().unsubscribeFromTopic(topic);
      current.delete(topic);
      console.log('[notifications] ✅ Unsubscribed from topic:', topic);
    }),
  ]);
  await storeSubscribedTopics(current);
}

// ─── Notification display behaviour ──────────────────────────────────────────

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// ─── Background message handler ──────────────────────────────────────────────
//
// MUST be registered at module scope: when a message arrives while the app
// is backgrounded or quit, React Native Firebase wakes the JS runtime in a
// headless context that loads this module but never mounts the app, so a
// handler registered inside a component or init function would never run.
//
// Routing parity: notification-type messages are displayed by the OS and
// their taps already flow through onNotificationOpenedApp /
// getInitialNotification (registered in init). Data-only messages are NOT
// displayed by the OS, so we surface them as a local notification carrying
// the exact same `data` payload — the tap then flows through the same
// expo-notifications response listener and handleNotificationNavigation,
// landing on the same route as a foreground or notification-type tap.
if (Platform.OS !== 'web') {
  try {
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
      const { notification, data } = remoteMessage;
      if (notification) {
        // OS displays it; tap routing handled by the open handlers.
        return;
      }
      const title = typeof data?.title === 'string' ? data.title : undefined;
      if (!title) return; // silent data message — nothing to display
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body: typeof data?.body === 'string' ? data.body : '',
          data: data ?? {},
          sound: 'default',
        },
        trigger: null,
      });
    });
    console.log('[notifications] ✅ Background message handler registered');
  } catch (err) {
    console.warn('[notifications] ⚠️  setBackgroundMessageHandler failed:', err);
  }
}

// ─── Initialisation (call once on app start) ─────────────────────────────────

export interface InitNotificationsOptions {
  /** The user's preferences (Profile is the source of truth). */
  preferences?: NotificationPreferences;
  /**
   * Allow showing the OS permission prompt if it has never been decided.
   * Only the priming flow (NotificationPrimingModal "Turn on notifications")
   * and the Profile re-enable action pass true — plain app startup never
   * prompts, so the user always sees the value before the OS dialog.
   */
  forcePrompt?: boolean;
}

export async function initNotifications(
  subscribedStates: string[] = [],
  userId?: string,
  revenueCatId?: string,
  options: InitNotificationsOptions = {},
) {
  // Native-only: @react-native-firebase/messaging has no web implementation.
  if (Platform.OS === 'web') {
    console.log('[notifications] skipped on web');
    return false;
  }
  try {
    console.log('[notifications] 🚀 Starting initialization...');

    // 0. Register tap/open handlers FIRST — before any awaits that could throw
    //    or early-return. This guarantees notification taps always navigate,
    //    even if permission or topic subscription later fails.
    registerBackgroundOpenHandler();
    console.log('[notifications] ✅ Tap/open handlers registered (early)');

    // Android 13+ will not present notification permission until a channel exists.
    // This ID must match the channelId used by the FCM backend.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('migration_news', {
        name: 'Migration updates',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#002D62',
      });
      console.log('[notifications] ✅ Android notification channel ready');
    }

    // 1. Permission — value-first: never show the OS prompt until the user
    //    has been primed (see NotificationPrimingModal) and opted in, or
    //    explicitly enables notifications from Profile.
    let permission = await getNotificationPermissionState();
    if (permission === 'undetermined') {
      const optedIn = await hasNotificationOptIn();
      if (options.forcePrompt || optedIn) {
        const granted = await requestPermission();
        permission = granted ? 'granted' : 'denied';
      } else {
        console.log('[notifications] ℹ️  Permission not yet requested — waiting for priming/opt-in');
        return false;
      }
    }
    if (permission !== 'granted') {
      console.warn('[notifications] ⚠️  Permission not granted - notifications disabled');
      return false;
    }
    console.log('[notifications] ✅ Permission granted');

    // 2. Reconcile topic subscriptions with the user's preferences
    //    (categories + followed states). `au_migration` is always included.
    const prefs = options.preferences ?? { ...DEFAULT_NOTIFICATION_PREFERENCES };
    await applyNotificationPreferences(prefs, subscribedStates);
    console.log('[notifications] ✅ Topics reconciled with preferences:', desiredTopics(prefs, subscribedStates));

    // 3. Register foreground handler
    registerForegroundHandler();
    console.log('[notifications] ✅ Foreground handler registered');

    // 4. Register this device's FCM token against the user's watchlist doc
    //    so the backend can push targeted occupation alerts.
    if (userId) {
      try {
        console.log('[notifications] 📡 Getting FCM token...');
        const token = await messaging().getToken();
        if (token) {
          console.log('[notifications] ✅ FCM token obtained:', token.substring(0, 20) + '...');
          await registerWatchlistDevice(userId, token, revenueCatId);
          console.log('[notifications] ✅ Watchlist device registered for userId:', userId);
        } else {
          console.warn('[notifications] ⚠️  FCM token is null/empty - device may not be registered');
        }
      } catch (e) {
        console.warn('[notifications] ⚠️  FCM token registration failed:', e);
      }
    } else {
      console.log('[notifications] ℹ️  No userId provided - skipping watchlist device registration');
    }

    console.log('[notifications] ✅ Initialised successfully');
    return true;
  } catch (err) {
    console.error('[notifications] ❌ Init error:', err);
    return false;
  }
}

// ─── Permission ──────────────────────────────────────────────────────────────

export type NotificationPermissionState = 'granted' | 'denied' | 'undetermined';

const PRIMING_SHOWN_KEY = '@migrate_au_notif_priming_shown';
const OPT_IN_KEY = '@migrate_au_notif_opt_in';

/** Current OS permission state, WITHOUT triggering the prompt. */
export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  if (Platform.OS === 'web') return 'denied';
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status === 'granted') return 'granted';
    if (status === 'denied') return 'denied';
    return 'undetermined';
  } catch {
    return 'undetermined';
  }
}

/** True once the value-first priming sheet has been shown (either choice). */
export async function hasNotificationPrimingBeenShown(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(PRIMING_SHOWN_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markNotificationPrimingShown(): Promise<void> {
  try {
    await AsyncStorage.setItem(PRIMING_SHOWN_KEY, '1');
  } catch {}
}

/** True once the user has tapped "Turn on notifications" (priming/Profile). */
export async function hasNotificationOptIn(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(OPT_IN_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markNotificationOptIn(): Promise<void> {
  try {
    await AsyncStorage.setItem(OPT_IN_KEY, '1');
  } catch {}
}

/**
 * Enable notifications after the user has seen the value and opted in
 * (priming sheet or Profile). Records the opt-in, shows the OS prompt if
 * still undecided, and — when granted — reconciles topics and registers
 * the device token exactly like a normal startup init.
 */
export async function enableNotifications(
  subscribedStates: string[] = [],
  userId?: string,
  revenueCatId?: string,
  preferences?: NotificationPreferences,
): Promise<boolean> {
  await markNotificationPrimingShown();
  await markNotificationOptIn();
  return initNotifications(subscribedStates, userId, revenueCatId, {
    preferences,
    forcePrompt: true,
  });
}

async function requestPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    console.log('[notifications] Requesting Android permissions...');
    // Android 13+ requires POST_NOTIFICATIONS runtime permission
    const { status } = await Notifications.requestPermissionsAsync();
    if (status !== 'granted') {
      console.warn('[notifications] ❌ Android permission denied - status:', status);
      return false;
    }
    console.log('[notifications] ✅ Android permissions granted');
    
    // Also request Firebase messaging permission
    try {
      const authStatus = await messaging().requestPermission();
      console.log('[notifications] ✅ Firebase messaging permission - status:', authStatus);
      return true;
    } catch (e) {
      console.warn('[notifications] ⚠️  Firebase messaging permission request failed:', e);
      // Still return true since expo-notifications permission was granted
      return true;
    }
  }

  // iOS
  console.log('[notifications] Requesting iOS permissions...');
  try {
    const authStatus = await messaging().requestPermission();
    console.log('[notifications] iOS permission status:', authStatus);
    
    const allowed = authStatus === messaging.AuthorizationStatus.AUTHORIZED || 
                     authStatus === messaging.AuthorizationStatus.PROVISIONAL;

    if (!allowed) {
      console.warn('[notifications] ❌ iOS permission denied - status:', authStatus);
      return false;
    }
    
    console.log('[notifications] ✅ iOS permissions granted');
    return true;
  } catch (e) {
    console.warn('[notifications] ⚠️  iOS Firebase permission request failed:', e);
    // Don't crash - allow app to continue
    return false;
  }
}

// ─── Topic subscriptions (low-level helpers) ─────────────────────────────────
//
// Prefer applyNotificationPreferences() — it is the only path that keeps
// subscriptions in sync with the user's Profile preferences. These helpers
// remain for targeted one-off changes and keep the stored topic set
// accurate so the next applyNotificationPreferences() diff stays correct.

async function changeTopics(topics: string[], subscribe: boolean): Promise<void> {
  if (Platform.OS === 'web' || topics.length === 0) return;
  const current = await getStoredSubscribedTopics();
  await Promise.allSettled(
    topics.map(async topic => {
      if (subscribe) {
        await messaging().subscribeToTopic(topic);
        current.add(topic);
      } else {
        await messaging().unsubscribeFromTopic(topic);
        current.delete(topic);
      }
      console.log(`[notifications] ✅ ${subscribe ? 'Subscribed to' : 'Unsubscribed from'} topic:`, topic);
    }),
  );
  await storeSubscribedTopics(current);
}

export async function subscribeStateTopics(stateCodes: string[]) {
  const topics = stateCodes.map(code => STATE_TOPICS[code]).filter(Boolean);
  await changeTopics(topics, true);
}

export async function unsubscribeStateTopics(stateCodes: string[]) {
  const topics = stateCodes.map(code => STATE_TOPICS[code]).filter(Boolean);
  await changeTopics(topics, false);
}

export async function setWeeklyDigestSubscription(enabled: boolean): Promise<void> {
  try {
    await changeTopics([WEEKLY_DIGEST_TOPIC], enabled);
  } catch (err) {
    console.warn('[notifications] weekly_digest subscription change failed:', err);
  }
}

export async function setDailyBriefingSubscription(enabled: boolean): Promise<void> {
  try {
    await changeTopics([DAILY_BRIEFING_TOPIC], enabled);
  } catch (err) {
    console.warn('[notifications] daily_briefing subscription change failed:', err);
  }
}

// ─── Foreground handler ───────────────────────────────────────────────────────

function registerForegroundHandler() {
  // Firebase message arrives while app is in foreground
  messaging().onMessage(async (remoteMessage) => {
    const { notification, data } = remoteMessage;
    if (!notification?.title) return;

    // Show a local notification (Firebase doesn't auto-display in foreground)
    await Notifications.scheduleNotificationAsync({
      content: {
        title: notification.title,
        body: notification.body ?? '',
        data: data ?? {},
        sound: 'default',
      },
      trigger: null, // show immediately
    });
  });
}

// ─── Background / quit tap handler ───────────────────────────────────────────

/** Guard so the tap listeners are only attached once, even if init runs twice. */
let tapHandlersRegistered = false;

function registerBackgroundOpenHandler() {
  if (tapHandlersRegistered) return;
  tapHandlersRegistered = true;

  // App was in background and user tapped the notification
  messaging().onNotificationOpenedApp((remoteMessage) => {
    console.log('[notifications] onNotificationOpenedApp:', remoteMessage?.data);
    handleNotificationNavigation(remoteMessage?.data as Record<string, string> | undefined);
  });

  // App was quit and launched by tapping notification.
  // Defer navigation so expo-router's root layout has time to mount —
  // otherwise router.push is dropped on a cold start.
  messaging()
    .getInitialNotification()
    .then((remoteMessage) => {
      if (remoteMessage) {
        console.log('[notifications] getInitialNotification (cold start):', remoteMessage.data);
        handleNotificationNavigation(
          remoteMessage.data as Record<string, string> | undefined,
          { coldStart: true },
        );
      }
    });

  // Handle taps on local notifications (shown in foreground via expo-notifications)
  Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, string> | undefined;
    console.log('[notifications] local notification tapped:', data);
    handleNotificationNavigation(data);
  });

  // Handle a local notification that launched the app from quit state
  Notifications.getLastNotificationResponseAsync().then((response) => {
    if (response) {
      const data = response.notification.request.content.data as Record<string, string> | undefined;
      handleNotificationNavigation(data, { coldStart: true });
    }
  });
}

function handleNotificationNavigation(
  data?: Record<string, string>,
  opts: { coldStart?: boolean; attempt?: number } = {},
) {
  const attempt = opts.attempt ?? 0;
  // Cold start: wait for the navigation tree to mount before first attempt.
  const initialDelay = opts.coldStart && attempt === 0 ? 800 : 0;

  setTimeout(() => {
    try {
      const { router } = require('expo-router');
      // Route + identifying params (notificationId for the Updates tab,
      // anzsco for the occupations screen) are resolved by a pure helper.
      // The previous version forwarded only notificationId and dropped
      // anzsco, so occupation-change notifications opened the occupations
      // list instead of the occupation they were about.
      const target = notificationTarget(data);
      router.push(
        target.params
          ? { pathname: target.pathname as any, params: target.params }
          : (target.pathname as any),
      );
      console.log('[notifications] navigated to:', target.pathname, target.params ? JSON.stringify(target.params) : '');
    } catch (e) {
      // Router not ready yet — retry a few times with backoff.
      if (attempt < 5) {
        console.warn(`[notifications] navigation not ready (attempt ${attempt}) — retrying`, e);
        handleNotificationNavigation(data, { attempt: attempt + 1 });
      } else {
        console.warn('[notifications] navigation failed after retries:', e);
      }
    }
  }, initialDelay || (attempt > 0 ? 400 : 0));
}

// ─── Firestore in-app feed ────────────────────────────────────────────────────

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  /** Rich daily briefing or full-detail text for in-app detail screens. */
  fullBody?: string;
  /** Optional subject line used by daily migration intelligence briefings. */
  subject?: string;
  url: string;
  category: string;
  topic: string;
  state?: string;
  timestamp: string;
  read: boolean;
  /** Owning user (RC user id) — null for broadcasts, set for watchlist hits. */
  userId?: string | null;
  /** Watchlist hits also carry the matched occupation for UI labelling. */
  anzsco?: string;
  visaSubclass?: string;
  /** Source attribution: government body, media outlet, or AMG analysis */
  source?: string;
  /** Source URL - only official sources, no competitor links */
  sourceUrl?: string;
  /** True for the app's curated daily migration briefing alert. */
  isDailyBriefing?: boolean;
}

function notificationTimestamp(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof (value as { toDate?: unknown }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

/**
 * Subscribe to the real-time Firestore notification feed.
 *
 * If `userId` is supplied, the listener merges two streams:
 *   1. broadcast notifications (userId == null)
 *   2. personal watchlist notifications (userId == <this user>)
 *
 * If `userId` is omitted, the legacy "everything" stream is returned (kept
 * for callers that only need the global feed, e.g. badge counts).
 *
 * Returns an unsubscribe function.
 */
export function subscribeToFeed(
  onUpdate: (notifications: AppNotification[]) => void,
  limit = 30,
  userId?: string,
): () => void {
  // Native-only: @react-native-firebase/firestore has no web implementation.
  if (Platform.OS === 'web') {
    console.log('[subscribeToFeed] Skipping on web platform');
    onUpdate([]);
    return () => {};
  }

  console.log('[subscribeToFeed] ==========================================');
  console.log('[subscribeToFeed] Starting subscription setup - userId:', userId);
  console.log('[subscribeToFeed] Platform:', Platform.OS);
  console.log('[subscribeToFeed] Time:', new Date().toISOString());
  
  let unsubscribed = false;
  let testQueryCompleted = false;
  let testQueryTimeout: ReturnType<typeof setTimeout> | null = null;

  try {
    // Get Firestore instance
    const fs = firestore();
    console.log('[subscribeToFeed] ✅ Firestore instance obtained - Type:', typeof fs);

    // Get collection reference
    const col = fs.collection('notifications');
    console.log('[subscribeToFeed] ✅ Collection reference created');

    // Test: First do a simple get() to verify access works
    const testQueryStart = Date.now();
    console.log('[subscribeToFeed] 🧪 Starting test query...');
    
    // Set a timeout for the test query
    testQueryTimeout = setTimeout(() => {
      if (!testQueryCompleted && !unsubscribed) {
        console.warn('[subscribeToFeed] 🧪 Test query timeout (30s) - query may be hanging');
      }
    }, 30000);

    col.limit(1).get()
      .then(snap => {
        testQueryCompleted = true;
        if (testQueryTimeout) clearTimeout(testQueryTimeout);
        const elapsed = Date.now() - testQueryStart;
        
        if (!unsubscribed) {
          console.log(`[subscribeToFeed] 🧪 Test query returned: ${snap.size} documents (${elapsed}ms)`);
        }
      })
      .catch(err => {
        testQueryCompleted = true;
        if (testQueryTimeout) clearTimeout(testQueryTimeout);
        const elapsed = Date.now() - testQueryStart;
        
        console.error(`[subscribeToFeed] 🧪 Test query FAILED after ${elapsed}ms:`, err instanceof Error ? err.message : err);
        if (err instanceof Error && err.stack) {
          console.error('[subscribeToFeed] Stack:', err.stack);
        }
      });

    // ── Path 1: no userId — return everything
    if (!userId) {
      console.log('[subscribeToFeed] Setting up Path 1 listener (no userId)');
      const unsubListener = col
        .limit(limit * 2)
        .onSnapshot(
          async snapshot => {
            if (unsubscribed) {
              console.log('[subscribeToFeed] Ignoring snapshot (already unsubscribed)');
              return;
            }
            try {
              console.log('[subscribeToFeed] 📬 Snapshot received:', snapshot.docs.length, 'docs');
              const readIds = await getReadIds();
              const items: AppNotification[] = snapshot.docs
                .filter(doc => isNotificationVisible(doc.data()))
                .map(doc => {
                  const data = doc.data() as Omit<AppNotification, 'id'>;
                  // Convert Firestore Timestamp to ISO string if needed
                  const isoTimestamp = notificationTimestamp(data.timestamp);
                  return { id: doc.id, ...data, timestamp: isoTimestamp, read: readIds.has(doc.id) };
                })
                .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
                .slice(0, limit);
              
              console.log('[subscribeToFeed] 📤 Calling onUpdate with', items.length, 'items');
              onUpdate(items);
            } catch (err) {
              console.error('[subscribeToFeed] Error processing snapshot:', err);
            }
          },
          err => {
            if (unsubscribed) return;
            console.error('[subscribeToFeed] ❌ Snapshot error:', err);
          }
        );
      
      console.log('[subscribeToFeed] ✅ Listener attached successfully');
      return () => {
        console.log('[subscribeToFeed] Unsubscribing from Path 1');
        unsubscribed = true;
        unsubListener();
      };
    }

    // ── Path 2: with userId — merge broadcast + personal
    console.log('[subscribeToFeed] Setting up Path 2 listener (with userId)');
    let broadcasts: AppNotification[] = [];
    let personal: AppNotification[] = [];

    const emit = () => {
      try {
        const merged = [...broadcasts, ...personal]
          .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
          .slice(0, limit);
        console.log('[subscribeToFeed] 📤 Emitting merged:', merged.length, 'items (broadcasts:', broadcasts.length, 'personal:', personal.length + ')');
        onUpdate(merged);
      } catch (err) {
        console.error('[subscribeToFeed] Error in emit:', err);
      }
    };

    const unsub1 = col
      .where('userId', '==', null)
      .limit(limit * 2)
      .onSnapshot(
        snap => {
          if (unsubscribed) return;
          try {
            console.log('[subscribeToFeed] Broadcast snapshot:', snap.docs.length, 'docs');
            broadcasts = snap.docs
              .filter(d => isNotificationVisible(d.data()))
              .map(d => {
                const data = d.data() as Omit<AppNotification, 'id'>;
                const isoTimestamp = notificationTimestamp(data.timestamp);
                return { id: d.id, ...data, timestamp: isoTimestamp };
              })
              .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            emit();
          } catch (err) {
            console.error('[subscribeToFeed] Error processing broadcast:', err);
          }
        },
        err => {
          if (unsubscribed) return;
          console.error('[subscribeToFeed] Broadcast listener error:', err);
        }
      );

    const unsub2 = col
      .where('userId', '==', userId)
      .limit(limit * 2)
      .onSnapshot(
        snap => {
          if (unsubscribed) return;
          try {
            console.log('[subscribeToFeed] Personal snapshot:', snap.docs.length, 'docs');
            personal = snap.docs
              .filter(d => isNotificationVisible(d.data()))
              .map(d => {
                const data = d.data() as Omit<AppNotification, 'id'>;
                const isoTimestamp = notificationTimestamp(data.timestamp);
                return { id: d.id, ...data, timestamp: isoTimestamp };
              })
              .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            emit();
          } catch (err) {
            console.error('[subscribeToFeed] Error processing personal:', err);
          }
        },
        err => {
          if (unsubscribed) return;
          console.error('[subscribeToFeed] Personal listener error:', err);
        }
      );

    console.log('[subscribeToFeed] ✅ Both listeners attached successfully');
    return () => {
      console.log('[subscribeToFeed] Unsubscribing from Path 2');
      unsubscribed = true;
      unsub1();
      unsub2();
    };
  } catch (err) {
    console.error('[subscribeToFeed] ❌ FATAL ERROR:', err);
    if (err instanceof Error) {
      console.error('[subscribeToFeed] Message:', err.message);
      console.error('[subscribeToFeed] Stack:', err.stack);
    }
    onUpdate([]);
    return () => {};
  }
}

const READ_IDS_KEY = '@migrate_au_read_notification_ids';

/** Get locally stored read notification IDs */
export async function getReadIds(): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(READ_IDS_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch (err) {
    console.warn('[notifications] Failed to read notification state:', err);
    return new Set();
  }
}

// ─── Read-state change listeners (for badge sync) ─────────────────────────
type ReadChangeListener = () => void;
const readChangeListeners = new Set<ReadChangeListener>();

/** Register a callback fired whenever a notification is marked as read. */
export function onReadChange(listener: ReadChangeListener): () => void {
  readChangeListeners.add(listener);
  return () => { readChangeListeners.delete(listener); };
}

/** Mark a notification as read (local storage) */
export async function markAsRead(notificationId: string) {
  try {
    const readIds = await getReadIds();
    readIds.add(notificationId);
    await AsyncStorage.setItem(READ_IDS_KEY, JSON.stringify([...readIds]));
    // Notify badge listeners
    readChangeListeners.forEach(fn => fn());
  } catch (err) {
    console.warn('[notifications] Failed to mark notification as read:', err);
  }
}

/** Mark all given notification IDs as read at once */
export async function markAllAsRead(ids: string[]) {
  if (ids.length === 0) return;
  try {
    const readIds = await getReadIds();
    ids.forEach(id => readIds.add(id));
    await AsyncStorage.setItem(READ_IDS_KEY, JSON.stringify([...readIds]));
    readChangeListeners.forEach(fn => fn());
  } catch (err) {
    console.warn('[notifications] Failed to mark notifications as read:', err);
  }
}

/** Count unread notifications */
export async function getUnreadCount(): Promise<number> {
  if (Platform.OS === 'web') return 0;
  const readIds = await getReadIds();
  const snap = await firestore()
    .collection('notifications')
    .limit(30)
    .get();
  return snap.docs.filter(doc => isNotificationVisible(doc.data()) && !readIds.has(doc.id)).length;
}
