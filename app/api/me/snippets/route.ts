import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSupabaseEnv, getSupabaseEnvErrorPayload } from '@/lib/supabase/env'
import { getUserAccess } from '@/lib/server/access-control'
import { sharedRateLimit } from '@/lib/server/rate-limit'
import { countUserSnippets, createUserSnippet, listUserSnippets } from '@/lib/server/user-snippets-store'
import { getSnippetLibraryPolicy } from '@/lib/server/plus-rules'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

async function getAuthedUser() {
  const env = getSupabaseEnv()
  if (!env.configured) {
    return { error: NextResponse.json(getSupabaseEnvErrorPayload(env), { status: 503 }) }
  }

  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) {
    return { error: NextResponse.json({ error: 'Unauthorized.' }, { status: 401 }) }
  }

  return { supabase, user }
}

export async function GET() {
  const auth = await getAuthedUser()
  if ('error' in auth) return auth.error

  try {
    const access = await getUserAccess(auth.supabase, auth.user)
    const admin = createAdminClient()

    // Sem Plus a biblioteca fica trancada: o servidor informa so quantos
    // trechos existem, nunca o conteudo.
    const policy = getSnippetLibraryPolicy(access.isPlus)
    if (!policy.canSave) {
      const count = await countUserSnippets(admin, auth.user.id)
      return NextResponse.json(
        { locked: true, count, limit: policy.limit, snippets: [] },
        { headers: NO_STORE }
      )
    }

    const snippets = await listUserSnippets(admin, auth.user.id)
    return NextResponse.json(
      { locked: false, count: snippets.length, limit: policy.limit, snippets },
      { headers: NO_STORE }
    )
  } catch (listError) {
    console.error('[snippets] list failed:', listError instanceof Error ? listError.message : listError)
    return NextResponse.json({ error: 'Could not load snippets.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await getAuthedUser()
  if ('error' in auth) return auth.error

  const { success } = await sharedRateLimit(`snippets:${auth.user.id}`, 20, 60_000)
  if (!success) {
    return NextResponse.json({ error: 'Rate limited.' }, { status: 429 })
  }

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid snippet payload.' }, { status: 400 })
  }

  const body = payload as { name?: unknown; languageId?: unknown; code?: unknown } | null
  if (
    !body ||
    typeof body.name !== 'string' ||
    typeof body.languageId !== 'string' ||
    typeof body.code !== 'string' ||
    body.code.length > 20_000
  ) {
    return NextResponse.json({ error: 'Invalid snippet payload.' }, { status: 400 })
  }

  try {
    const access = await getUserAccess(auth.supabase, auth.user)
    if (!getSnippetLibraryPolicy(access.isPlus).canSave) {
      return NextResponse.json({ error: 'Plus required.', code: 'plusRequired' }, { status: 403 })
    }

    const result = await createUserSnippet(createAdminClient(), auth.user.id, {
      name: body.name,
      languageId: body.languageId,
      code: body.code,
    })

    if ('error' in result) {
      const status = result.error === 'limitReached' ? 409 : 400
      return NextResponse.json({ error: 'Could not save snippet.', code: result.error }, { status })
    }

    return NextResponse.json({ snippet: result.snippet }, { status: 201, headers: NO_STORE })
  } catch (saveError) {
    console.error('[snippets] save failed:', saveError instanceof Error ? saveError.message : saveError)
    return NextResponse.json({ error: 'Could not save snippet.' }, { status: 500 })
  }
}
