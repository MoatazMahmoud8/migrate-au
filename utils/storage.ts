import AsyncStorage from '@react-native-async-storage/async-storage';
import { UserProfile } from '../constants/types';

const PROFILE_KEY = '@migrate_au_profile';

// Premium comes ONLY from the RevenueCat entitlement, synced into
// profile.isPremium by utils/iap syncSubscriptionStatus(). There is
// deliberately NO dev override here any more: the previous
// `DEV_PREMIUM = __DEV__` force-grant persisted isPremium:true into
// AsyncStorage on any dev-build run (saveProfile merges getProfile's
// output), and the stored flag then survived into later builds on the
// same install — premium shown with no entitlement behind it, which is
// exactly the broken state Mo hit on device on 6 Dec 2026 (Premium
// Member + "Renews in 0 days" + an empty manage sheet).
const defaultProfile: UserProfile = {
  name: '',
  anzscoCode: '',
  isPremium: false,
  subscribedStates: [],
  subscribedOccupation: '',
  journeyStage: 0,
  journeyEntries: [],
  pinnedStates: [],
  onboardingComplete: false,
};

export async function getProfile(): Promise<UserProfile> {
  try {
    const json = await AsyncStorage.getItem(PROFILE_KEY);
    if (!json) return defaultProfile;
    return { ...defaultProfile, ...JSON.parse(json) };
  } catch {
    return defaultProfile;
  }
}

export async function saveProfile(profile: Partial<UserProfile>): Promise<void> {
  const current = await getProfile();
  await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify({ ...current, ...profile }));
}
