import { Tabs } from 'expo-router';
import { DefaultTheme, ThemeProvider as NavigationThemeProvider } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { AppState, View, Text, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, LightColors, CategoryColors, FontFamily, FontSize, OnDark } from '../constants/theme';
import { ThemeProvider as AppThemeProvider, useColors, useTheme } from '../constants/ThemeContext';
import { useEffect, useState } from 'react';
import {
  initNotifications,
  enableNotifications,
  applyNotificationPreferences,
  preferencesFromProfile,
  notificationStatesFromProfile,
  getNotificationPermissionState,
  hasNotificationPrimingBeenShown,
  markNotificationPrimingShown,
  onReadChange,
  getReadIds,
} from '../utils/notifications';
import { refreshLatestRound } from '../utils/latestRound';
import { initRevenueCat, syncSubscriptionStatus, getRevenueCatUserId } from '../utils/iap';
import { getWatchlistUid } from '../utils/firebaseAuth';
import { selection } from '../utils/haptics';
import { getProfile, saveProfile } from '../utils/storage';
import OnboardingModal from '../components/OnboardingModal';
import NotificationPrimingModal from '../components/NotificationPrimingModal';
import { refreshProcessingTimes } from '../utils/processingTimes';
import { refreshMergedOccupations } from '../utils/skilledOccupations';
import { maybePromptForRating } from '../utils/rateApp';
import { initSentry, Sentry } from '../utils/sentry';
import { initializeFirebaseWeb, subscribeToNotificationsWeb } from '../utils/firebaseWeb';
import { subscribeToFeedPoll } from '../utils/notifications-poll';
import { initFeatureFlags, refreshFeatureFlags } from '../utils/featureFlags';
import { getAppDataManifest } from '../utils/appDataManifest';
import { useFonts } from 'expo-font';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter';

// Initialize Firebase for native platforms
// @react-native-firebase auto-initializes on app startup, but we explicitly
// initialize to ensure it's ready before any queries
if (Platform.OS !== 'web') {
  try {
    const firebase = require('@react-native-firebase/app').default;
    console.log('[_layout] Firebase app initialized:', firebase.app().name);
  } catch (err) {
    console.warn('[_layout] Firebase initialization warning:', err);
  }
}

initSentry();

// Keep the splash up until the Inter fonts are ready (or have failed, in
// which case we fall back to the system font) — see RootLayout.
SplashScreen.preventAutoHideAsync().catch(() => {});

const StrictLightAppTheme = {
  ...DefaultTheme,
  dark: false,
  colors: {
    ...DefaultTheme.colors,
    primary: Colors.primary,
    background: LightColors.surface,
    card: LightColors.surface,
    text: '#111111',
    border: '#E5E5E5',
    notification: '#EF4444',
  },
};

const StrictDarkAppTheme = {
  ...DefaultTheme,
  dark: true,
  colors: {
    ...DefaultTheme.colors,
    primary: Colors.secondary,
    background: Colors.background,
    card: Colors.surface,
    text: Colors.textPrimary,
    border: Colors.border,
    notification: '#EF4444',
  },
};

function processingTimeDays(value: string): number | null {
  const match = value.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(day|week|month|year)s?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unitDays: Record<string, number> = { day: 1, week: 7, month: 30.5, year: 365 };
  return amount * unitDays[match[2]];
}

function processingTimeDirection(before: string, after: string): string {
  const beforeDays = processingTimeDays(before);
  const afterDays = processingTimeDays(after);
  if (beforeDays === null || afterDays === null || beforeDays === afterDays) return 'Updated';
  return afterDays < beforeDays ? '↓ Faster' : '↑ Slower';
}

function TabIcon({
  name,
  color,
  focused,
  badge,
}: {
  name: any;
  color: string;
  focused: boolean;
  badge?: number;
}) {
  return (
    <View style={tabStyles.iconWrap}>
      <View style={[tabStyles.iconInner, focused && tabStyles.iconActive, focused && { borderColor: color }]}>
        <Ionicons name={name} size={20} color={color} />
      </View>
      {badge != null && badge > 0 && (
        <View style={tabStyles.badge}>
          <Text style={tabStyles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      )}
    </View>
  );
}

function AriaFab({ focused }: { focused: boolean }) {
  const C = useColors();
  // Direction 1 (2.7.0): the Aria FAB is brand navy/gold — the purple
  // gradient (the loudest off-brand element in the app) is gone.
  return (
    <View style={tabStyles.fabWrap}>
      <LinearGradient
        colors={focused ? [C.secondary, CategoryColors.amber] : [C.primary, C.primaryDark]}
        style={[tabStyles.fab, { borderColor: focused ? C.primaryDark : C.secondary }]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
      >
        <Ionicons name="chatbubble-ellipses" size={26} color={focused ? C.primaryDark : C.secondary} />
      </LinearGradient>
    </View>
  );
}

function RootLayout() {
  const [unread, setUnread] = useState(0);
  const [onboardingVisible, setOnboardingVisible] = useState(false);
  // Load the Inter family once, app-wide. Until it resolves the splash
  // stays up; on error we proceed with the system font as fallback.
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
  });
  const [primingVisible, setPrimingVisible] = useState(false);
  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    // Initialise RevenueCat for IAP
    initRevenueCat().then(() => {
      // Sync entitlement → local isPremium on every cold start
      // Handles reinstalls, device switches, and subscription expirations
      syncSubscriptionStatus();
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void syncSubscriptionStatus();
        void maybePromptForRating();
        void refreshMergedOccupations().catch(() => {});
        void refreshFeatureFlags().catch(() => {});
        void getAppDataManifest({ force: true }).catch(() => {});
        // Keep FCM topics in sync with Profile preferences / followed
        // states (either may have changed while the app was backgrounded).
        void getProfile()
          .then((p) => applyNotificationPreferences(
            preferencesFromProfile(p),
            notificationStatesFromProfile(p),
          ))
          .catch(() => {});
      }
    });

    // Initialise FCM — subscribe to all migration topics + register device for watchlist
    let unsubFeed: (() => void) | undefined;
    (async () => {
      try {
        // Watchlist/personal-notification identity is keyed by the Firebase
        // Auth anonymous uid (not the RevenueCat id) so Firestore rules can
        // enforce request.auth.uid == userId. The RevenueCat id is still
        // fetched and passed through for the optional cross-reference link
        // stored on the watchlist doc.
        const revenueCatId = await getRevenueCatUserId().catch(() => undefined);
        const userId = await getWatchlistUid().catch(() => undefined);
        console.log('[_layout] Initializing notifications...');

        // Topics are preference-driven: only the states on the user's
        // profile (subscribedStates, falling back to pinnedStates) and the
        // categories they left on in Profile → Notification Preferences.
        // Subscribing everyone to every state (the old behaviour) made
        // state targeting meaningless and trained users to mute the app.
        const notifProfile = await getProfile().catch(() => null);
        const notifInitSuccess = await initNotifications(
          notificationStatesFromProfile(notifProfile),
          userId ?? undefined,
          revenueCatId ?? undefined,
          { preferences: preferencesFromProfile(notifProfile) },
        );
        
        if (!notifInitSuccess) {
          console.warn('[_layout] ⚠️  Notifications initialization returned false - FCM may not be available');
        } else {
          console.log('[_layout] ✅ Notifications initialized successfully');
        }

        // Track unread count for tab badge — must wait for userId so personalised
        // watchlist alerts are included.
        let latestFeedItems: any[] = [];
        const recount = () => {
          getReadIds().then(readIds => {
            const newCount = latestFeedItems.filter(n => !n.read && !readIds.has(n.id)).length;
            console.log('[_layout] Badge recount:', latestFeedItems.length, 'total,', newCount, 'unread');
            setUnread(newCount);
          });
        };
        const unsubReadChange = onReadChange(recount);

        if (Platform.OS === 'web') {
          // Web: use Firebase JS SDK directly
          initializeFirebaseWeb();
          const unsub = subscribeToNotificationsWeb(
            items => { latestFeedItems = items; recount(); },
            30,
            userId ?? undefined,
          );
          if (unsub) unsubFeed = () => { unsub(); unsubReadChange(); };
          else unsubFeed = unsubReadChange;
        } else {
          const unsubNative = subscribeToFeedPoll(
            items => { latestFeedItems = items; recount(); },
            30,
            userId ?? undefined,
            5000,
          );
          unsubFeed = () => { unsubNative(); unsubReadChange(); };
        }
        
        console.log('[_layout] ✅ Notification feed subscribed');
      } catch (err) {
        console.error('[_layout] ❌ Notification initialization failed:', err);
        // Continue without notifications rather than crash
      }
      
      // Refresh SkillSelect round data on app startup (background)
      try {
        console.log('[_layout] Refreshing SkillSelect round data...');
        await refreshLatestRound();
      } catch (err) {
        console.warn('[_layout] Failed to refresh round data:', err);
      }
    })();

    // First-launch onboarding
    getProfile().then((p) => {
      if (!p.onboardingComplete) {
        setOnboardingVisible(true);
      } else {
        // Returning user who has seen the app's value but never decided on
        // notifications: offer the priming sheet (never the raw OS prompt).
        void maybeShowNotificationPriming();
      }
    });

    // Once-per-day processing-time refresh (silent; screen also pull-to-refreshes)
    refreshProcessingTimes()
      .then(async ({ changes }) => {
        if (!changes.length) return;
        // D3 wiring (full tester sweep): this on-device diff engine used
        // to notify regardless of the Processing times preference. The
        // toggle now genuinely gates it — data still refreshes, the
        // notifications stop.
        const ptProfile = await getProfile().catch(() => null);
        if (ptProfile && ptProfile.notifProcessingTimes === false) return;
        try {
          const Notifications = await import('expo-notifications');
          const validChanges = changes.filter((change) => {
            const values = [change.before.p50, change.before.p90, change.after.p50, change.after.p90];
            if (!values.every((value) => typeof value === 'string' && value.trim().length > 0)) {
              console.warn('[processing-times] skipped malformed change:', change.subclass, change.stream);
              return false;
            }
            return true;
          });
          if (!validChanges.length) return;

          if (validChanges.length > 3) {
            const subclassCount = new Set(validChanges.map((change) => change.subclass)).size;
            await Notifications.scheduleNotificationAsync({
              content: {
                title: 'Visa processing times updated',
                body: `${validChanges.length} processing streams across ${subclassCount} visa subclasses changed. Tap to review.`,
                data: { route: '/processing-times' },
                sound: 'default',
              },
              trigger: null,
            });
            return;
          }

          for (const change of validChanges) {
            const label = change.stream
              ? `${change.name} — ${change.stream}`
              : change.name;
            const medianChanged = change.before.p50 !== change.after.p50;
            const percentileChanged = change.before.p90 !== change.after.p90;
            const direction = medianChanged
              ? processingTimeDirection(change.before.p50, change.after.p50)
              : processingTimeDirection(change.before.p90, change.after.p90);
            const details = [
              medianChanged ? `Median: ${change.before.p50} → ${change.after.p50}` : null,
              percentileChanged ? `90%: ${change.before.p90} → ${change.after.p90}` : null,
            ].filter(Boolean).join('; ');
            await Notifications.scheduleNotificationAsync({
              content: {
                title: `SC ${change.subclass} processing time changed`,
                body: `${label}: ${direction} — ${details}`,
                data: { route: '/processing-times' },
                sound: 'default',
              },
              trigger: null,
            });
          }
        } catch (e) {
          console.warn('[processing-times] notify failed:', e);
        }
      })
      .catch(() => {});

    // Once-per-day skilled occupations refresh (CSOL / MLTSSL / STSOL / ROL)
    void initFeatureFlags().catch(() => {});
    void getAppDataManifest().catch(() => {});
    refreshMergedOccupations()
      .then(async ({ changes }) => {
        if (!changes.length) return;
        try {
          const Notifications = await import('expo-notifications');
          const profile = await getProfile();

          // D3 wiring (full tester sweep): gate this diff engine by the
          // Notification Preferences. A change whose only signal is state
          // coverage (detail carries a "states:" part and no lists/visas
          // part) belongs to State nominations; everything else belongs
          // to Occupation list changes. Each class fires only when its
          // preference is on.
          const occListsOn = profile.notifOccupationLists !== false;
          const stateNomsOn = profile.notifStateNominations !== false;
          const isStateOnlyChange = (c: typeof changes[number]): boolean =>
            c.type === 'updated' &&
            !!c.detail &&
            c.detail.includes('states:') &&
            !c.detail.includes('lists:') &&
            !c.detail.includes('visas:');
          const gatedChanges = changes.filter((c) =>
            isStateOnlyChange(c) ? stateNomsOn : occListsOn,
          );
          if (!gatedChanges.length) return;

          // Build the user's "watch list": anything they care about gets a
          // priority notification; everything else folds into a summary so we
          // don't spam.
          const watchedAnzscos = new Set<string>(
            [
              profile.anzscoCode,
              ...(profile.journeyEntries ?? []).map((e) => e.anzscoCode),
            ].filter((x): x is string => !!x)
          );
          const watchedStates = new Set<string>(profile.pinnedStates ?? []);

          const isWatched = (c: typeof changes[number]): boolean => {
            if (watchedAnzscos.has(c.anzsco)) return true;
            if (watchedStates.size === 0) return false;
            // Mention of a watched state in the change detail counts
            if (c.detail) {
              for (const st of watchedStates) {
                if (c.detail.includes(st)) return true;
              }
            }
            return false;
          };

          const priority = gatedChanges.filter(isWatched);
          const others = gatedChanges.filter((c) => !isWatched(c));

          // Priority: always individual, with ★ prefix
          for (const c of priority) {
            const icon = c.type === 'added' ? '+' : c.type === 'removed' ? '−' : '~';
            const verb =
              c.type === 'added'
                ? 'added to'
                : c.type === 'removed'
                ? 'removed from'
                : 'updated on';
            const lists = c.lists?.join('/') ?? '';
            await Notifications.scheduleNotificationAsync({
              content: {
                title: `★ ${icon} ${c.name} (${c.anzsco})`,
                body: c.detail
                  ? `${verb} ${lists} · ${c.detail}`
                  : `${verb} ${lists}`,
                data: { route: '/occupations', anzsco: c.anzsco },
                sound: 'default',
              },
              trigger: null,
            });
          }

          // Others: small batch → individual (only if no watched items),
          // otherwise fold into a single summary.
          if (others.length > 0) {
            const shouldSummariseOthers =
              priority.length > 0 || others.length > 4;
            if (shouldSummariseOthers) {
              const added = others.filter((c) => c.type === 'added').length;
              const removed = others.filter((c) => c.type === 'removed').length;
              const updated = others.filter((c) => c.type === 'updated').length;
              const parts: string[] = [];
              if (added) parts.push(`${added} added`);
              if (removed) parts.push(`${removed} removed`);
              if (updated) parts.push(`${updated} updated`);
              await Notifications.scheduleNotificationAsync({
                content: {
                  title: 'Skilled Occupation List updated',
                  body: `${parts.join(' · ')} — tap to view`,
                  data: { route: '/occupations' },
                  sound: 'default',
                },
                trigger: null,
              });
            } else {
              for (const c of others) {
                const icon = c.type === 'added' ? '+' : c.type === 'removed' ? '−' : '~';
                const verb =
                  c.type === 'added'
                    ? 'added to'
                    : c.type === 'removed'
                    ? 'removed from'
                    : 'updated on';
                const lists = c.lists?.join('/') ?? '';
                await Notifications.scheduleNotificationAsync({
                  content: {
                    title: `${icon} ${c.name} (${c.anzsco})`,
                    body: c.detail
                      ? `${verb} ${lists} · ${c.detail}`
                      : `${verb} ${lists}`,
                    data: { route: '/occupations' },
                    sound: 'default',
                  },
                  trigger: null,
                });
              }
            }
          }
        } catch (e) {
          console.warn('[skilled-occupations] notify failed:', e);
        }
      })
      .catch(() => {});

    return () => {
      appStateSubscription.remove();
      if (unsubFeed) unsubFeed();
    };
  }, []);

  // Show the value-first priming sheet only when the OS permission has
  // never been decided and the sheet hasn't been shown before. The OS
  // prompt itself is triggered exclusively by the sheet's Enable button
  // (or Profile) — see utils/notifications.ts.
  const maybeShowNotificationPriming = async () => {
    try {
      const [permission, primingShown] = await Promise.all([
        getNotificationPermissionState(),
        hasNotificationPrimingBeenShown(),
      ]);
      if (permission === 'undetermined' && !primingShown) {
        setPrimingVisible(true);
      }
    } catch {}
  };

  const closeOnboarding = async () => {
    setOnboardingVisible(false);
    try {
      const p = await getProfile();
      await saveProfile({ ...p, onboardingComplete: true });
    } catch {}
    // Onboarding has just shown the user what the app does — this is the
    // value-first moment to offer notifications.
    void maybeShowNotificationPriming();
  };

  const handlePrimingEnable = async () => {
    setPrimingVisible(false);
    try {
      const [profile, userId, revenueCatId] = await Promise.all([
        getProfile().catch(() => null),
        getWatchlistUid().catch(() => undefined),
        getRevenueCatUserId().catch(() => undefined),
      ]);
      await enableNotifications(
        notificationStatesFromProfile(profile),
        userId ?? undefined,
        revenueCatId ?? undefined,
        preferencesFromProfile(profile),
      );
    } catch (err) {
      console.warn('[_layout] enableNotifications after priming failed:', err);
    }
  };

  const handlePrimingSkip = async () => {
    setPrimingVisible(false);
    // Remember the choice so we never nag again; the user can still turn
    // notifications on any time in Profile → Notification Preferences.
    await markNotificationPrimingShown().catch(() => {});
  };

  if (!fontsLoaded && !fontError) return null;

  return (
    <AppThemeProvider>
      <RootLayoutContent unread={unread} onboardingVisible={onboardingVisible} closeOnboarding={closeOnboarding} />
      <NotificationPrimingModal
        visible={primingVisible}
        onEnable={handlePrimingEnable}
        onSkip={handlePrimingSkip}
      />
    </AppThemeProvider>
  );
}

function RootLayoutContent({ unread, onboardingVisible, closeOnboarding }: {
  unread: number;
  onboardingVisible: boolean;
  closeOnboarding: () => void;
}) {
  const C = useColors();
  const { isDark } = useTheme();

  return (
    <NavigationThemeProvider value={isDark ? StrictDarkAppTheme : StrictLightAppTheme}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: isDark ? C.secondary : C.primaryDark,
          tabBarInactiveTintColor: C.textMuted,
          tabBarBackground: () => (
            Platform.OS === 'ios'
              ? <BlurView intensity={80} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
              : <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? C.primaryDark : C.white }]} />
          ),
          tabBarStyle: {
            position: 'absolute',
            borderTopColor: OnDark.fillSoft,
            borderTopWidth: 1,
            height: Platform.OS === 'ios' ? 88 : 70,
            paddingBottom: Platform.OS === 'ios' ? 28 : 10,
            paddingTop: 8,
            elevation: 0,
          },
          tabBarLabelStyle: {
            fontSize: FontSize.caption,
            fontFamily: FontFamily.semiBold,
            fontWeight: '600',
            letterSpacing: 0.3,
            marginTop: 2,
          },
          tabBarItemStyle: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
          },
          headerTransparent: true,
          headerStyle: { backgroundColor: 'transparent' },
          headerTintColor: C.textPrimary,
          headerTitleStyle: {
            fontFamily: FontFamily.bold,
            fontWeight: '700',
            fontSize: 18,
            color: C.textPrimary,
          },
          headerBackground: () => (
            Platform.OS === 'ios'
              ? <BlurView intensity={60} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
              : <View style={[StyleSheet.absoluteFill, { backgroundColor: C.background }]} />
          ),
          headerShadowVisible: false,
        }}
        screenListeners={{
          tabPress: () => selection(),
        }}
      >
        {/* ── Visible tabs (5) ─────────────────────────────────────────── */}
        <Tabs.Screen
          name="(tabs)/index"
          options={{
            title: 'Home',
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name={focused ? 'home' : 'home-outline'} color={color} focused={focused} />
            ),
          }}
        />
        <Tabs.Screen
          name="today"
          options={{
            title: 'Today',
            href: null,
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name={focused ? 'sparkles' : 'sparkles-outline'} color={color} focused={focused} />
            ),
          }}
        />
        <Tabs.Screen
          name="watchlist"
          options={{
            title: 'My Plan',
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon
                name={focused ? 'map' : 'map-outline'}
                color={color}
                focused={focused}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="(tabs)/explore"
          options={{
            title: 'Explore',
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name={focused ? 'compass' : 'compass-outline'} color={color} focused={focused} />
            ),
          }}
        />
        <Tabs.Screen
          name="(tabs)/ai"
          options={{
            title: '',
            headerShown: false,
            tabBarIcon: ({ focused }) => <AriaFab focused={focused} />,
            tabBarLabelStyle: { height: 0 },
          }}
        />
        {/* 2.7.0: the Updates tab is DEMOTED — notifications are reached
            from the Home bell + the Home alerts section. The route
            stays alive as a hidden screen so existing deep links and
            notification taps keep working. */}
        <Tabs.Screen
          name="(tabs)/notifications"
          options={{
            title: 'Updates',
            href: null,
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon
                name={focused ? 'notifications' : 'notifications-outline'}
                color={color}
                focused={focused}
                badge={unread}
              />
            ),
          }}
        />
        <Tabs.Screen
          name="(tabs)/profile"
          options={{
            title: 'Profile',
            headerShown: false,
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name="person" color={color} focused={focused} />
            ),
          }}
        />
        {/* ── Hidden screens — accessible via routes, no tab bar entry ── */}
        <Tabs.Screen name="(tabs)/calculator"      options={{ title: 'Points',            href: null }} />
        <Tabs.Screen name="(tabs)/rounds"          options={{ title: 'Rounds',            href: null, headerShown: false }} />
        <Tabs.Screen name="(tabs)/states"          options={{ title: 'States',            href: null, headerShown: false }} />
        <Tabs.Screen name="(tabs)/english-tests"   options={{ title: 'English',           href: null, headerShown: false }} />
        <Tabs.Screen name="(tabs)/skill-assessment" options={{ title: 'Skill Assessment', href: null, headerShown: false }} />
        <Tabs.Screen name="occupations"            options={{ title: 'Occupations',       href: null, headerShown: false }} />
        <Tabs.Screen name="processing-times"       options={{ title: 'Processing Times',  href: null, headerShown: false }} />
        <Tabs.Screen name="visas"                  options={{ title: 'Visa Pathways',     href: null, headerShown: false }} />
        <Tabs.Screen name="admin"                  options={{ href: null, headerShown: false }} />
        <Tabs.Screen name="sources"                options={{ href: null, headerShown: false }} />
        {/* 2.7.0: journey + visa-journey screens are KILLED as separate
            routes — their content is absorbed into My Plan (watchlist)
            as the pathway checklist + visa steps sections. */}
      </Tabs>
      <OnboardingModal visible={onboardingVisible} onClose={closeOnboarding} />
    </NavigationThemeProvider>
  );
}

const tabStyles = StyleSheet.create({
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconInner: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -6,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    backgroundColor: '#EF4444',
  },
  badgeText: {
    fontSize: 9,
    fontFamily: FontFamily.extraBold,
    fontWeight: '800',
    color: Colors.white,
  },
  // kept for backward compat
  iconActive: {
    backgroundColor: 'rgba(255,205,0,0.18)',
    borderWidth: 1,
  },
  fabWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 56,
    height: 56,
    marginTop: Platform.OS === 'ios' ? -22 : -18,
  },
  fab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    borderWidth: 3,
  },
});

export default Sentry.wrap(RootLayout);
