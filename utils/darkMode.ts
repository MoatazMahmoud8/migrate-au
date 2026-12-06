import { useColorScheme } from 'react-native';
import { UserProfile } from '../constants/types';

/**
 * Dark mode is ungated (2.7.0, design plan §3) — every user may use it.
 */
export function hasDarkMode(_profile: UserProfile): boolean {
  return true;
}

/**
 * Get the device's system color scheme preference
 */
export function getSystemColorScheme(): 'light' | 'dark' | null {
  return useColorScheme() ?? null;
}

/**
 * Check if dark mode should be active
 * Priority: User preference (if premium) > System preference
 */
export function shouldUseDarkMode(profile: UserProfile | null, userPreference?: boolean): boolean {
  if (!profile) return false;
  
  // Any user's explicit preference wins (dark mode ungated in 2.7.0)
  if (hasDarkMode(profile) && userPreference !== undefined) {
    return userPreference;
  }

  // Otherwise use system preference
  const systemScheme = getSystemColorScheme();
  return systemScheme === 'dark';
}

/**
 * Dark mode colors (when enabled)
 */
export const DarkModeColors = {
  background: '#0F1419',
  surface: '#1A1F2E',
  border: '#2D3748',
  textPrimary: '#F0F4F8',
  textSecondary: '#A0AEC0',
  textMuted: '#718096',
};
