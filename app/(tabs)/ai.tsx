import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Animated,
  Modal,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '../../constants/theme';
import { useColors } from '../../constants/ThemeContext';
import { ChatMessage } from '../../constants/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import { hasExceededLimit, getRemainingUses, incrementUsage } from '../../utils/paywall';
import { getProfile, saveProfile } from '../../utils/storage';
import { PaywallModal } from '../../components/PaywallModal';
import { openExternalUrl } from '../../utils/openExternalUrl';
import { UsageMeter } from '../../components/UsageMeter';
import { sendAriaMessage, AriaHistoryMessage } from '../../utils/aria';
import { recordEngagement } from '../../utils/rateApp';
import Markdown from 'react-native-markdown-display';
import { useLocalSearchParams } from 'expo-router';

// System prompt and Gemini key live on the server (functions/index.js).
// The client only forwards the conversation history.

const SUGGESTIONS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: 'calculator-outline', text: 'What are the published points factors for subclass 189?' },
  { icon: 'map-outline', text: 'How does state nomination work?' },
  { icon: 'language-outline', text: 'What English tests does Home Affairs accept?' },
  { icon: 'location-outline', text: 'What are the published criteria for ANZSCO 261313?' },
];

export default function AiScreen() {
  const Colors = useColors();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [showPaywall, setShowPaywall] = useState(false);
  const flatListRef = useRef<FlatList>(null);
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const themedMarkdownStyles = {
    ...markdownStyles,
    body: { ...markdownStyles.body, color: Colors.textPrimary },
    paragraph: { ...markdownStyles.paragraph, color: Colors.textPrimary },
    heading1: { ...markdownStyles.heading1, color: Colors.textPrimary },
    heading2: { ...markdownStyles.heading2, color: Colors.textPrimary },
    heading3: { ...markdownStyles.heading3, color: Colors.textPrimary },
    link: { ...markdownStyles.link, color: Colors.accent },
    code_inline: { ...markdownStyles.code_inline, backgroundColor: Colors.surfaceRaised, color: Colors.textPrimary },
    fence: { ...markdownStyles.fence, backgroundColor: Colors.surfaceRaised, color: Colors.textPrimary },
    blockquote: { ...markdownStyles.blockquote, borderLeftColor: Colors.accent, backgroundColor: Colors.surfaceRaised },
    table: { ...markdownStyles.table, borderColor: Colors.border },
    th: { ...markdownStyles.th, color: Colors.textPrimary },
    td: { ...markdownStyles.td, color: Colors.textPrimary },
    hr: { ...markdownStyles.hr, backgroundColor: Colors.divider },
  };

  // Load profile on mount
  useEffect(() => {
    (async () => {
      const p = await getProfile();
      setProfile(p);
      const rem = getRemainingUses('aiMessages', p);
      setRemaining(rem);
    })();
  }, []);

  // Auto-trigger a prompt when navigated to with a `prompt` param (e.g. from Home chips)
  const params = useLocalSearchParams<{ prompt?: string }>();
  const autoSentRef = useRef(false);
  useEffect(() => {
    const q = typeof params.prompt === 'string' ? params.prompt.trim() : '';
    if (q && profile && !autoSentRef.current) {
      autoSentRef.current = true;
      void send(q);
    }
  }, [params.prompt, profile]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    if (!profile) {
      alert('Loading profile... Please try again.');
      return;
    }

    // Check if user has exceeded AI message limit
    if (hasExceededLimit('aiMessages', profile)) {
      setShowPaywall(true);
      return;
    }

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      text: trimmed,
      timestamp: new Date(),
    };

    // Snapshot prior conversation for the server (last 20 turns sanitized server-side)
    const history: AriaHistoryMessage[] = messages.map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const responseText = await sendAriaMessage(trimmed, history);

      const aiMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: 'model',
        text: responseText,
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, aiMsg]);

      // Increment usage after successful message
      const updated = incrementUsage('aiMessages', profile);
      setProfile(updated);
      await saveProfile(updated);
      const rem = getRemainingUses('aiMessages', updated);
      setRemaining(rem);

      // Track engagement for review prompt
      recordEngagement('ai_chat');
    } catch (e: any) {
      // Raw backend errors are logged, never shown (S4 fix): the user
      // gets a plain-language message with a working retry.
      console.error('Aria error:', e?.message);
      const errMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: 'model',
        text: "Sorry — I couldn't get an answer just then. Please check your connection and try again.",
        timestamp: new Date(),
        isError: true,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
      setTimeout(() => flatListRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const renderMessage = ({ item }: { item: ChatMessage }) => {
    const isUser = item.role === 'user';
    return (
      <View style={[styles.bubble, isUser ? styles.userBubble : styles.aiBubble]}>
        {!isUser && (
          <View style={styles.aiAvatar}>
            <LinearGradient colors={['#2D1B6E', '#1A0A3D']} style={styles.aiAvatarGrad}>
              <Ionicons name="sparkles" size={14} color={Colors.secondary} />
            </LinearGradient>
          </View>
        )}
        <View style={[styles.bubbleInner, isUser ? styles.userInner : [styles.aiInner, { backgroundColor: Colors.surface, borderColor: Colors.border }]]}>
          {isUser ? (
            <LinearGradient colors={[Colors.primary, Colors.primaryDark]} style={styles.userBubbleGrad}>
              <Text style={[styles.userText, { color: Colors.white }]}>{item.text}</Text>
            </LinearGradient>
          ) : (
            <>
              <Markdown style={themedMarkdownStyles}>{item.text}</Markdown>
              {item.isError && (
                <TouchableOpacity
                  onPress={() => {
                    // Resend the most recent user message; drop the
                    // error bubble so the retry reads as one exchange.
                    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
                    setMessages((prev) => prev.filter((m) => m.id !== item.id));
                    if (lastUser) void send(lastUser.text);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Try again"
                  style={{ marginTop: 8, alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: Colors.secondary }}
                >
                  <Text style={{ color: Colors.secondary, fontSize: 13, fontWeight: '600' }}>Try again</Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { paddingTop: insets.top, backgroundColor: Colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {/* Usage meter for free users */}
      {profile && remaining !== null && !profile.isPremium && (
        <UsageMeter
          feature="aiMessages"
          remaining={remaining}
          onUpgradePress={() => setShowPaywall(true)}
          isPremium={profile.isPremium}
        />
      )}

      {messages.length === 0 ? (
        <View style={styles.empty}>
          {/* Aria avatar */}
          <LinearGradient
            colors={['#2D1B6E', '#1A0A3D']}
            style={styles.ariaAvatar}
          >
            <View style={styles.ariaAvatarRing}>
              <Ionicons name="sparkles" size={34} color={Colors.secondary} />
            </View>
          </LinearGradient>

          <Text style={[styles.emptyTitle, {color: Colors.textPrimary}]}>Hi, I'm Aria</Text>
          <Text style={[styles.emptySub, { color: Colors.textSecondary }]}>Your AI guide to published Australian migration information</Text>

          <View style={styles.suggestions}>
            {SUGGESTIONS.map((s) => (
              <TouchableOpacity key={s.text} style={[styles.chip, { backgroundColor: Colors.surface, borderColor: Colors.border }]} onPress={() => send(s.text)}>
                <Ionicons name={s.icon} size={14} color={Colors.accent} />
                <Text style={[styles.chipText, {color: Colors.textPrimary}]}>{s.text}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={[styles.disclaimer, { backgroundColor: Colors.surface, borderColor: Colors.border }]}>
            <Ionicons name="shield-checkmark-outline" size={13} color={Colors.textMuted} />
            <Text style={[styles.disclaimerText, { color: Colors.textSecondary }]}>
              Aria provides info based on official docs. Double-check on{' '}
              <Text
                style={styles.disclaimerLink}
                onPress={() => void openExternalUrl('https://immi.homeaffairs.gov.au')}
              >
                immi.homeaffairs.gov.au
              </Text>
              {' '}before making decisions.
              {'\n'}Your questions are sent to Google's Gemini AI to generate answers and may be cached on our servers — please don't include identifying details.
            </Text>
          </View>
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={messages}
          renderItem={renderMessage}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
        />
      )}

      {loading && (
        <View style={styles.typing}>
          <View style={[styles.typingDots, { backgroundColor: Colors.surface }]}>
            <ActivityIndicator size="small" color={Colors.accent} />
          </View>
          <Text style={[styles.typingText, { color: Colors.textSecondary }]}>Aria is thinking…</Text>
        </View>
      )}

      <View style={[styles.sourceNote, { borderTopColor: Colors.border }]}>
        <Ionicons name="globe-outline" size={11} color={Colors.accent} style={{ opacity: 0.6 }} />
        <Text style={[styles.sourceNoteText, { color: Colors.textMuted }]}>
          Verify on{' '}
          <Text
            style={styles.sourceNoteLink}
            onPress={() => void openExternalUrl('https://immi.homeaffairs.gov.au')}
          >
            immi.homeaffairs.gov.au
          </Text>
        </Text>
      </View>

      <View style={[styles.inputRow, { marginBottom: tabBarHeight, borderTopColor: Colors.border }]}>
        <TextInput
          style={[styles.input, { backgroundColor: Colors.surface, borderColor: Colors.border, color: Colors.textPrimary }]}
          value={input}
          onChangeText={setInput}
          placeholder="Ask about your visa options…"
          placeholderTextColor={Colors.textMuted}
          multiline
          maxLength={500}
        />
        <TouchableOpacity
          style={[styles.sendBtn, (!input.trim() || loading) && styles.sendBtnDisabled]}
          onPress={() => send(input)}
          disabled={!input.trim() || loading}
        >
          <LinearGradient
            colors={input.trim() && !loading ? [Colors.secondary, '#FFB800'] : [Colors.surface, Colors.surface]}
            style={styles.sendBtnGrad}
          >
            <Ionicons name="send" size={18} color={input.trim() && !loading ? Colors.primaryDark : Colors.textMuted} />
          </LinearGradient>
        </TouchableOpacity>
      </View>

      <PaywallModal
        visible={showPaywall}
        onClose={() => setShowPaywall(false)}
        userId={profile?.userId || 'local_user'}
        title="Unlock Aria AI Premium"
        message="Your 3 free AI questions for today are used up — the free allowance resets every 24 hours."
        feature="aiMessages"
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  // Empty state
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xl },
  ariaAvatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xl,
  },
  ariaAvatarRing: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1,
    borderColor: 'rgba(255,205,0,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, marginBottom: Spacing.xs },
  emptySub: { fontSize: FontSize.md, textAlign: 'center', marginBottom: Spacing.xl, lineHeight: 22 },

  suggestions: { width: '100%', gap: Spacing.sm, marginBottom: Spacing.xl },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm + 2,
    borderWidth: 1,
  },
  chipText: { fontSize: FontSize.sm, fontWeight: FontWeight.medium, flex: 1, minWidth: 0 },
  disclaimer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  disclaimerText: { flex: 1, fontSize: FontSize.xs, lineHeight: 16 },
  disclaimerLink: { textDecorationLine: 'underline' },

  sourceNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 6,
    borderTopWidth: 1,
  },
  sourceNoteText: { fontSize: 10 },
  sourceNoteLink: { fontSize: 10, textDecorationLine: 'underline' },

  // Messages
  list: { padding: Spacing.lg, paddingBottom: Spacing.xl, gap: Spacing.md },
  bubble: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  userBubble: { justifyContent: 'flex-end' },
  aiBubble: { justifyContent: 'flex-start' },
  aiAvatar: { width: 32, height: 32, borderRadius: 16, overflow: 'hidden' },
  aiAvatarGrad: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bubbleInner: { maxWidth: '80%', borderRadius: Radius.xl },
  userInner: { overflow: 'hidden', borderBottomRightRadius: 4 },
  aiInner: {
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    padding: Spacing.md,
  },
  userBubbleGrad: { padding: Spacing.md, borderRadius: Radius.xl, borderBottomRightRadius: 4 },
  bubbleText: { fontSize: FontSize.md, lineHeight: 22 },
  userText: { fontSize: FontSize.md, lineHeight: 22 },

  // Typing
  typing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  typingDots: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typingText: { fontSize: FontSize.sm },

  // Input bar
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: Spacing.md,
    paddingBottom: Platform.OS === 'ios' ? Spacing.xl : Spacing.md,
    gap: Spacing.sm,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    borderRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    fontSize: FontSize.md,
    maxHeight: 120,
    borderWidth: 1,
  },
  sendBtn: { width: 44, height: 44, borderRadius: 22, overflow: 'hidden' },
  sendBtnGrad: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sendBtnDisabled: {},
});

const markdownStyles = StyleSheet.create({
  body: { fontSize: FontSize.md, lineHeight: 22 },
  paragraph: { marginTop: 0, marginBottom: 8 },
  heading1: { fontSize: FontSize.lg, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  heading2: { fontSize: FontSize.md, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  heading3: { fontSize: FontSize.md, fontWeight: '600', marginTop: 6, marginBottom: 4 },
  strong: { fontWeight: '700' },
  em: { fontStyle: 'italic' },
  bullet_list: { marginVertical: 4 },
  ordered_list: { marginVertical: 4 },
  list_item: { marginBottom: 4 },
  link: { textDecorationLine: 'underline' },
  code_inline: {
    borderRadius: 4,
    paddingHorizontal: 4,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: FontSize.sm,
  },
  fence: {
    borderRadius: 6,
    padding: 8,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: FontSize.sm,
    marginVertical: 6,
  },
  blockquote: {
    borderLeftWidth: 3,
    borderLeftColor: Colors.accent,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginVertical: 6,
  },
  table: { borderWidth: 1, borderRadius: 6, marginVertical: 6 },
  thead: { },
  th: { padding: 6, fontWeight: '700' },
  td: { padding: 6 },
  hr: { height: 1, marginVertical: 8 },
});
