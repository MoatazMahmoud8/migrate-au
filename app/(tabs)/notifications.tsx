import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  ScrollView,
  Platform,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, Radius, FontSize, FontWeight, CategoryColors, OnDark, MinTouch, FontFamily } from '../../constants/theme';
import { useColors } from '../../constants/ThemeContext';
import {
  subscribeToFeed,
  markAsRead,
  markAllAsRead,
  getReadIds,
  onReadChange,
  AppNotification,
} from '../../utils/notifications';
import { useFocusEffect } from '@react-navigation/native';
import { subscribeToFeedPoll } from '../../utils/notifications-poll';
import { subscribeToNotificationsWeb, initializeFirebaseWeb } from '../../utils/firebaseWeb';
import { subscribeToApprovedNews, NewsItem } from '../../utils/newsFeed';
import { getNewsHeadline, getNewsSourceLabel, getNewsUrl } from '../../utils/newsDisplay';
import { getRevenueCatUserId } from '../../utils/iap';
import { SourceValidator } from '../../utils/sourceValidator';
import NotificationDetail from '../../components/NotificationDetail';
import InAppBrowser from '../../components/InAppBrowser';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { useNavigation } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';

const CATEGORY_COLORS: Record<string, string> = {
  'Policy Update':          Colors.accent,         // Cyan
  'Visa Change':            Colors.error,          // Red
  'SkillSelect Round':      Colors.secondary,      // Yellow/Gold
  'News':                   Colors.info,           // Cyan
  'Government Update':      Colors.primary,        // Dark Blue
  'Processing Time':        Colors.success,        // Green
  'State Nomination':       CategoryColors.orangeLight, // Orange
  'ANZSCO Occupation List': Colors.success,        // Green
  'ANZSCO Classification':  Colors.success,        // Green
  'Points Test':            Colors.accentPurple,   // Purple
};

const CATEGORY_ICONS: Record<string, string> = {
  'Policy Update':          'document-text',
  'Visa Change':            'alert-circle',
  'SkillSelect Round':      'trophy',
  'Points Test':            'stats-chart',
  'Processing Time':        'time',
  'State Nomination':       'location',
  'ANZSCO Occupation List': 'briefcase',
  'ANZSCO Classification':  'briefcase',
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1)  return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

async function mergeLocalReadState(items: AppNotification[]): Promise<AppNotification[]> {
  const readIds = await getReadIds();
  return items.map(item => ({
    ...item,
    read: Boolean(item.read) || readIds.has(item.id),
  }));
}

function NotificationCard({
  item,
  onRead,
  onTap,
}: {
  item: AppNotification;
  onRead: (id: string) => void;
  onTap: (notification: AppNotification) => void;
}) {
  const Colors = useColors();
  const color = CATEGORY_COLORS[item.category] ?? Colors.accent;
  const icon  = (CATEGORY_ICONS[item.category] ?? 'notifications') as any;
  const source = SourceValidator.getSafeSource(item.source);

  const handlePress = useCallback(() => {
    if (!item.read) onRead(item.id);
    // Show detail screen instead of opening URL directly
    onTap(item);
  }, [item, onRead, onTap]);

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: Colors.surface, borderColor: Colors.border }, !item.read && [styles.cardUnread, { backgroundColor: Colors.surfaceRaised }]]}
      activeOpacity={0.75}
      onPress={handlePress}
    >
      {/* Left accent bar */}
      <View style={[styles.accentBar, { backgroundColor: color }]} />

      {/* Icon */}
      <View style={[styles.iconWrap, { backgroundColor: `${color}20` }]}>
        <Ionicons name={icon} size={18} color={color} />
      </View>

      {/* Content */}
      <View style={styles.content}>
        <View style={styles.row}>
          <Text style={[styles.category, { color: Colors.textMuted }]}>{item.category}</Text>
          <Text style={[styles.time, { color: Colors.textMuted }]}>{timeAgo(item.timestamp)}</Text>
        </View>
        <Text style={[styles.title, { color: Colors.textPrimary }]} numberOfLines={2}>{item.title}</Text>
        <Text style={[styles.body, { color: Colors.textSecondary }]}  numberOfLines={2}>{item.body}</Text>
        <Text style={[styles.source, { color: Colors.textMuted }]}>Source: {source}</Text>
      </View>

      {/* Unread dot - Sentry Blue */}
      {!item.read && <View style={styles.dot} />}
    </TouchableOpacity>
  );
}

export default function NotificationsScreen() {
  const Colors = useColors();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const [feed, setFeed]           = useState<AppNotification[]>([]);
  const [newsItems, setNewsItems] = useState<NewsItem[]>([]);
  const [loading, setLoading]     = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [stateFilter, setStateFilter] = useState<string>('all');
  const [selectedNotification, setSelectedNotification] = useState<AppNotification | null>(null);
  const [showInAppBrowser, setShowInAppBrowser] = useState(false);
  const [browserUrl, setBrowserUrl] = useState<string | null>(null);

  // Deep-link: when tapping an FCM notification, open the specific notification
  const { notificationId: deepLinkedId } = useLocalSearchParams<{ notificationId?: string }>();
  const deepLinkedIdRef = React.useRef<string | null>(null);

  // When a new deepLinkedId arrives (from notification tap), store it.
  // Once the feed loads, open the matching notification automatically.
  useEffect(() => {
    if (deepLinkedId) {
      deepLinkedIdRef.current = deepLinkedId;
    }
  }, [deepLinkedId]);

  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | undefined;
    const updateFeed = async (items: AppNotification[]) => {
      const mergedItems = await mergeLocalReadState(items || []);
      if (cancelled) return;
      setFeed(mergedItems);
      setLoading(false);
      setRefreshing(false);
    };
    (async () => {
      try {
        const uid = await getRevenueCatUserId().catch(() => '');
        if (cancelled) return;

        // Use web Firebase on web, native Firebase on mobile
        if (Platform.OS === 'web') {
          initializeFirebaseWeb();
          unsub = subscribeToNotificationsWeb(
            items => {
              try {
                if (!cancelled) {
                  console.log('[notifications.tsx] Web update - items:', items?.length || 0);
                  void updateFeed(items || []);
                }
              } catch (err) {
                console.error('[notifications.tsx] Error updating feed from web:', err);
                setLoading(false);
                setRefreshing(false);
              }
            },
            30,
            uid || undefined,
          ) || undefined;
        } else {
          console.log('[notifications.tsx] Using polling-based notification sync');
          unsub = subscribeToFeedPoll(
            items => {
              try {
                if (!cancelled) {
                  console.log('[notifications.tsx] Poll update - items:', items?.length || 0);
                  void updateFeed(items || []);
                }
              } catch (err) {
                console.error('[notifications.tsx] Error updating feed from poll:', err);
                setLoading(false);
                setRefreshing(false);
              }
            },
            30,
            uid || undefined,
            5000, // Poll every 5 seconds
          );
        }
      } catch (err) {
        console.error('[notifications.tsx] Error in notification setup:', err);
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      if (unsub) {
        try {
          unsub();
        } catch (err) {
          console.error('[notifications.tsx] Error unsubscribing:', err);
        }
      }
    };
  }, []);

  // Live-subscribe to approved media news (`news_items`) so items approved
  // via the Admin Action Center's "Approve & Send" appear here immediately,
  // using the SAME dataset the Home screen reads from.
  useEffect(() => {
    const unsub = subscribeToApprovedNews((items) => setNewsItems(items), 50);
    return () => { try { unsub(); } catch {} };
  }, []);

  useEffect(() => onReadChange(() => {
    getReadIds().then(readIds => {
      setFeed(prev => prev.map(item => ({
        ...item,
        read: Boolean(item.read) || readIds.has(item.id),
      })));
    });
  }), []);

  const handleRead = useCallback((id: string) => {
    markAsRead(id);
    setFeed(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
  }, []);

  const handleNotificationTap = useCallback((notification: AppNotification) => {
    setSelectedNotification(notification);
  }, []);

  const handleCloseDetail = useCallback(() => {
    setSelectedNotification(null);
    setShowInAppBrowser(false);
    setBrowserUrl(null);
  }, []);

  const handleReadSource = useCallback((url: string) => {
    setBrowserUrl(url);
    setShowInAppBrowser(true);
  }, []);

  const handleCloseInAppBrowser = useCallback(() => {
    setShowInAppBrowser(false);
    setBrowserUrl(null);
  }, []);

  // Reset to list view when tab is tapped while already focused (re-tap)
  useEffect(() => {
    const unsubTabPress = navigation.addListener('tabPress' as any, (e: any) => {
      if (selectedNotification || showInAppBrowser) {
        e.preventDefault();
        setSelectedNotification(null);
        setShowInAppBrowser(false);
        setBrowserUrl(null);
      }
    });
    return () => { unsubTabPress(); };
  }, [navigation, selectedNotification, showInAppBrowser]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    // Safety timeout — stop spinner after 5 seconds even if no new data
    setTimeout(() => setRefreshing(false), 5000);
  }, []);

  // Map approved news_items into the same AppNotification shape so the
  // Updates tab renders one unified, sorted list — never a raw competitor URL.
  const mappedNews = useMemo<AppNotification[]>(() => newsItems.map((item) => ({
    id: `news-${item.id}`,
    title: getNewsHeadline(item),
    body: (typeof item.summary === 'object' && item.summary?.whatChanged) || item.body || '',
    url: getNewsUrl(item) || '',
    category: item.category || 'News',
    topic: 'news',
    timestamp: item.createdAt || item.timestamp || '',
    read: true,
    source: getNewsSourceLabel(item),
    sourceUrl: getNewsUrl(item),
  })), [newsItems]);

  const unifiedFeed = useMemo<AppNotification[]>(() => {
    return [...feed, ...mappedNews].sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }, [feed, mappedNews]);

  // Watch the unified feed (notifications + mapped news_items) as soon as
  // items arrive, check if we have a pending deep-link. news_items are
  // remapped with a `news-` prefixed id (see mappedNews above), but the FCM
  // payload carries the raw Firestore doc id, so match both forms.
  useEffect(() => {
    const targetId = deepLinkedIdRef.current;
    if (!targetId || unifiedFeed.length === 0) return;
    const match = unifiedFeed.find((n) => n.id === targetId || n.id === `news-${targetId}`);
    if (match) {
      deepLinkedIdRef.current = null; // consume it
      setSelectedNotification(match);
      if (!match.read) void markAsRead(match.id);
    }
  }, [unifiedFeed]);

  const filteredFeed = useMemo(() => {
    let items = unifiedFeed;
    if (stateFilter === 'unread') return items.filter(n => !n.read);
    if (stateFilter === 'FED') items = items.filter(n => !n.state || n.state === 'FED' || n.state === 'Federal');
    else if (stateFilter !== 'all') items = items.filter(n => (n.state ?? '').toUpperCase() === stateFilter);
    return items;
  }, [unifiedFeed, stateFilter]);

  const unreadCount = feed.filter(n => !n.read).length;

  // Mark all as read whenever this screen comes into focus
  useFocusEffect(useCallback(() => {
    const unreadIds = feed.filter(n => !n.read).map(n => n.id);
    if (unreadIds.length > 0) {
      markAllAsRead(unreadIds);
      setFeed(prev => prev.map(n => ({ ...n, read: true })));
    }
  }, [feed]));

  const FILTERS: { id: string; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}` },
    { id: 'FED', label: 'Federal' },
    { id: 'NSW', label: 'NSW' },
    { id: 'VIC', label: 'VIC' },
    { id: 'QLD', label: 'QLD' },
    { id: 'WA',  label: 'WA'  },
    { id: 'SA',  label: 'SA'  },
    { id: 'TAS', label: 'TAS' },
    { id: 'ACT', label: 'ACT' },
    { id: 'NT',  label: 'NT'  },
  ];

  // Render based on current state
  if (showInAppBrowser && browserUrl) {
    return (
      <ErrorBoundary>
        <InAppBrowser url={browserUrl} onClose={handleCloseInAppBrowser} />
      </ErrorBoundary>
    );
  }

  if (selectedNotification) {
    return (
      <ErrorBoundary>
        <NotificationDetail
          notification={selectedNotification}
          onClose={handleCloseDetail}
          onReadSource={handleReadSource}
        />
      </ErrorBoundary>
    );
  }

  // Render main notifications list
  return (
    <ErrorBoundary>
    <View style={[styles.screen, { paddingTop: insets.top + 60, backgroundColor: Colors.background }]}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.heading, { color: Colors.textPrimary }]}>Updates</Text>
        {unreadCount > 0 && (
          <View style={styles.badge}>
            <Text style={[styles.badgeText, {color: Colors.textPrimary}]}>{unreadCount}</Text>
          </View>
        )}
      </View>

      {/* State filter pills */}
      <View style={[styles.filterRow, { backgroundColor: Colors.background }]}>
        {FILTERS.map((f) => {
          const active = stateFilter === f.id;
          return (
            <TouchableOpacity
              key={f.id}
              style={[styles.pill, { backgroundColor: Colors.surface, borderColor: Colors.border }, active && styles.pillActive]}
              activeOpacity={0.8}
              onPress={() => setStateFilter(f.id)}
            >
              <Text style={[styles.pillText, { color: Colors.textMuted }, active && styles.pillTextActive]}>{f.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View style={{ paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm, gap: Spacing.md }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={styles.skeletonCard}>
              <View style={styles.skeletonBar} />
              <View style={styles.skeletonContent}>
                <View style={[styles.skeletonLine, { width: '40%' }]} />
                <View style={[styles.skeletonLine, { width: '85%', marginTop: 8 }]} />
                <View style={[styles.skeletonLine, { width: '60%', marginTop: 6 }]} />
              </View>
            </View>
          ))}
        </View>
      ) : filteredFeed.length === 0 ? (
        <ScrollView contentContainerStyle={styles.empty} scrollEnabled={false}>
          <View style={styles.emptyIconBadge}>
            <Ionicons name="newspaper-outline" size={40} color={Colors.accent} />
          </View>
          <Text style={[styles.emptyText, { color: Colors.textSecondary }]}>{feed.length === 0 ? 'No updates yet' : 'No updates for this filter'}</Text>
          <Text style={[styles.emptySubtext, { color: Colors.textMuted }]}>
            {feed.length === 0
              ? "You'll be notified when Home Affairs, states, or occupation lists change — we check the official sources every few hours on weekdays."
              : 'Try changing your filter or check back later.'}
          </Text>
        </ScrollView>
      ) : (
        <FlatList
          data={filteredFeed}
          keyExtractor={(item, index) => item?.id || `notification-${index}`}
          renderItem={({ item, index }) => {
            try {
              if (!item) {
                console.warn('[notifications] Null item at index:', index);
                return null;
              }
              return (
                <NotificationCard 
                  item={item} 
                  onRead={handleRead}
                  onTap={handleNotificationTap}
                />
              );
            } catch (err) {
              console.error('[notifications] Error rendering NotificationCard at index', index, ':', err);
              return (
                <View style={styles.errorItem}>
                  <Text style={[styles.errorText, {color: Colors.textPrimary}]}>Error loading notification</Text>
                </View>
              );
            }
          }}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.accent}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
    gap: Spacing.md,
  },
  heading: {
    fontSize: FontSize.xxl,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold as any,
  },
  badge: {
    borderRadius: 12,
    minWidth: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: {
    fontSize: FontSize.xs,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold,
  },
  list: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 100,
    gap: Spacing.md,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    gap: Spacing.md,
    paddingRight: Spacing.md,
    paddingVertical: Spacing.md,
  },
  cardUnread: {
    borderColor: Colors.accent + '40',
  },
  accentBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
    marginLeft: 0,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    flex: 1,
    overflow: 'hidden',
  },
  category: {
    fontSize: FontSize.caption,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 4,
    flexShrink: 1,
  },
  time: {
    fontFamily: FontFamily.regular, fontSize: FontSize.xs,
    flexShrink: 0,
  },
  title: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.bold, fontWeight: FontWeight.bold as any,
    lineHeight: 18,
  },
  body: {
    fontFamily: FontFamily.regular, fontSize: FontSize.xs,
    lineHeight: 16,
  },
  source: {
    fontFamily: FontFamily.regular, fontSize: FontSize.caption,
    marginTop: 6,
    fontStyle: 'italic',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  empty: {
    alignItems: 'center',
    paddingTop: 80,
    paddingHorizontal: Spacing.xl,
    gap: Spacing.md,
  },
  emptyIconBadge: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: Colors.accent + '1A',
    borderWidth: 1,
    borderColor: Colors.accent + '40',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyText: {
    fontSize: FontSize.lg,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold as any,
  },
  emptySubtext: {
    fontFamily: FontFamily.regular, fontSize: FontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
    paddingTop: 2,
    gap: 8,
    flexWrap: 'wrap',
    zIndex: 10,
  },
  filterGradientOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 80,
    height: '100%',
    zIndex: 11,
  },
  pill: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    minHeight: MinTouch,
    borderRadius: Radius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    backgroundColor: Colors.secondary + '26',
  },
  pillText: {
    fontSize: FontSize.xs,
    fontFamily: FontFamily.semiBold, fontWeight: FontWeight.semiBold,
  },
  pillTextActive: {
  },
  skeletonCard: {
    flexDirection: 'row',
    borderRadius: Radius.lg,
    overflow: 'hidden',
    minHeight: 84,
    borderWidth: 1,
  },
  skeletonBar: {
    width: 4,
    backgroundColor: OnDark.fillSoft,
  },
  skeletonContent: {
    flex: 1,
    padding: Spacing.md,
  },
  skeletonLine: {
    height: 10,
    borderRadius: 5,
    backgroundColor: OnDark.fillSoft,
  },
  errorItem: {
    padding: Spacing.md,
    marginHorizontal: Spacing.md,
    marginVertical: Spacing.sm,
    borderRadius: Radius.md,
    borderLeftWidth: 3,
    borderLeftColor: Colors.error,
  },
  errorText: {
    fontSize: FontSize.sm,
    fontFamily: FontFamily.medium, fontWeight: FontWeight.medium,
  },
});
