import 'server-only'

import type { SupabaseClient, User } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/database'
import { createAdminClient } from '@/lib/supabase/admin'

export type PlanId = 'free' | 'plus'
export type AccessRole = 'user' | 'super_admin'
export type AccessSource = 'anonymous' | 'profile' | 'subscription' | 'manual_grant' | 'super_admin'

export interface UserAccess {
  plan: PlanId
  role: AccessRole
  sources: AccessSource[]
  isAuthenticated: boolean
  isPlus: boolean
  isSuperAdmin: boolean
}

type DBClient = SupabaseClient<Database>

export const anonymousAccess: UserAccess = {
  plan: 'free',
  role: 'user',
  sources: ['anonymous'],
  isAuthenticated: false,
  isPlus: false,
  isSuperAdmin: false,
}

// `active` and `manual_grant` count while not expired (no end date means open-ended, as
// for manual grants). `past_due` (charge being retried) and `cancelled` (stopped renewing)
// keep only the period already paid, so they always need a future end date.
const PLUS_GRANTING_STATUSES = ['active', 'manual_grant', 'past_due', 'cancelled'] as const

function entitlementGrantsPlus(
  row: { status: string; expires_at: string | null },
  nowMs: number,
): boolean {
  const expiresMs = row.expires_at ? new Date(row.expires_at).getTime() : null
  if (row.status === 'active' || row.status === 'manual_grant') {
    return expiresMs === null || expiresMs > nowMs
  }
  if (row.status === 'past_due' || row.status === 'cancelled') {
    return expiresMs !== null && expiresMs > nowMs
  }
  return false
}

export async function getUserAccess(_supabase: DBClient, user: Pick<User, 'id'> | null): Promise<UserAccess> {
  if (!user) return anonymousAccess

  const db = createAdminClient()
  const sources: AccessSource[] = []
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('id, username, is_super_user')
    .eq('id', user.id)
    .maybeSingle()

  if (profileError) throw profileError

  const isSuperAdmin = Boolean(profile?.is_super_user)
  if (isSuperAdmin) {
    return {
      plan: 'plus',
      role: 'super_admin',
      sources: ['profile', 'super_admin'],
      isAuthenticated: true,
      isPlus: true,
      isSuperAdmin: true,
    }
  }

  if (profile) sources.push('profile')

  const { data: entitlements, error: entitlementError } = await db
    .from('user_entitlements')
    .select('status, source, expires_at')
    .eq('user_id', user.id)
    .eq('plan_id', 'plus')
    .in('status', [...PLUS_GRANTING_STATUSES])

  if (entitlementError) {
    if (entitlementError.code === '42P01' || entitlementError.code === 'PGRST205') {
      console.warn('[access-control] entitlement schema unavailable; defaulting to free access.')
    } else {
      throw entitlementError
    }
  }

  const entitlement = (entitlements ?? []).find((row) => entitlementGrantsPlus(row, Date.now()))

  if (entitlement) {
    const source: AccessSource = entitlement.source === 'manual_grant' ? 'manual_grant' : 'subscription'
    return {
      plan: 'plus',
      role: 'user',
      sources: [...sources, source],
      isAuthenticated: true,
      isPlus: true,
      isSuperAdmin: false,
    }
  }

  return {
    plan: 'free',
    role: 'user',
    sources: sources.length > 0 ? sources : ['profile'],
    isAuthenticated: true,
    isPlus: false,
    isSuperAdmin: false,
  }
}

export async function requireSuperAdmin(supabase: DBClient, user: User | null): Promise<UserAccess> {
  const access = await getUserAccess(supabase, user)
  if (!access.isSuperAdmin) {
    throw new Error('Forbidden.')
  }
  return access
}
