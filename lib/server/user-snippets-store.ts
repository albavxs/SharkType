import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { getAllLanguageMetas } from '@/data/metadata'
import type { Database } from '@/lib/supabase/database'
import {
  normalizeCustomCode,
  validateCustomCode,
  validateCustomSnippetName,
  type CustomSnippet,
  type CustomSnippetError,
} from '@/lib/custom-snippets'
import { getSnippetLibraryPolicy } from './plus-rules'

type DBClient = SupabaseClient<Database>
type UserSnippetRow = Database['public']['Tables']['user_snippets']['Row']

const VALID_LANGUAGE_IDS = new Set(getAllLanguageMetas().map((language) => language.id))

export type SaveSnippetError = CustomSnippetError | 'invalidLanguage' | 'limitReached'

function mapRow(row: UserSnippetRow): CustomSnippet {
  return {
    id: row.id,
    name: row.name,
    languageId: row.language_id,
    code: row.code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function countUserSnippets(supabase: DBClient, userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('user_snippets')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
  if (error) throw error
  return count ?? 0
}

export async function listUserSnippets(supabase: DBClient, userId: string): Promise<CustomSnippet[]> {
  const { data, error } = await supabase
    .from('user_snippets')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(Math.max(1, getSnippetLibraryPolicy(true).limit))
  if (error) throw error
  return (data ?? []).map(mapRow)
}

export async function createUserSnippet(
  supabase: DBClient,
  userId: string,
  input: { name: string; languageId: string; code: string }
): Promise<{ snippet: CustomSnippet } | { error: SaveSnippetError }> {
  const nameError = validateCustomSnippetName(input.name)
  if (nameError) return { error: nameError }
  if (!VALID_LANGUAGE_IDS.has(input.languageId)) return { error: 'invalidLanguage' }
  const codeError = validateCustomCode(input.code)
  if (codeError) return { error: codeError }

  if ((await countUserSnippets(supabase, userId)) >= getSnippetLibraryPolicy(true).limit) {
    return { error: 'limitReached' }
  }

  const { data, error } = await supabase
    .from('user_snippets')
    .insert({
      user_id: userId,
      name: input.name.trim(),
      language_id: input.languageId,
      code: normalizeCustomCode(input.code),
    })
    .select('*')
    .single()

  if (error) {
    if (error.code === 'P0001') return { error: 'limitReached' }
    throw error
  }

  return { snippet: mapRow(data) }
}

export async function deleteUserSnippet(supabase: DBClient, userId: string, snippetId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('user_snippets')
    .delete()
    .eq('user_id', userId)
    .eq('id', snippetId)
    .select('id')
  if (error) throw error
  return (data ?? []).length > 0
}
