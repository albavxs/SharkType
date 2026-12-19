import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/database'
import { getUserAccess } from '@/lib/server/access-control'
import {
  STREAK_FREEZES_PER_MONTH,
  countFreezesInMonth,
  getFreezeMonth,
  planStreakFreezes,
} from '@/lib/streak-freeze'
import { getSafeErrorDetails, logStructuredError } from './safe-logging'

type DBClient = SupabaseClient<Database>

export interface StreakFreezeStatus {
  isPlus: boolean
  monthlyLimit: number
  usedThisMonth: number
  remaining: number
  coveredDates: string[]
}

function isMissingTable(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null
  return (
    candidate?.code === '42P01' ||
    candidate?.code === 'PGRST205' ||
    String(candidate?.message ?? '').includes('does not exist')
  )
}

export async function listStreakFreezeTimestamps(supabase: DBClient, userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('streak_freezes')
    .select('covered_at')
    .eq('user_id', userId)
    .order('covered_at', { ascending: true })

  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }

  return (data ?? []).map((row) => row.covered_at)
}

/**
 * Aplica congelamentos de sequencia para assinantes Plus. Roda so no servidor,
 * no login e antes de salvar uma sessao; o navegador nunca pede um
 * congelamento. Falhas aqui nao derrubam o carregamento do progresso.
 */
export async function applyStreakFreezesIfEligible(
  supabase: DBClient,
  userId: string,
  nowIso: string = new Date().toISOString()
): Promise<void> {
  try {
    const access = await getUserAccess(supabase, { id: userId })
    if (!access.isPlus) return

    const [freezeTimestamps, sessionsResult] = await Promise.all([
      listStreakFreezeTimestamps(supabase, userId),
      supabase.from('typing_sessions').select('created_at').eq('user_id', userId),
    ])

    if (sessionsResult.error) {
      if (isMissingTable(sessionsResult.error)) return
      throw sessionsResult.error
    }

    const planned = planStreakFreezes({
      activityTimestamps: (sessionsResult.data ?? []).map((row) => row.created_at),
      freezeTimestamps,
      nowIso,
      monthlyLimit: STREAK_FREEZES_PER_MONTH,
    })

    if (planned.length === 0) return

    const { error } = await supabase.from('streak_freezes').upsert(
      planned.map((coveredAt) => ({
        user_id: userId,
        covered_at: coveredAt,
        month: getFreezeMonth(coveredAt),
      })),
      { onConflict: 'user_id,covered_at', ignoreDuplicates: true }
    )

    if (error && !isMissingTable(error)) throw error
  } catch (error) {
    logStructuredError('progress.streak_freeze_failed', getSafeErrorDetails(error))
  }
}

export async function getStreakFreezeStatus(
  supabase: DBClient,
  userId: string,
  isPlus: boolean,
  nowIso: string = new Date().toISOString()
): Promise<StreakFreezeStatus> {
  const timestamps = await listStreakFreezeTimestamps(supabase, userId)
  const usedThisMonth = countFreezesInMonth(timestamps, nowIso)

  return {
    isPlus,
    monthlyLimit: STREAK_FREEZES_PER_MONTH,
    usedThisMonth,
    remaining: isPlus ? Math.max(0, STREAK_FREEZES_PER_MONTH - usedThisMonth) : 0,
    coveredDates: timestamps.slice(-10).map((timestamp) => timestamp.slice(0, 10)),
  }
}

export async function deleteStreakFreezes(supabase: DBClient, userId: string): Promise<void> {
  const { error } = await supabase.from('streak_freezes').delete().eq('user_id', userId)
  if (error && !isMissingTable(error)) throw error
}
