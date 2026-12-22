import { notFound, unstable_rethrow } from 'next/navigation'
import SceneWrapper from '@/components/three/SceneWrapper'
import { getUserAccess } from '@/lib/server/access-control'
import { createClient } from '@/lib/supabase/server'

// Decided on the server: anyone who is not a super admin gets a 404 and never receives
// the admin pages' code. The admin APIs check again on every request.
async function requireSuperAdminPage() {
  let isSuperAdmin = false
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    isSuperAdmin = user ? (await getUserAccess(supabase, user)).isSuperAdmin : false
  } catch (error) {
    unstable_rethrow(error)
    console.error('[admin] access check failed:', error instanceof Error ? error.message : error)
  }
  if (!isSuperAdmin) notFound()
}

export default async function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireSuperAdminPage()

  return (
    <div
      data-admin-shell
      className="relative min-h-screen overflow-x-hidden"
      style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}
    >
      <SceneWrapper />
      <div className="relative z-10 min-h-screen">{children}</div>
      <style>{`
        [data-admin-shell] main {
          background-color: transparent !important;
        }
        [data-admin-shell] section {
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
        }
      `}</style>
    </div>
  )
}
