import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-ingest-secret, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

export function serviceClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
}

export function secretMatches(req: Request, envName: string, headerName: string): boolean {
  const expected = Deno.env.get(envName)
  if (!expected) return false
  const got = req.headers.get(headerName) ?? new URL(req.url).searchParams.get('token') ?? ''
  if (got.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}

export const MSADS_SCOPE = 'https://ads.microsoft.com/msads.manage offline_access'

/** URL de retorno do login Microsoft; precisa estar cadastrada no app do Azure. */
export function msadsRedirectUri(): string {
  return `${Deno.env.get('SUPABASE_URL')!.replace(/\/$/, '')}/functions/v1/msads-oauth`
}

// ── Normalização ─────────────────────────────────────────────────────────────

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

export function normEmail(v: unknown): string | null {
  const e = str(v).toLowerCase()
  return e.includes('@') ? e : null
}

// Regras de hash do Microsoft Ads: sem acentos e espaços, sem "+alias" e sem pontos antes do "@".
export function msadsEmailForHash(email: string): string | null {
  const e = email.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '')
  const at = e.lastIndexOf('@')
  if (at <= 0) return null
  const local = e.slice(0, at).split('+')[0]!.replace(/\./g, '')
  const domain = e.slice(at + 1)
  if (!local || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null
  return `${local}@${domain}`
}

export function normPhoneE164(v: unknown): string | null {
  const d = str(v).replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `+${d}`
  if (d.length === 10 || d.length === 11) return `+55${d}`
  return d.length >= 8 ? `+${d}` : null
}

export function validMsclkid(v: unknown): string | null {
  const s = str(v)
  if (!s || /teste|test/i.test(s) || !/^[A-Za-z0-9_-]{16,}$/.test(s)) return null
  return s
}

export function msclkidFromUrl(url: unknown): string | null {
  const u = str(url)
  if (!u.includes('msclkid=')) return null
  try {
    return validMsclkid(new URL(u).searchParams.get('msclkid'))
  } catch {
    return validMsclkid(u.match(/[?&]msclkid=([^&#]+)/)?.[1])
  }
}

export function isBingSource(...values: unknown[]): boolean {
  return values.some(v => /bing|microsoft|msn/i.test(str(v)))
}

async function sha256(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

// ── Tipos ────────────────────────────────────────────────────────────────────

export interface MsadsConfig {
  enabled: boolean
  auto_dispatch: boolean
  customer_id: string | null
  account_id: string | null
  developer_token: string | null
  client_id: string | null
  client_secret: string | null
  refresh_token: string | null
  event_mapping: Record<string, string>
  currency: string
  lookback_days: number
}

export interface CrmEvent {
  event_id: string
  event_type: string
  event_ts: string
  email_norm: string | null
  payload: Record<string, unknown>
}

interface BingLead {
  id: string
  id_formulario: string | null
  lead_at: string | null
  received_at: string
  msclkid: string | null
  email_norm: string | null
  phone_e164: string | null
  utm_source: string | null
}

export async function loadConfig(sb: SupabaseClient): Promise<MsadsConfig> {
  const { data, error } = await sb.from('msads_config').select('*').eq('id', 1).single()
  if (error) throw new Error(`msads_config: ${error.message}`)
  return data as MsadsConfig
}

export function configReady(c: MsadsConfig): string | null {
  const missing = (['customer_id', 'account_id', 'developer_token', 'client_id', 'refresh_token'] as const)
    .filter(k => !c[k])
  return missing.length ? `Credenciais faltando: ${missing.join(', ')}` : null
}

// ── OAuth ────────────────────────────────────────────────────────────────────

export async function getAccessToken(sb: SupabaseClient, c: MsadsConfig): Promise<string> {
  const form = new URLSearchParams({
    client_id: c.client_id!,
    grant_type: 'refresh_token',
    refresh_token: c.refresh_token!,
    scope: MSADS_SCOPE,
  })
  if (c.client_secret) form.set('client_secret', c.client_secret)

  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const data = await res.json() as Record<string, string>
  if (!data.access_token) {
    throw new Error(`OAuth Microsoft: ${data.error_description ?? data.error ?? res.status}`)
  }
  // A Microsoft pode girar o refresh token; o antigo deixa de valer.
  if (data.refresh_token && data.refresh_token !== c.refresh_token) {
    await sb.from('msads_config').update({ refresh_token: data.refresh_token, updated_at: new Date().toISOString() }).eq('id', 1)
    c.refresh_token = data.refresh_token
  }
  return data.access_token
}

// ── Correspondência evento do CRM → lead do Bing ─────────────────────────────

async function loadCandidateLeads(sb: SupabaseClient, events: CrmEvent[]): Promise<BingLead[]> {
  const ids = new Set<string>(), emails = new Set<string>(), phones = new Set<string>()
  for (const ev of events) {
    const p = ev.payload
    if (str(p.id_formulario)) ids.add(str(p.id_formulario))
    const e = ev.email_norm ?? normEmail(p.email)
    if (e) emails.add(e)
    const ph = normPhoneE164(p.phone)
    if (ph) phones.add(ph)
  }
  const cols = 'id,id_formulario,lead_at,received_at,msclkid,email_norm,phone_e164,utm_source'
  const out = new Map<string, BingLead>()
  const chunks = <T>(arr: T[]) => Array.from({ length: Math.ceil(arr.length / 200) }, (_, i) => arr.slice(i * 200, i * 200 + 200))
  for (const [col, set] of [['id_formulario', ids], ['email_norm', emails], ['phone_e164', phones]] as const) {
    for (const part of chunks([...set])) {
      const { data } = await sb.from('bing_leads').select(cols).in(col, part)
      for (const r of (data ?? []) as BingLead[]) out.set(r.id, r)
    }
  }
  return [...out.values()]
}

function pickLead(ev: CrmEvent, leads: BingLead[]): BingLead | null {
  const p = ev.payload
  const idf = str(p.id_formulario)
  if (idf) {
    const exact = leads.find(l => l.id_formulario === idf)
    if (exact) return exact
  }
  const email = ev.email_norm ?? normEmail(p.email)
  const phone = normPhoneE164(p.phone)
  const evTs = new Date(ev.event_ts).getTime()
  const candidates = leads
    .filter(l => (email && l.email_norm === email) || (phone && l.phone_e164 === phone))
    .filter(l => new Date(l.lead_at ?? l.received_at).getTime() <= evTs + 60_000)
    .sort((a, b) => {
      // Prefere o lead com click ID; depois o mais recente antes do evento.
      if (!!b.msclkid !== !!a.msclkid) return b.msclkid ? 1 : -1
      return new Date(b.lead_at ?? b.received_at).getTime() - new Date(a.lead_at ?? a.received_at).getTime()
    })
  return candidates[0] ?? null
}

// ── Envio ────────────────────────────────────────────────────────────────────

export interface DispatchResult {
  event_id: string
  status: 'success' | 'error' | 'not_bing' | 'skipped'
  detail?: string
}

const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000

export async function dispatchEvents(
  sb: SupabaseClient,
  config: MsadsConfig,
  events: CrmEvent[],
): Promise<DispatchResult[]> {
  const results: DispatchResult[] = []
  const mapped = events.filter(ev => config.event_mapping[ev.event_type])
  if (mapped.length === 0) return results

  const leads = await loadCandidateLeads(sb, mapped)

  type Item = { ev: CrmEvent; lead: BingLead | null; msclkid: string | null; matchKeys: string[]; conversion: Record<string, unknown> }
  const items: Item[] = []

  for (const ev of mapped) {
    const p = ev.payload
    const deal = (p.deal ?? {}) as Record<string, unknown>
    const lead = pickLead(ev, leads)
    const msclkid = validMsclkid(lead?.msclkid)
      ?? validMsclkid(p.msclkid) ?? validMsclkid(deal.msclkid)
      ?? msclkidFromUrl(p.url) ?? msclkidFromUrl(deal.landingPage)

    const fromBing = !!lead || !!msclkid || isBingSource(p.utmSource, deal.utmSource)
    if (!fromBing) { results.push({ event_id: ev.event_id, status: 'not_bing' }); continue }

    const evTime = new Date(ev.event_ts)
    if (Date.now() - evTime.getTime() > NINETY_DAYS) {
      results.push({ event_id: ev.event_id, status: 'skipped', detail: 'Conversão com mais de 90 dias' })
      continue
    }

    const rawEmail = lead?.email_norm ?? ev.email_norm ?? normEmail(p.email)
    const email = rawEmail ? msadsEmailForHash(rawEmail) : null
    const phone = lead?.phone_e164 ?? normPhoneE164(p.phone)
    if (!msclkid && !email && !phone) {
      results.push({ event_id: ev.event_id, status: 'skipped', detail: 'Sem msclkid, e-mail ou telefone' })
      continue
    }

    const matchKeys: string[] = []
    const conversion: Record<string, unknown> = {
      ConversionName: config.event_mapping[ev.event_type],
      ConversionTime: evTime.toISOString(),
    }
    if (msclkid) { conversion.MicrosoftClickId = msclkid; matchKeys.push('msclkid') }
    if (email)   { conversion.HashedEmailAddress = await sha256(email); matchKeys.push('email') }
    if (phone)   { conversion.HashedPhoneNumber  = await sha256(phone); matchKeys.push('phone') }

    const rawValue = ev.event_type === 'deal_won' ? deal.potentialNewMRR : null
    const value = typeof rawValue === 'number' ? rawValue : parseFloat(str(rawValue).replace(',', '.'))
    if (!isNaN(value) && value > 0) {
      conversion.ConversionValue = value
      conversion.ConversionCurrencyCode = config.currency
    }

    items.push({ ev, lead, msclkid, matchKeys, conversion })
  }

  if (items.length === 0) return results

  const { data: prior } = await sb.from('msads_sent').select('event_id,attempts').in('event_id', items.map(i => i.ev.event_id))
  const attemptsById = new Map((prior ?? []).map((r: { event_id: string; attempts: number }) => [r.event_id, r.attempts]))

  let accessToken: string
  try {
    accessToken = await getAccessToken(sb, config)
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e)
    await record(sb, items.map(i => ({ ...i, status: 'error' as const, error: msg, response: null })), attemptsById)
    return [...results, ...items.map(i => ({ event_id: i.ev.event_id, status: 'error' as const, detail: msg }))]
  }

  for (let start = 0; start < items.length; start += 1000) {
    const batch = items.slice(start, start + 1000)
    const body = { OfflineConversions: batch.map(i => i.conversion) }
    let response: Record<string, unknown> | null = null
    let batchError: string | null = null

    try {
      const res = await fetch('https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/OfflineConversions/Apply', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          DeveloperToken: config.developer_token!,
          CustomerId: config.customer_id!,
          CustomerAccountId: config.account_id!,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      })
      const text = await res.text()
      try { response = text ? JSON.parse(text) : {} } catch { response = { raw: text } }
      if (!res.ok) batchError = describeErrors(response) ?? `HTTP ${res.status}`
    } catch (e) {
      batchError = String(e)
    }

    const partial = new Map<number, string>()
    for (const pe of ((response?.PartialErrors ?? []) as Array<Record<string, unknown>>)) {
      partial.set(Number(pe.Index), `${pe.ErrorCode ?? pe.Code}: ${pe.Message ?? ''}`.trim())
    }

    const rows = batch.map((i, idx) => {
      const error = batchError ?? partial.get(idx) ?? null
      return { ...i, status: error ? 'error' as const : 'success' as const, error, response }
    })
    await record(sb, rows, attemptsById)
    results.push(...rows.map(r => ({ event_id: r.ev.event_id, status: r.status, detail: r.error ?? undefined })))
  }

  return results
}

function describeErrors(resp: Record<string, unknown> | null): string | null {
  if (!resp) return null
  const list = (resp.OperationErrors ?? resp.BatchErrors ?? resp.Errors ?? resp.PartialErrors) as Array<Record<string, unknown>> | undefined
  if (Array.isArray(list) && list.length) {
    return list.map(e => `${e.ErrorCode ?? e.Code}: ${e.Message ?? ''}`).join(' | ')
  }
  return typeof resp.Message === 'string' ? resp.Message : null
}

async function record(
  sb: SupabaseClient,
  rows: Array<{ ev: CrmEvent; lead: BingLead | null; msclkid: string | null; matchKeys: string[]; conversion: Record<string, unknown>; status: 'success' | 'error'; error: string | null; response: unknown }>,
  attemptsById: Map<string, number>,
) {
  if (rows.length === 0) return
  await sb.from('msads_sent').upsert(rows.map(r => ({
    event_id: r.ev.event_id,
    event_type: r.ev.event_type,
    conversion_name: String(r.conversion.ConversionName),
    event_ts: r.ev.event_ts,
    email_norm: r.ev.email_norm,
    bing_lead_id: r.lead?.id ?? null,
    msclkid: r.msclkid,
    match_keys: r.matchKeys,
    status: r.status,
    error: r.error,
    request: r.conversion,
    response: r.response,
    attempts: (attemptsById.get(r.ev.event_id) ?? 0) + 1,
    sent_at: new Date().toISOString(),
  })), { onConflict: 'event_id' })
}
