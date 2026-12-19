import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUserAccess } from '@/lib/server/access-control'
import { getStreakFreezeStatus } from '@/lib/server/streak-freeze-store'

export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()

  if (error || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  try {
    const access = await getUserAccess(supabase, user)
    const status = await getStreakFreezeStatus(createAdminClient(), user.id, access.isPlus)
    return NextResponse.json({ status }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (statusError) {
    console.error('[streak-freezes] load failed:', statusError instanceof Error ? statusError.message : statusError)
    return NextResponse.json({ error: 'Could not load streak protection.' }, { status: 500 })
  }
}
