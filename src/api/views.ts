import { userKey } from '../utils/userKeys'

export interface ViewFilters {
  excludedCampaigns?: string[]
  excludedUtms?: string[]
  conversions?: {
    dateFrom: string
    dateTo: string
    preset: string
    activeChannels: string[]
    selCampaigns: string[]
    selAdSets: string[]
    selAds: string[]
    selPages: string[]
    selRevenue: string[]
    selSegments: string[]
    onlyActive: boolean
    filtersOpen: boolean
    revenueInitialized: boolean
  }
  cohort?: {
    dateFrom: string
    dateTo: string
    preset?: string
  }
}

export interface DashboardView {
  id: string
  name: string
  owner_id: string | null
  filters: ViewFilters
  is_default: boolean
  is_locked: boolean
  created_at: string
}

function getSupabase() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!url || !key) throw new Error('Supabase não configurado')
  return { url, key }
}

async function postgrest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { url, key } = getSupabase()
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> ?? {}),
    },
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`DB ${res.status}: ${text.slice(0, 200)}`)
  }
  const ct = res.headers.get('content-type') ?? ''
  if (ct.includes('application/json')) return res.json() as Promise<T>
  return null as unknown as T
}

export function captureCurrentFilters(): ViewFilters {
  const filters: ViewFilters = {}

  try {
    const excCampaigns = localStorage.getItem(userKey('gp_excluded_campaigns'))
    if (excCampaigns) filters.excludedCampaigns = JSON.parse(excCampaigns)
  } catch { /* ignore */ }

  try {
    const excUtms = localStorage.getItem(userKey('gp_excluded_utms'))
    if (excUtms) filters.excludedUtms = JSON.parse(excUtms)
  } catch { /* ignore */ }

  try {
    const convRaw = localStorage.getItem(userKey('gp_conversions_filters_v2'))
    if (convRaw) filters.conversions = JSON.parse(convRaw)
  } catch { /* ignore */ }

  try {
    const cohortRaw = localStorage.getItem(userKey('gp_cohort_filters_v1'))
    if (cohortRaw) filters.cohort = JSON.parse(cohortRaw)
  } catch { /* ignore */ }

  return filters
}

export function applyView(view: DashboardView): void {
  const f = view.filters
  if (f.excludedCampaigns !== undefined)
    localStorage.setItem(userKey('gp_excluded_campaigns'), JSON.stringify(f.excludedCampaigns))
  if (f.excludedUtms !== undefined)
    localStorage.setItem(userKey('gp_excluded_utms'), JSON.stringify(f.excludedUtms))
  if (f.conversions !== undefined)
    localStorage.setItem(userKey('gp_conversions_filters_v2'), JSON.stringify(f.conversions))
  if (f.cohort !== undefined)
    localStorage.setItem(userKey('gp_cohort_filters_v1'), JSON.stringify(f.cohort))
  window.location.reload()
}

export async function listViews(userId: string): Promise<DashboardView[]> {
  // shared (owner_id IS NULL) + own views
  const [shared, own] = await Promise.all([
    postgrest<DashboardView[]>('dashboard_views?owner_id=is.null&select=*&order=name.asc'),
    postgrest<DashboardView[]>(`dashboard_views?owner_id=eq.${userId}&select=*&order=name.asc`),
  ])
  return [...shared, ...own]
}

export async function saveView(name: string, userId: string, isShared: boolean): Promise<DashboardView> {
  const filters = captureCurrentFilters()
  const rows = await postgrest<DashboardView[]>('dashboard_views', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      name,
      owner_id: isShared ? null : userId,
      filters,
    }),
  })
  return rows[0]
}

export async function updateView(viewId: string): Promise<void> {
  const filters = captureCurrentFilters()
  await postgrest<null>(`dashboard_views?id=eq.${viewId}`, {
    method: 'PATCH',
    body: JSON.stringify({ filters, updated_at: new Date().toISOString() }),
  })
}

export async function deleteView(viewId: string): Promise<void> {
  await postgrest<null>(`dashboard_views?id=eq.${viewId}`, { method: 'DELETE' })
}

export async function setDefaultView(viewId: string, userId: string): Promise<void> {
  // unset any current default for this user first
  await postgrest<null>(`dashboard_views?owner_id=eq.${userId}&is_default=eq.true`, {
    method: 'PATCH',
    body: JSON.stringify({ is_default: false }),
  })
  await postgrest<null>(`dashboard_views?id=eq.${viewId}`, {
    method: 'PATCH',
    body: JSON.stringify({ is_default: true }),
  })
}
