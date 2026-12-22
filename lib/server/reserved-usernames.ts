import 'server-only'

import { createAdminClient } from '@/lib/supabase/admin'
import { isReservedUsername, sanitizeUsername } from '@/lib/usernames'

/**
 * A username is reserved when it is one of the generic names in lib/usernames.ts, or when
 * it is listed in the reserved_usernames table. That table holds handles of real accounts
 * (such as the admin's), so the code base never names them. Browsers cannot read it.
 */
export async function isUsernameReserved(input: string): Promise<boolean> {
  if (isReservedUsername(input)) return true

  const username = sanitizeUsername(input)
  const { data, error } = await createAdminClient()
    .from('reserved_usernames')
    .select('username')
    .eq('username', username)
    .maybeSingle()

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      console.warn('[reserved-usernames] table unavailable; only generic names are reserved.')
      return false
    }
    throw error
  }

  return Boolean(data)
}
