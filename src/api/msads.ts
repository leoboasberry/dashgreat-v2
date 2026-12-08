const SB_URL = import.meta.env.VITE_SUPABASE_URL as string
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const HEADERS = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }

export interface MsadsConfig {
  enabled: boolean
  auto_dispatch: boolean
  customer_id: string | null
  account_id: string | null
  client_id: string | null
  developer_token: string
  client_secret: string
  refresh_token: string
  event_mapping: Record<string, string>
  currency: string
  lookback_days: number
  last_dispatched_at: string | null
}

export interface BingLead {
  id: string
  id_formulario: string | null
  lead_at: string | null
  received_at: string
  msclkid: string | null
  email: string | null
  email_norm: string | null
  phone: string | null
  name: string | null
  company: string | null
  revenue: string | null
  segment: string | null
  pagina: string | null
  city: string | null
  state: string | null
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
}

export interface MsadsSent {
  event_id: string
  event_type: string
  conversion_name: string
  event_ts: string | null
  email_norm: string | null
  bing_lead_id: string | null
  msclkid: string | null
  match_keys: string[]
  status: 'success' | 'error'
  error: string | null
  attempts: number
  sent_at: string
}

export async function callMsads<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T & { ok: boolean; error?: string }> {
  const res = await fetch(`${SB_URL}/functions/v1/msads-dispatch`, {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
  return data
}

async function select<T>(path: string): Promise<T[]> {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: HEADERS })
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

export const fetchBingLeads = (since: string) =>
  select<BingLead>(`bing_leads?select=*&lead_at=gte.${since}&order=lead_at.desc&limit=1000`)

export const fetchMsadsSent = (since: string) =>
  select<MsadsSent>(`msads_sent?select=*&sent_at=gte.${since}&order=sent_at.desc&limit=1000`)
