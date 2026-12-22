import 'server-only'

import type { SupabaseClient, User } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/database'
import { createAdminClient } from '@/lib/supabase/admin'
import { entitlementGrantsPlus, PLUS_GRANTING_STATUSES } from './plus-rules'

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

export type AccountGrant = Database['public']['Tables']['account_access_grants']['Row']['access']

function isMissingRelation(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

/**
 * Special access (super admin, Plus test plan) is stored only in account_access_grants,
 * which browsers cannot read or write. Nothing in the code base names who has it.
 */
export async function hasAccountGrant(userId: string | null | undefined, grant: AccountGrant): Promise<boolean> {
  if (!userId) return false

  const { data, error } = await createAdminClient()
    .from('account_access_grants')
    .select('access')
    .eq('user_id', userId)
    .eq('access', grant)
    .maybeSingle()

  if (error) {
    if (isMissingRelation(error)) {
      console.warn('[access-control] account_access_grants unavailable; denying special access.')
      return false
    }
    throw error
  }

  return Boolean(data)
}

export async function getUserAccess(_supabase: DBClient, user: Pick<User, 'id'> | null): Promise<UserAccess> {
  if (!user) return anonymousAccess

  const db = createAdminClient()
  const sources: AccessSource[] = []
  const [{ data: profile, error: profileError }, isSuperAdmin] = await Promise.all([
    db.from('profiles').select('id').eq('id', user.id).maybeSingle(),
    hasAccountGrant(user.id, 'super_admin'),
  ])

  if (profileError) throw profileError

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
    if (isMissingRelation(entitlementError)) {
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
