export const Colors = {
  // Brand
  primary: '#002D62',
  secondary: '#FFCD00',
  primaryDark: '#001224',
  primaryLight: '#E8EEF8',
  accent: '#00C2FF',      // Electric cyan accent
  accentPurple: '#7C3AED',

  // UI
  background: '#06101F',  // Deep dark navy
  surface: '#0D1F38',     // Card surface
  surfaceRaised: '#112445', // Elevated surface
  border: '#1E3358',
  divider: '#152B4A',
  glass: 'rgba(255,255,255,0.06)',
  glassStrong: 'rgba(255,255,255,0.10)',

  // Text
  textPrimary: '#EDF2FF',
  textSecondary: '#7A9BBF',
  textMuted: '#3D5A80',
  white: '#FFFFFF',

  // Status
  success: '#00D68F',
  successLight: 'rgba(0,214,143,0.15)',
  warning: '#FFB800',
  warningLight: 'rgba(255,184,0,0.15)',
  error: '#FF4757',
  errorLight: 'rgba(255,71,87,0.15)',
  info: '#00C2FF',
  infoLight: 'rgba(0,194,255,0.12)',
};

/** Light theme — same keys as Colors so they're interchangeable */
export const LightColors: typeof Colors = {
  // Brand (keep brand colors the same)
  primary: '#002D62',
  secondary: '#D4A600',       // Slightly deeper gold for contrast on white
  primaryDark: '#001224',
  primaryLight: '#E8EEF8',
  accent: '#0096CC',          // Darker cyan for readability
  accentPurple: '#6D28D9',

  // UI
  background: '#F5F7FA',      // Soft off-white
  surface: '#FFFFFF',         // White cards
  surfaceRaised: '#F0F2F5',   // Slightly tinted elevated surface
  border: '#D1D9E6',
  divider: '#E2E8F0',
  glass: 'rgba(0,0,0,0.04)',
  glassStrong: 'rgba(0,0,0,0.08)',

  // Text
  textPrimary: '#1A202C',     // Near-black for readability
  textSecondary: '#4A5568',   // Dark grey
  textMuted: '#A0AEC0',       // Medium grey
  white: '#FFFFFF',

  // Status
  success: '#00B377',
  successLight: 'rgba(0,179,119,0.12)',
  warning: '#D99700',
  warningLight: 'rgba(217,151,0,0.12)',
  error: '#E53E3E',
  errorLight: 'rgba(229,62,62,0.12)',
  info: '#0096CC',
  infoLight: 'rgba(0,150,204,0.10)',
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
};

export const Radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  full: 999,
};

export const FontSize = {
  caption: 10,
  xs: 11,
  sm: 13,
  md: 15,
  lg: 17,
  xl: 20,
  xxl: 24,
  xxxl: 30,
  display: 38,
};

/**
 * Inter family names as registered by @expo-google-fonts/inter.
 * Loaded once in app/_layout.tsx (splash-gated, system-font fallback).
 * Pair each fontFamily with the matching FontWeight token — on Android a
 * named weight file renders correctly only when the family itself encodes
 * the weight, so styles should set fontFamily rather than rely on
 * fontWeight alone.
 */
export const FontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semiBold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  extraBold: 'Inter_800ExtraBold',
};

/**
 * Categorical palette — data-driven accent colours (per test, visa,
 * authority category, notification category…). These are intentionally
 * theme-independent: they identify a category, not a surface, so the same
 * hue is used in light and dark mode. Screens must reference these tokens
 * instead of hard-coding hex literals in data tables or styles.
 */
export const CategoryColors = {
  blue: '#4F8EF7',
  cyan: '#00C2FF',
  teal: '#0096CC',
  purple: '#A78BFA',
  purpleDark: '#7C3AED',
  pink: '#FF6B8A',
  pinkLight: '#F472B6',
  orange: '#FF7043',
  orangeLight: '#FB923C',
  green: '#00D68F',
  emerald: '#34D399',
  blueLight: '#60A5FA',
  gold: '#D4A600',
  goldBright: '#FFCD00',
  amber: '#FFB800',
  amberLight: '#FBBF24',
  grey: '#6B7280',
  slate: '#94A3B8',
  /** "Official source" badge pair (light-green chip on either theme). */
  officialBg: '#DCFCE7',
  officialText: '#15803D',
};

/** Fixed dark gradients used on hero/header cards in both themes. */
export const Gradients = {
  header: ['#001A3D', '#001224'] as const,
  profileHeader: ['#001224', '#0D1F38'] as const,
  partner: ['#0A1A2E', '#0D2240'] as const,
  premium: ['#0A3D1F', '#0D5C2E'] as const,
  avatar: ['#FFCD00', '#FFB800'] as const,
};

/** Translucent overlays for content sitting on dark hero surfaces. */
export const OnDark = {
  textMuted: 'rgba(255,255,255,0.65)',
  icon: 'rgba(255,255,255,0.72)',
  textSub: 'rgba(255,255,255,0.75)',
  textStrong: 'rgba(255,255,255,0.82)',
  fill: 'rgba(255,255,255,0.12)',
  fillSoft: 'rgba(255,255,255,0.08)',
  border: 'rgba(255,255,255,0.2)',
};

/** Modal scrims (theme-independent). */
export const Scrim = {
  standard: 'rgba(0,0,0,0.6)',
  strong: 'rgba(0,0,0,0.65)',
};

/** Minimum touch target (dp) — Apple HIG / Material accessibility floor. */
export const MinTouch = 44;

export const FontWeight = {
  regular: '400' as const,
  medium: '500' as const,
  semiBold: '600' as const,
  bold: '700' as const,
  extraBold: '800' as const,
};
