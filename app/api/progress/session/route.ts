import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSupabaseEnv, getSupabaseEnvErrorPayload } from '@/lib/supabase/env'
import { saveRemoteSession } from '@/lib/server/progress-store'
import { sharedRateLimit } from '@/lib/server/rate-limit'
import { isSessionInput, isValidCustomSessionInput, isValidLiveSessionInput } from '@/lib/server/session-validation'
import { isCustomSnippetId } from '@/lib/custom-snippets'

export async function POST(request: Request) {
  const env = getSupabaseEnv()
  if (!env.configured) {
    return NextResponse.json(getSupabaseEnvErrorPayload(env), { status: 503 })
  }

  const payload = (await request.json()) as unknown
  if (!isSessionInput(payload)) {
    return NextResponse.json({ error: 'Invalid session payload.' }, { status: 400 })
  }

  if (payload.lenient) {
    return NextResponse.json({ error: 'Lenient sessions are not saved.' }, { status: 400 })
  }

  const isCustom = isCustomSnippetId(payload.snippetId)
  if (isCustom ? !isValidCustomSessionInput(payload) : !isValidLiveSessionInput(payload)) {
    return NextResponse.json({ error: 'Invalid session payload.' }, { status: 400 })
  }
  // Codigo proprio nunca conta para o ranking, mesmo que o cliente peca.
  const sessionInput = isCustom ? { ...payload, rankedMode: false } : payload

  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  const { success } = await sharedRateLimit(`session:${user.id}`, 20, 60_000)
  if (!success) {
    return NextResponse.json({ error: 'Rate limited.' }, { status: 429 })
  }

  try {
    const admin = createAdminClient()
    const result = await saveRemoteSession(admin, user.id, sessionInput)
    return NextResponse.json(result)
  } catch (sessionError) {
    console.error('[session] error:', sessionError instanceof Error ? sessionError.message : sessionError)
    return NextResponse.json(
      { error: 'Could not save session.' },
      { status: 500 }
    )
  }
}
