import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSupabaseEnv, getSupabaseEnvErrorPayload } from '@/lib/supabase/env'
import { deleteUserSnippet } from '@/lib/server/user-snippets-store'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Apagar o proprio trecho continua permitido sem Plus: o dado e do usuario.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const env = getSupabaseEnv()
  if (!env.configured) {
    return NextResponse.json(getSupabaseEnvErrorPayload(env), { status: 503 })
  }

  const { id } = await params
  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: 'Snippet not found.' }, { status: 404 })
  }

  const supabase = await createClient()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  try {
    const deleted = await deleteUserSnippet(createAdminClient(), user.id, id)
    if (!deleted) return NextResponse.json({ error: 'Snippet not found.' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (deleteError) {
    console.error('[snippets] delete failed:', deleteError instanceof Error ? deleteError.message : deleteError)
    return NextResponse.json({ error: 'Could not delete snippet.' }, { status: 500 })
  }
}
