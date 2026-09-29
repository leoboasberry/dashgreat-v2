import { hashPassword } from '../utils/hash'

export interface DashboardUser {
  id: string
  username: string
  email: string | null
  display_name: string | null
  role: 'admin' | 'viewer'
  is_active: boolean
  created_at: string
}

function getSupabase() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!url || !key) throw new Error('Supabase não configurado')
  return { url, key }
}

function headers(key: string, extra?: Record<string, string>) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra }
}

async function postgrest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { url, key } = getSupabase()
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: { ...headers(key), ...(options.headers as Record<string, string> ?? {}) },
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`DB ${res.status}: ${text.slice(0, 200)}`)
  }
  const ct = res.headers.get('content-type') ?? ''
  if (ct.includes('application/json')) return res.json() as Promise<T>
  return null as unknown as T
}

export async function hasAnyUser(): Promise<boolean> {
  const rows = await postgrest<{ id: string }[]>(
    'dashboard_users?select=id&limit=1',
  )
  return rows.length > 0
}

export async function loginUser(username: string, password: string): Promise<DashboardUser> {
  const rows = await postgrest<Array<DashboardUser & { password_hash: string }>>(
    `dashboard_users?username=eq.${encodeURIComponent(username)}&select=id,username,email,display_name,role,is_active,password_hash,created_at`,
  )
  if (!rows.length) throw new Error('Usuário não encontrado')
  const row = rows[0]
  if (!row.is_active) throw new Error('Usuário inativo. Fale com o admin.')
  const hash = await hashPassword(password)
  if (hash !== row.password_hash) throw new Error('Senha incorreta')
  const { password_hash: _, ...user } = row
  return user
}

export async function createUser(data: {
  username: string
  email?: string
  display_name?: string
  password: string
  role: 'admin' | 'viewer'
}): Promise<DashboardUser> {
  const password_hash = await hashPassword(data.password)
  const rows = await postgrest<DashboardUser[]>('dashboard_users', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      username: data.username,
      email: data.email ?? null,
      display_name: data.display_name ?? null,
      password_hash,
      role: data.role,
    }),
  })
  return rows[0]
}

export async function listUsers(): Promise<DashboardUser[]> {
  return postgrest<DashboardUser[]>(
    'dashboard_users?select=id,username,email,display_name,role,is_active,created_at&order=created_at.asc',
  )
}

export async function updateUserPassword(userId: string, newPassword: string): Promise<void> {
  const password_hash = await hashPassword(newPassword)
  await postgrest<null>(
    `dashboard_users?id=eq.${userId}`,
    { method: 'PATCH', body: JSON.stringify({ password_hash, updated_at: new Date().toISOString() }) },
  )
}

export async function toggleUserActive(userId: string, isActive: boolean): Promise<void> {
  await postgrest<null>(
    `dashboard_users?id=eq.${userId}`,
    { method: 'PATCH', body: JSON.stringify({ is_active: isActive, updated_at: new Date().toISOString() }) },
  )
}
