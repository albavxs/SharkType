import 'server-only'

import type { Database } from '@/lib/supabase/database'

// Plus business rules live in the private package. Installed during prebuild by
// scripts/install-premium-package.mjs; without it, lib/server/premium-plus-fallback.ts
// keeps every Plus rule switched off.
// @ts-expect-error Private package is intentionally absent from the public lockfile.
import * as privatePlusModule from '@albavxs/sharktype-premium/plus'

export interface DerivedStreak {
  current: number
  lastPracticeDate: string
  lastActivityAt: string
  lastStreakAt: string
}

export interface EntitlementRow {
  status: string
  expires_at: string | null
}

export interface MasteryTrackInput {
  id: string
  section?: string
  textLanguages?: unknown
}

type EntitlementStatus = Database['public']['Tables']['user_entitlements']['Row']['status']

interface PrivatePlusRuntime {
  PLUS_GRANTING_STATUSES: readonly EntitlementStatus[]
  entitlementGrantsPlus: (row: EntitlementRow, nowMs?: number) => boolean
  STREAK_FREEZES_PER_MONTH: number
  getFreezeMonth: (timestamp: string) => string
  deriveStreakWithFreezes: (activityTimestamps: string[], freezeTimestamps?: string[]) => DerivedStreak
  planStreakFreezes: (input: {
    activityTimestamps: string[]
    freezeTimestamps: string[]
    nowIso: string
    monthlyLimit?: number
  }) => string[]
  countFreezesInMonth: (freezeTimestamps: string[], nowIso: string) => number
  getSnippetLibraryPolicy: (isPlus: boolean) => { canSave: boolean; limit: number }
  MASTERY_STARS_PER_CHALLENGE: number
  isTrackMasteryEligible: (track: MasteryTrackInput, summary: { totalCount: number }) => boolean
}

const plus = privatePlusModule as unknown as PrivatePlusRuntime

export const PLUS_GRANTING_STATUSES = plus.PLUS_GRANTING_STATUSES
export const entitlementGrantsPlus = plus.entitlementGrantsPlus
export const STREAK_FREEZES_PER_MONTH = plus.STREAK_FREEZES_PER_MONTH
export const getFreezeMonth = plus.getFreezeMonth
export const deriveStreakWithFreezes = plus.deriveStreakWithFreezes
export const planStreakFreezes = plus.planStreakFreezes
export const countFreezesInMonth = plus.countFreezesInMonth
export const getSnippetLibraryPolicy = plus.getSnippetLibraryPolicy
export const MASTERY_STARS_PER_CHALLENGE = plus.MASTERY_STARS_PER_CHALLENGE
export const isTrackMasteryEligible = plus.isTrackMasteryEligible
