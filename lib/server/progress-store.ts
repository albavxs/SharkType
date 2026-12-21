import type { SupabaseClient } from '@supabase/supabase-js'
import type { AuthProfile, LeaderboardEntry } from '@/lib/auth-types'
import {
  applySessionToProgress,
  calculateRankedPoints,
  calculateXpEarned,
  computeRankedAggregate,
  computeAverageWPM,
  createDefaultProgress,
  deriveStreakFromActivityTimestamps,
  deriveProgressSummary,
  getLevel,
  isRankedEligibleSnippet,
  reconcileStreakOnLogin,
  type SessionInput,
  type SessionOutput,
  type SessionRecord,
  type StreakNotification,
  type UserProgress,
} from '@/lib/gamification'
import type { Database } from '@/lib/supabase/database'
import type { ImportedProgressSnapshot, ImportedSessionRecord } from '@/lib/server/session-validation'
import { ensureProfileForUser, getOwnProfile } from './auth-profile'
import { collectProgressUnlocks, reconcileHistoricalUnlocks } from './achievements'
import { recordFeedEvent } from './feed-store'
import { isCustomSnippetId } from '@/lib/custom-snippets'
import { getSafeErrorDetails, logStructuredError } from './safe-logging'
import { applyStreakFreezesIfEligible, deleteStreakFreezes, listStreakFreezeTimestamps } from './streak-freeze-store'
import { deriveStreakWithFreezes } from './plus-rules'

type DBClient = SupabaseClient<Database>
type TypingSessionRow = Database['public']['Tables']['typing_sessions']['Row']
type ProfileRow = Database['public']['Tables']['profiles']['Row']

export interface ProfileProgressPayload {
  profile: AuthProfile
  progress: UserProgress
  streakNotification: StreakNotification | null
}

function mapProfileRow(row: Database['public']['Tables']['profiles']['Row']): AuthProfile {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    provider: row.provider,
    emailVerified: row.email_verified,
    isSuperUser: row.is_super_user,
    localImportedAt: row.local_imported_at,
    onboardingCompleted: row.onboarding_completed,
    introTourVersionSeen: row.intro_tour_version_seen,
  }
}

function mapSessionRow(row: Database['public']['Tables']['typing_sessions']['Row']): SessionRecord {
  return {
    date: row.created_at.slice(0, 10),
    languageId: row.language_id,
    snippetId: row.snippet_id,
    wpm: row.wpm,
    rawWpm: row.raw_wpm,
    accuracy: row.accuracy,
    errors: row.errors,
    duration: row.duration,
    difficulty: row.difficulty as SessionRecord['difficulty'],
    xpEarned: row.xp_earned,
    rankedEligible: row.ranked_eligible,
    rankedPoints: row.ranked_points,
  }
}

function streakStatesEqual(a: UserProgress['streak'], b: UserProgress['streak']): boolean {
  return (
    a.current === b.current &&
    a.lastPracticeDate === b.lastPracticeDate &&
    a.lastActivityAt === b.lastActivityAt &&
    a.lastStreakAt === b.lastStreakAt
  )
}

function buildInsertedSession(input: SessionInput, output: SessionOutput, createdAt: string) {
  return {
    language_id: input.languageId,
    snippet_id: input.snippetId,
    wpm: input.wpm,
    raw_wpm: input.rawWpm,
    accuracy: input.accuracy,
    errors: input.errors,
    duration: input.duration,
    difficulty: input.difficulty,
    xp_earned: output.xpEarned,
    ranked_points: output.rankedPointsEarned,
    ranked_eligible: output.rankedEligible,
    created_at: createdAt,
  }
}

function buildImportedCreatedAt(date: string, index: number): string {
  const hour = 12 + (Math.floor(index / 3600) % 12)
  const minute = Math.floor(index / 60) % 60
  const second = index % 60
  const hh = String(hour).padStart(2, '0')
  const mm = String(minute).padStart(2, '0')
  const ss = String(second).padStart(2, '0')
  return `${date}T${hh}:${mm}:${ss}.000Z`
}

function orderImportedHistory(history: ImportedSessionRecord[]): ImportedSessionRecord[] {
  return [...history]
    .map((record, index) => ({ record, index }))
    .sort((a, b) => {
      if (a.record.date === b.record.date) {
        return a.index - b.index
      }
      return a.record.date.localeCompare(b.record.date)
    })
    .map((entry) => entry.record)
}

export function buildProgressAggregate(userId: string, progress: UserProgress) {
  const summary = deriveProgressSummary(progress)

  return {
    user_id: userId,
    total_xp: progress.totalXP,
    current_streak: progress.streak.current,
    last_practice_date: progress.streak.lastPracticeDate || null,
    last_activity_at: progress.streak.lastActivityAt || null,
    last_streak_at: progress.streak.lastStreakAt || null,
    best_wpm: summary.bestWPM,
    best_accuracy: summary.bestAccuracy,
    total_sessions: summary.totalSessions,
    ranked_score: progress.rankedScore,
    ranked_sessions: progress.rankedSessions,
    completed_track_ids: progress.completedTrackIds || [],
  }
}

function buildLanguageRows(userId: string, progress: UserProgress) {
  return Object.entries(progress.languages).map(([languageId, entry]) => ({
    user_id: userId,
    language_id: languageId,
    completed_snippet_ids: entry.completedSnippetIds,
    best_wpm: entry.bestWPM,
    best_accuracy: entry.bestAccuracy,
    total_sessions: entry.totalSessions,
  }))
}

function buildImportedSessionRows(userId: string, history: SessionRecord[]) {
  return [...history].reverse().map((record, index) => {
    const difficulty = record.difficulty ?? 'easy'

    return {
      user_id: userId,
      language_id: record.languageId,
      snippet_id: record.snippetId,
      wpm: record.wpm,
      raw_wpm: record.rawWpm ?? record.wpm,
      accuracy: record.accuracy,
      errors: record.errors,
      duration: record.duration,
      difficulty,
      xp_earned: record.xpEarned,
      ranked_eligible: isRankedEligibleSnippet(record.languageId, record.snippetId) && (record.rankedEligible ?? true),
      ranked_points: record.rankedPoints ?? calculateRankedPoints({
        languageId: record.languageId,
        wpm: record.wpm,
        rawWpm: record.rawWpm ?? record.wpm,
        accuracy: record.accuracy,
        errors: record.errors,
        difficulty,
      }),
      created_at: buildImportedCreatedAt(record.date, index),
    }
  })
}

function buildProgressFromImportedSnapshot(snapshot: ImportedProgressSnapshot): UserProgress {
  const progress = createDefaultProgress()
  progress.completedTrackIds = snapshot.completedTrackIds

  if (snapshot.history.length === 0) {
    return progress
  }

  const orderedHistory = orderImportedHistory(snapshot.history)
  const persistedHistory: SessionRecord[] = []
  const activityTimestamps: string[] = []

  for (const record of orderedHistory) {
    const languageProgress = progress.languages[record.languageId] ?? {
      completedSnippetIds: [],
      bestWPM: 0,
      bestAccuracy: 0,
      totalSessions: 0,
    }
    const isCustom = isCustomSnippetId(record.snippetId)
    const isFirstTime = !isCustom && !languageProgress.completedSnippetIds.includes(record.snippetId)
    const xpEarned = calculateXpEarned({
      languageId: record.languageId,
      snippetId: record.snippetId,
      wpm: record.wpm,
      rawWpm: record.rawWpm,
      accuracy: record.accuracy,
      errors: record.errors,
      duration: record.duration,
      difficulty: record.difficulty,
    }) + (isFirstTime ? 5 : 0)
    const rankedEligible = isRankedEligibleSnippet(record.languageId, record.snippetId)
    const rankedPoints = rankedEligible
      ? calculateRankedPoints({
          languageId: record.languageId,
          wpm: record.wpm,
          rawWpm: record.rawWpm,
          accuracy: record.accuracy,
          errors: record.errors,
          difficulty: record.difficulty,
        })
      : 0

    if (isFirstTime) {
      languageProgress.completedSnippetIds.push(record.snippetId)
    }

    if (!isCustom) {
      languageProgress.bestWPM = Math.max(languageProgress.bestWPM, record.wpm)
      languageProgress.bestAccuracy = Math.max(languageProgress.bestAccuracy, record.accuracy)
    }
    languageProgress.totalSessions += 1
    progress.languages[record.languageId] = languageProgress

    progress.totalXP += xpEarned
    if (rankedEligible) {
      progress.rankedSessions += 1
    }
    progress.rankedScore += rankedPoints

    persistedHistory.push({
      date: record.date,
      languageId: record.languageId,
      snippetId: record.snippetId,
      wpm: record.wpm,
      rawWpm: record.rawWpm,
      accuracy: record.accuracy,
      errors: record.errors,
      duration: record.duration,
      difficulty: record.difficulty,
      xpEarned,
      rankedEligible,
      rankedPoints,
    })
    activityTimestamps.push(buildImportedCreatedAt(record.date, persistedHistory.length - 1))
  }

  progress.history = persistedHistory.reverse()
  progress.streak = deriveStreakFromActivityTimestamps(activityTimestamps)
  progress.level = getLevel(progress.totalXP).level
  return progress
}

function buildProgressFromSessionRows(
  rows: TypingSessionRow[],
  completedTrackIds: string[]
): UserProgress {
  const progress = createDefaultProgress()
  progress.completedTrackIds = completedTrackIds
  progress.history = rows.map(mapSessionRow)
  progress.streak = deriveStreakFromActivityTimestamps(rows.map((row) => row.created_at))

  for (const row of rows) {
    progress.totalXP += row.xp_earned

    const current = progress.languages[row.language_id] ?? {
      completedSnippetIds: [],
      bestWPM: 0,
      bestAccuracy: 0,
      totalSessions: 0,
    }

    if (!isCustomSnippetId(row.snippet_id)) {
      if (!current.completedSnippetIds.includes(row.snippet_id)) {
        current.completedSnippetIds.push(row.snippet_id)
      }
      current.bestWPM = Math.max(current.bestWPM, row.wpm)
      current.bestAccuracy = Math.max(current.bestAccuracy, row.accuracy)
    }
    current.totalSessions += 1

    progress.languages[row.language_id] = current
  }

  const rankedAggregate = computeRankedAggregate(progress.history)
  progress.rankedScore = rankedAggregate.rankedScore
  progress.rankedSessions = rankedAggregate.rankedSessions
  progress.level = getLevel(progress.totalXP).level
  return progress
}

async function syncProgressAggregates(supabase: DBClient, userId: string, progress: UserProgress) {
  const aggregate = buildProgressAggregate(userId, progress)
  const languageRows = buildLanguageRows(userId, progress)

  const progressUpsert = await supabase.from('user_progress').upsert(aggregate, { onConflict: 'user_id' })
  if (progressUpsert.error) throw progressUpsert.error

  const deleteLanguages = await supabase.from('user_language_progress').delete().eq('user_id', userId)
  if (deleteLanguages.error) throw deleteLanguages.error

  if (languageRows.length > 0) {
    const languageInsert = await supabase.from('user_language_progress').insert(languageRows)
    if (languageInsert.error) throw languageInsert.error
  }
}

async function persistProgressAggregate(supabase: DBClient, userId: string, progress: UserProgress) {
  const aggregate = buildProgressAggregate(userId, progress)
  const progressUpsert = await supabase.from('user_progress').upsert(aggregate, { onConflict: 'user_id' })
  if (progressUpsert.error && !isMissingTable(progressUpsert.error)) throw progressUpsert.error
}

async function reconcileSnapshotStreak(
  supabase: DBClient,
  userId: string,
  progress: UserProgress
): Promise<{ progress: UserProgress; streakNotification: StreakNotification | null }> {
  const { streak, notification } = reconcileStreakOnLogin(progress.streak)

  if (
    streak.current === progress.streak.current &&
    streak.lastActivityAt === progress.streak.lastActivityAt &&
    streak.lastStreakAt === progress.streak.lastStreakAt &&
    streak.lastPracticeDate === progress.streak.lastPracticeDate
  ) {
    return { progress, streakNotification: notification }
  }

  const nextProgress: UserProgress = {
    ...progress,
    streak,
  }

  await persistProgressAggregate(supabase, userId, nextProgress)
  return { progress: nextProgress, streakNotification: notification }
}

async function markProfileSocialState(
  supabase: DBClient,
  userId: string,
  payload: Partial<Pick<ProfileRow, 'stats_reconciled_at' | 'social_seeded_at'>>
) {
  const update = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', userId)

  if (update.error) throw update.error
}

async function seedHistoricalFeedFromSessions(
  supabase: DBClient,
  userId: string,
  sessions: TypingSessionRow[],
  shouldSeed: boolean
) {
  if (!shouldSeed) {
    return
  }

  for (const session of sessions.slice(0, 12)) {
    await recordFeedEvent(
      supabase,
      userId,
      'session',
      {
        languageId: session.language_id,
        wpm: session.wpm,
        accuracy: session.accuracy,
        xpEarned: session.xp_earned,
      },
      { createdAt: session.created_at }
    )
  }
}

function isMissingTable(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null
  return candidate?.code === '42P01' || String(candidate?.message ?? '').includes('does not exist')
}

function isMissingColumn(error: unknown, columnName: string): boolean {
  const candidate = error as { code?: string; message?: string } | null
  return candidate?.code === 'PGRST204' && String(candidate?.message ?? '').includes(`'${columnName}'`)
}

async function insertTypingSessionCompat(
  supabase: DBClient,
  row: Database['public']['Tables']['typing_sessions']['Insert']
) {
  const attempt = await supabase.from('typing_sessions').insert(row)
  if (!attempt.error || !isMissingColumn(attempt.error, 'raw_wpm')) {
    return attempt
  }

  const legacyRow: Record<string, unknown> = { ...row }
  delete legacyRow.raw_wpm
  return supabase.from('typing_sessions').insert(legacyRow as Database['public']['Tables']['typing_sessions']['Insert'])
}

async function insertTypingSessionsCompat(
  supabase: DBClient,
  rows: Database['public']['Tables']['typing_sessions']['Insert'][]
) {
  const attempt = await supabase.from('typing_sessions').insert(rows)
  if (!attempt.error || !isMissingColumn(attempt.error, 'raw_wpm')) {
    return attempt
  }

  const legacyRows = rows.map((row) => {
    const legacyRow: Record<string, unknown> = { ...row }
    delete legacyRow.raw_wpm
    return legacyRow as Database['public']['Tables']['typing_sessions']['Insert']
  })
  return supabase.from('typing_sessions').insert(legacyRows)
}

export async function ensureUserSocialBackfill(supabase: DBClient, userId: string) {
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle()

  if (profileError) {
    if (isMissingTable(profileError)) return
    throw profileError
  }
  if (!profile) return

  const needsStats = !profile.stats_reconciled_at
  const needsSocial = !profile.social_seeded_at

  if (!needsStats && !needsSocial) return

  const [progressRowRes, sessionsRes] = await Promise.all([
    supabase.from('user_progress').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('typing_sessions').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
  ])

  if (progressRowRes.error) throw progressRowRes.error
  if (sessionsRes.error) throw sessionsRes.error

  const completedTrackIds = Array.isArray(progressRowRes.data?.completed_track_ids)
    ? progressRowRes.data.completed_track_ids
    : []
  const sessions = sessionsRes.data ?? []
  const progress = buildProgressFromSessionRows(sessions, completedTrackIds)
  const now = new Date().toISOString()
  const existingFeed = needsSocial
    ? await supabase.from('feed_events').select('id').eq('user_id', userId).limit(1)
    : null

  try {
    if (needsStats) {
      await syncProgressAggregates(supabase, userId, progress)
    }

    if (needsSocial) {
      const shouldSeedHistoricalSessions = !existingFeed?.error && (existingFeed?.data ?? []).length === 0
      await reconcileHistoricalUnlocks(supabase, userId, progress)
      await seedHistoricalFeedFromSessions(supabase, userId, sessions, shouldSeedHistoricalSessions)
    }

    await markProfileSocialState(supabase, userId, {
      stats_reconciled_at: needsStats ? now : profile.stats_reconciled_at,
      social_seeded_at: needsSocial ? now : profile.social_seeded_at,
    })
  } catch (err) {
    if (isMissingTable(err)) return
    throw err
  }
}

export async function getUserProgressSnapshot(
  supabase: DBClient,
  userId: string,
  options: { persistAggregates?: boolean } = {},
): Promise<UserProgress> {
  const progress = createDefaultProgress()

  const [progressResult, languagesResult, sessionsResult, freezeTimestamps] = await Promise.all([
    supabase.from('user_progress').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('user_language_progress').select('*').eq('user_id', userId),
    supabase.from('typing_sessions').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    listStreakFreezeTimestamps(supabase, userId),
  ])

  if (progressResult.error && !isMissingTable(progressResult.error)) throw progressResult.error
  if (languagesResult.error && !isMissingTable(languagesResult.error)) throw languagesResult.error
  if (sessionsResult.error && !isMissingTable(sessionsResult.error)) throw sessionsResult.error

  if (progressResult.data) {
    progress.totalXP = progressResult.data.total_xp
    progress.streak = {
      current: progressResult.data.current_streak,
      lastPracticeDate: progressResult.data.last_practice_date ?? '',
      lastActivityAt: progressResult.data.last_activity_at ?? '',
      lastStreakAt: progressResult.data.last_streak_at ?? '',
    }
    progress.rankedScore = progressResult.data.ranked_score ?? 0
    progress.rankedSessions = progressResult.data.ranked_sessions ?? 0
    progress.completedTrackIds = Array.isArray(progressResult.data.completed_track_ids)
      ? progressResult.data.completed_track_ids
      : []
  }

  for (const row of languagesResult.data ?? []) {
    progress.languages[row.language_id] = {
      completedSnippetIds: Array.isArray(row.completed_snippet_ids)
        ? row.completed_snippet_ids.filter((value: unknown): value is string => typeof value === 'string')
        : [],
      bestWPM: row.best_wpm,
      bestAccuracy: row.best_accuracy,
      totalSessions: row.total_sessions,
    }
  }

  const sessionRows = sessionsResult.data ?? []
  progress.history = sessionRows.map(mapSessionRow)
  if (sessionRows.length > 0 || !progressResult.data) {
    progress.totalXP = progress.history.reduce((sum, session) => sum + session.xpEarned, 0)
    const rankedAggregate = computeRankedAggregate(progress.history)
    progress.rankedScore = rankedAggregate.rankedScore
    progress.rankedSessions = rankedAggregate.rankedSessions
  }

  const derivedStreak = sessionRows.length > 0
    ? deriveStreakWithFreezes(sessionRows.map((row) => row.created_at), freezeTimestamps)
    : progress.streak

  if (sessionRows.length > 0) {
    progress.streak = derivedStreak
  } else if (!progressResult.data || !progress.streak.lastActivityAt) {
    progress.streak = deriveStreakWithFreezes(sessionRows.map((row) => row.created_at), freezeTimestamps)
  }

  progress.streak = reconcileStreakOnLogin(progress.streak).streak

  progress.level = getLevel(progress.totalXP).level

  if (
    options.persistAggregates !== false &&
    progressResult.data &&
    (
      progressResult.data.total_xp !== progress.totalXP ||
      (progressResult.data.ranked_score ?? 0) !== progress.rankedScore ||
      (progressResult.data.ranked_sessions ?? 0) !== progress.rankedSessions ||
      !streakStatesEqual(
        {
          current: progressResult.data.current_streak,
          lastPracticeDate: progressResult.data.last_practice_date ?? '',
          lastActivityAt: progressResult.data.last_activity_at ?? '',
          lastStreakAt: progressResult.data.last_streak_at ?? '',
        },
        progress.streak
      )
    )
  ) {
    await persistProgressAggregate(supabase, userId, progress)
  }

  return progress
}

export async function getProfileAndProgress(supabase: DBClient, user: { id: string }): Promise<ProfileProgressPayload> {
  await ensureUserSocialBackfill(supabase, user.id)
  const profile = await getOwnProfile(supabase, user.id)
  if (!profile) {
    throw new Error('Profile not found for authenticated user.')
  }

  await applyStreakFreezesIfEligible(supabase, user.id)
  const snapshot = await getUserProgressSnapshot(supabase, user.id)
  await reconcileHistoricalUnlocks(supabase, user.id, snapshot)
  const { progress, streakNotification } = await reconcileSnapshotStreak(supabase, user.id, snapshot)
  return { profile, progress, streakNotification }
}

export async function bootstrapProfileAndProgress(
  supabase: DBClient,
  user: Parameters<typeof ensureProfileForUser>[1]
): Promise<ProfileProgressPayload> {
  const profile = await ensureProfileForUser(supabase, user)
  ensureUserSocialBackfill(supabase, user.id).catch((error) => {
    logStructuredError('progress.social_backfill_failed', getSafeErrorDetails(error))
  })
  await applyStreakFreezesIfEligible(supabase, user.id)
  const snapshot = await getUserProgressSnapshot(supabase, user.id)
  reconcileHistoricalUnlocks(supabase, user.id, snapshot).catch((error) => {
    logStructuredError('progress.historical_achievements_failed', getSafeErrorDetails(error))
  })
  const { progress, streakNotification } = await reconcileSnapshotStreak(supabase, user.id, snapshot)
  return { profile, progress, streakNotification }
}

export async function importLocalProgress(
  supabase: DBClient,
  user: Parameters<typeof ensureProfileForUser>[1],
  importedSnapshot: ImportedProgressSnapshot
) {
  const profile = await ensureProfileForUser(supabase, user)
  if (profile.localImportedAt) {
    const snapshot = await getUserProgressSnapshot(supabase, user.id)
    await reconcileHistoricalUnlocks(supabase, user.id, snapshot)
    const { progress: reconciledProgress, streakNotification } = await reconcileSnapshotStreak(supabase, user.id, snapshot)
    return {
      profile,
      progress: reconciledProgress,
      streakNotification,
    }
  }

  await replaceRemoteProgress(supabase, user.id, importedSnapshot)
  await markProfileSocialState(supabase, user.id, {
    stats_reconciled_at: null,
    social_seeded_at: null,
  })

  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('profiles')
    .update({ local_imported_at: now, email_verified: Boolean(user.email_confirmed_at) })
    .eq('id', user.id)
    .select('*')
    .single()

  if (error) throw error

  ensureUserSocialBackfill(supabase, user.id).catch((err) => {
    console.error('[importLocalProgress] social backfill failed (non-fatal):', err)
  })

  const snapshot = await getUserProgressSnapshot(supabase, user.id)
  await reconcileHistoricalUnlocks(supabase, user.id, snapshot)
  const { progress: reconciledProgress, streakNotification } = await reconcileSnapshotStreak(supabase, user.id, snapshot)

  return {
    profile: mapProfileRow(data),
    progress: reconciledProgress,
    streakNotification,
  }
}

export async function replaceRemoteProgress(
  supabase: DBClient,
  userId: string,
  snapshot: ImportedProgressSnapshot
) {
  const progress = buildProgressFromImportedSnapshot(snapshot)
  const aggregate = buildProgressAggregate(userId, progress)
  const languageRows = buildLanguageRows(userId, progress)
  const sessionRows = buildImportedSessionRows(userId, progress.history)

  try {
    const deleteLanguages = await supabase.from('user_language_progress').delete().eq('user_id', userId)
    if (deleteLanguages.error && !isMissingTable(deleteLanguages.error)) throw deleteLanguages.error

    const deleteSessions = await supabase.from('typing_sessions').delete().eq('user_id', userId)
    if (deleteSessions.error && !isMissingTable(deleteSessions.error)) throw deleteSessions.error

    const progressUpsert = await supabase.from('user_progress').upsert(aggregate, { onConflict: 'user_id' })
    if (progressUpsert.error && !isMissingTable(progressUpsert.error)) throw progressUpsert.error

    if (languageRows.length > 0) {
      const languageInsert = await supabase.from('user_language_progress').insert(languageRows)
      if (languageInsert.error && !isMissingTable(languageInsert.error)) throw languageInsert.error
    }

    if (sessionRows.length > 0) {
      const sessionInsert = await insertTypingSessionsCompat(supabase, sessionRows)
      if (sessionInsert.error && !isMissingTable(sessionInsert.error)) throw sessionInsert.error
    }
  } catch (err) {
    if (isMissingTable(err)) return
    throw err
  }
}

export async function saveRemoteSession(
  supabase: DBClient,
  userId: string,
  input: SessionInput
): Promise<{ progress: UserProgress; output: SessionOutput }> {
  ensureUserSocialBackfill(supabase, userId).catch((err) => {
    console.error('[saveRemoteSession] social backfill failed (non-fatal):', err)
  })
  await applyStreakFreezesIfEligible(supabase, userId)
  const current = await getUserProgressSnapshot(supabase, userId)
  const { progress, output } = applySessionToProgress(current, input)

  const currentLanguage = progress.languages[input.languageId]
  const aggregate = buildProgressAggregate(userId, progress)
  const now = new Date().toISOString()

  const [progressUpsert, languageUpsert, sessionInsert] = await Promise.all([
    supabase.from('user_progress').upsert(aggregate, { onConflict: 'user_id' }),
    supabase.from('user_language_progress').upsert(
      {
        user_id: userId,
        language_id: input.languageId,
        completed_snippet_ids: currentLanguage.completedSnippetIds,
        best_wpm: currentLanguage.bestWPM,
        best_accuracy: currentLanguage.bestAccuracy,
        total_sessions: currentLanguage.totalSessions,
      },
      { onConflict: 'user_id,language_id' }
    ),
    insertTypingSessionCompat(supabase, {
      user_id: userId,
      ...buildInsertedSession(input, output, now),
    }),
  ])

  if (progressUpsert.error && !isMissingTable(progressUpsert.error)) throw progressUpsert.error
  if (languageUpsert.error && !isMissingTable(languageUpsert.error)) throw languageUpsert.error
  if (sessionInsert.error && !isMissingTable(sessionInsert.error)) throw sessionInsert.error

  // Hooks: achievements + feed events. Falhas aqui nao quebram a sessao.
  try {
    const newlyUnlocked = await collectProgressUnlocks(supabase, userId, current, progress)
    output.newlyUnlocked = newlyUnlocked

    // Registra eventos no feed (best-effort). Sessoes com codigo proprio nao
    // vao para o feed: o texto e privado e o WPM nao e comparavel.
    if (!isCustomSnippetId(input.snippetId)) {
      await recordFeedEvent(supabase, userId, 'session', {
        languageId: input.languageId,
        wpm: input.wpm,
        accuracy: input.accuracy,
        xpEarned: output.xpEarned,
      })
    }
    if (output.leveledUp) {
      await recordFeedEvent(supabase, userId, 'level_up', { level: output.newLevel })
    }
  } catch {
    // Achievements/feed sao secundarios — ignora falha silenciosamente
  }

  return { progress, output }
}

export async function resetRemoteProgress(supabase: DBClient, userId: string) {
  try {
    const deleteLanguages = await supabase.from('user_language_progress').delete().eq('user_id', userId)
    if (deleteLanguages.error && !isMissingTable(deleteLanguages.error)) throw deleteLanguages.error

    const deleteSessions = await supabase.from('typing_sessions').delete().eq('user_id', userId)
    if (deleteSessions.error && !isMissingTable(deleteSessions.error)) throw deleteSessions.error

    const deleteProgress = await supabase.from('user_progress').delete().eq('user_id', userId)
    if (deleteProgress.error && !isMissingTable(deleteProgress.error)) throw deleteProgress.error

    await deleteStreakFreezes(supabase, userId)
  } catch (err) {
    if (isMissingTable(err)) return
    throw err
  }
}

type LeaderboardWithScoreRow = Database['public']['Views']['leaderboard_with_score']['Row']
type GlobalLeaderboardRow = Database['public']['Views']['global_leaderboard']['Row']

function sortAndRankLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return entries
    .sort((a, b) =>
      b.score - a.score ||
      b.bestWPM - a.bestWPM ||
      // A sequencia nao desempata: o Plus pode protege-la com congelamentos,
      // e o ranking precisa ser igual para todos.
      b.totalSessions - a.totalSessions
    )
    .slice(0, 1000)
    .map((entry, index) => ({
      ...entry,
      rank: index + 1,
    }))
}

function mapLeaderboardWithScoreRow(row: LeaderboardWithScoreRow): LeaderboardEntry {
  return {
    rank: 0,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    totalXP: row.total_xp,
    bestWPM: row.best_wpm,
    avgWPM: row.avg_wpm,
    currentStreak: row.current_streak,
    totalSessions: row.total_sessions,
    rankedSessions: row.ranked_sessions,
    level: row.level,
    score: row.score,
  }
}

function mapGlobalLeaderboardRow(row: GlobalLeaderboardRow): LeaderboardEntry {
  return {
    rank: 0,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    totalXP: row.total_xp,
    bestWPM: row.best_wpm,
    avgWPM: 0,
    currentStreak: row.current_streak,
    totalSessions: row.total_sessions,
    rankedSessions: row.ranked_sessions,
    level: getLevel(row.total_xp).level,
    score: row.ranked_score,
  }
}

export async function listLeaderboard(supabase: DBClient): Promise<LeaderboardEntry[]> {
  const leaderboardViewRes = await supabase
    .from('leaderboard_with_score')
    .select('user_id, username, display_name, avatar_url, total_xp, best_wpm, avg_wpm, current_streak, total_sessions, level, score, ranked_sessions')
    .order('score', { ascending: false })
    .order('best_wpm', { ascending: false })
    .order('total_sessions', { ascending: false })
    .limit(1000)

  if (!leaderboardViewRes.error && leaderboardViewRes.data) {
    return sortAndRankLeaderboard(leaderboardViewRes.data.map(mapLeaderboardWithScoreRow))
  }

  if (leaderboardViewRes.error && !isMissingTable(leaderboardViewRes.error)) {
    const globalLeaderboardRes = await supabase
      .from('global_leaderboard')
      .select('user_id, username, display_name, avatar_url, total_xp, best_wpm, current_streak, total_sessions, ranked_score, ranked_sessions')
      .order('ranked_score', { ascending: false })
      .order('best_wpm', { ascending: false })
        .order('total_sessions', { ascending: false })
      .limit(1000)

    if (!globalLeaderboardRes.error && globalLeaderboardRes.data) {
      return sortAndRankLeaderboard(globalLeaderboardRes.data.map(mapGlobalLeaderboardRow))
    }

    if (globalLeaderboardRes.error && !isMissingTable(globalLeaderboardRes.error)) {
      throw globalLeaderboardRes.error
    }
  }

  const [profilesRes, progressRes, sessionsRes] = await Promise.all([
    supabase.from('profiles').select('id, username, display_name, avatar_url'),
    supabase.from('user_progress').select('user_id, total_xp, total_sessions, current_streak, last_practice_date, last_activity_at, last_streak_at'),
    supabase.from('typing_sessions').select('*').order('created_at', { ascending: false }),
  ])

  if (profilesRes.error) throw profilesRes.error
  if (progressRes.error && !isMissingTable(progressRes.error)) throw progressRes.error
  if (sessionsRes.error && !isMissingTable(sessionsRes.error)) throw sessionsRes.error

  const profiles = profilesRes.data ?? []
  const progressRows = progressRes.data ?? []
  const sessions = sessionsRes.data ?? []
  const progressMap = new Map(progressRows.map((row) => [row.user_id, row]))
  const groupedSessions = new Map<string, TypingSessionRow[]>()

  for (const session of sessions) {
    const userSessions = groupedSessions.get(session.user_id)
    if (userSessions) {
      userSessions.push(session)
    } else {
      groupedSessions.set(session.user_id, [session])
    }
  }

  const entries: LeaderboardEntry[] = []

  for (const profile of profiles) {
    const userId = profile.id
    const userSessions = groupedSessions.get(userId) ?? []
    const rankedAggregate = computeRankedAggregate(userSessions.map(mapSessionRow))
    const progressRow = progressMap.get(userId)
    const totalXP = userSessions.length > 0
      ? userSessions.reduce((sum, session) => sum + session.xp_earned, 0)
      : progressRow?.total_xp ?? 0
    const bestWPM = userSessions.reduce((best, session) => Math.max(best, session.wpm), 0)
    const avgWPM = computeAverageWPM(userSessions.map((session) => session.wpm))
    const derivedStreak = userSessions.length > 0
      ? deriveStreakFromActivityTimestamps(userSessions.map((session) => session.created_at))
      : reconcileStreakOnLogin({
          current: progressRow?.current_streak ?? 0,
          lastPracticeDate: progressRow?.last_practice_date ?? '',
          lastActivityAt: progressRow?.last_activity_at ?? '',
          lastStreakAt: progressRow?.last_streak_at ?? '',
        }).streak

    entries.push({
      rank: 0,
      userId,
      username: profile.username,
      displayName: profile.display_name,
      avatarUrl: profile.avatar_url,
      totalXP,
      bestWPM,
      avgWPM,
      currentStreak: reconcileStreakOnLogin(derivedStreak).streak.current,
      totalSessions: userSessions.length > 0 ? userSessions.length : progressRow?.total_sessions ?? 0,
      rankedSessions: rankedAggregate.rankedSessions,
      level: getLevel(totalXP).level,
      score: rankedAggregate.rankedScore,
    })
  }

  return sortAndRankLeaderboard(entries)
}
