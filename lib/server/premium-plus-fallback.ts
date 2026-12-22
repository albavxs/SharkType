// Used when the private premium package is not installed (local clones without a
// GITHUB_PACKAGES_TOKEN). Every Plus rule is switched off: no subscription grants Plus,
// no streak freezes, no saved snippets, no Mastery layer.
import { deriveStreakFromActivityTimestamps } from '@/lib/streak'

export const PLUS_GRANTING_STATUSES = Object.freeze([] as never[])
export const entitlementGrantsPlus = () => false
export const STREAK_FREEZES_PER_MONTH = 0
export const getFreezeMonth = (timestamp: string) => new Date(Date.parse(timestamp)).toISOString().slice(0, 7)
export const deriveStreakWithFreezes = (activityTimestamps: string[]) =>
  deriveStreakFromActivityTimestamps(activityTimestamps)
export const planStreakFreezes = () => [] as string[]
export const countFreezesInMonth = () => 0
export const getSnippetLibraryPolicy = () => ({ canSave: false, limit: 0 })
export const MASTERY_STARS_PER_CHALLENGE = 0
export const isTrackMasteryEligible = () => false
