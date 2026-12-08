/**
 * Público "Clientes Ativos" no Meta (briefing de 25/11/2026).
 * POST /functions/v1/meta-audience-sync
 *   { action: 'preview' }              monta a lista do CRM, grava em crm_clients e registra a cobertura (não envia)
 *   { action: 'sync', trigger? }       monta a lista e faz o Replace do público em cada conta (cron diário)
 *   { action: 'get_config' }           config (token mascarado) + contas
 *   { action: 'save_config', config, accounts? }
 */
import { CORS_HEADERS, json, serviceClient, normEmail, normPhoneE164 } from '../_shared/msads.ts'
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ── Tipos ────────────────────────────────────────────────────────────────────

interface Config {
  enabled: boolean
  access_token: string | null
  graph_version: string
  audience_name: string
  cancel_event_types: string[]
  max_drop_pct: number
  alert_webhook_url: string | null
  last_run_at: string | null
}

interface Account {
  ad_account_id: string
  name: string
  enabled: boolean
  audience_id: string | null
}

interface Contact { email: string | null; phone: string | null; fn: string | null; ln: string | null; source: string }

interface Client {
  key: string
  status: 'active' | 'cancelled'
  company: string | null
  city: string | null
  state: string | null
  zip: string | null
  dealIds: Set<string>
  wonAt: string | null
  cancelledAt: string | null
  contacts: Contact[]
}

const SCHEMA = ['EMAIL', 'PHONE', 'FN', 'LN', 'CT', 'ST', 'ZIP', 'COUNTRY', 'EXTERN_ID'] as const
const BATCH = 10_000

// ── Normalização (regras do Meta / briefing) ─────────────────────────────────

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())
const stripAccents = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '')
const letters = (v: string) => stripAccents(v).toLowerCase().replace(/[^a-z]/g, '')

const UF: Record<string, string> = {
  acre: 'ac', federaldistrict: 'df', alagoas: 'al', amapa: 'ap', amazonas: 'am', bahia: 'ba', ceara: 'ce', distritofederal: 'df',
  espiritosanto: 'es', goias: 'go', maranhao: 'ma', matogrosso: 'mt', matogrossodosul: 'ms', minasgerais: 'mg',
  para: 'pa', paraiba: 'pb', parana: 'pr', pernambuco: 'pe', piaui: 'pi', riodejaneiro: 'rj',
  riograndedonorte: 'rn', riograndedosul: 'rs', rondonia: 'ro', roraima: 'rr', santacatarina: 'sc',
  saopaulo: 'sp', sergipe: 'se', tocantins: 'to',
}
const UFS = new Set(Object.values(UF))

function normState(v: unknown): string | null {
  const t = letters(s(v))
  if (!t) return null
  if (t.length === 2 && UFS.has(t)) return t
  return UF[t] ?? null
}
const normCity = (v: unknown): string | null => letters(s(v)) || null
const normZip = (v: unknown): string | null => { const d = s(v).replace(/\D/g, ''); return d.length >= 5 ? d : null }

function splitName(v: unknown): { fn: string | null; ln: string | null } {
  const parts = stripAccents(s(v)).toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
  if (!parts.length) return { fn: null, ln: null }
  return { fn: parts[0], ln: parts.length > 1 ? parts[parts.length - 1] : null }
}

/** E-mail para o Meta: minúsculas e sem espaços (o Meta não pede remover pontos nem +apelido). */
const metaEmail = (v: unknown): string | null => {
  const e = s(v).toLowerCase().replace(/\s+/g, '')
  return /^[^@]+@[^@]+\.[a-z]{2,}$/.test(e) ? e : null
}
/** Telefone para o Meta: só dígitos com DDI, sem "+". */
const metaPhone = (v: unknown): string | null => {
  const e = normPhoneE164(v)
  return e ? e.replace(/\D/g, '') : null
}

async function sha256(v: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

const arr = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(s).filter(Boolean)
  if (typeof v === 'string' && v.trim().startsWith('[')) { try { return arr(JSON.parse(v)) } catch { /* texto comum */ } }
  return s(v) ? [s(v)] : []
}

// ── Montagem da lista a partir do CRM ────────────────────────────────────────

async function selectAll<T>(sb: SupabaseClient, table: string, cols: string, apply: (q: any) => any): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await apply(sb.from(table).select(cols)).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    if (!data?.length) break
    out.push(...(data as T[]))
    if (data.length < 1000) break
  }
  return out
}

const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))

async function buildClients(sb: SupabaseClient, config: Config): Promise<Client[]> {
  type Ev = Record<string, unknown> & { deal_id: string; ts: string }
  const evCols = [
    'deal_id:payload->>deal_id', 'ts:event_ts', 'account:payload->deal->>account',
    'email:payload->>email', 'phone:payload->>phone', 'name:payload->>name', 'customer_name:payload->>customer_name',
    'company:payload->>company', 'trade:payload->deal->>organizationTradeName', 'legal:payload->deal->>organizationLegalName',
    'city:payload->>city', 'state:payload->>state', 'ip_city:payload->deal->>ipCity', 'zip:payload->>zip',
    'emails:payload->deal->contactEmails', 'phones:payload->deal->contactPhones', 'names:payload->deal->contactNames',
  ].join(',')

  const won = await selectAll<Ev>(sb, 'events', evCols, q => q.eq('event_type', 'deal_won').order('event_ts'))
  const cancels = config.cancel_event_types.length
    ? await selectAll<Ev>(sb, 'events', 'deal_id:payload->>deal_id,ts:event_ts,account:payload->deal->>account',
      q => q.in('event_type', config.cancel_event_types).order('event_ts'))
    : []

  const clients = new Map<string, Client>()
  const keyOf = (e: Ev) => s(e.account) || s(e.deal_id)

  for (const e of won) {
    const key = keyOf(e)
    if (!key) continue
    const c = clients.get(key) ?? {
      key, status: 'active' as const, company: null, city: null, state: null, zip: null,
      dealIds: new Set<string>(), wonAt: null, cancelledAt: null, contacts: [],
    }
    c.dealIds.add(s(e.deal_id))
    if (!c.wonAt || e.ts > c.wonAt) c.wonAt = e.ts
    c.company = s(e.trade) || s(e.company) || s(e.legal) || c.company
    c.city = s(e.city) || c.city
    c.state = s(e.state) || c.state
    c.zip = s(e.zip) || c.zip

    // Contatos do negócio: as listas do CRM vêm alinhadas por posição (e-mail i, telefone i, nome i).
    const emails = arr(e.emails), phones = arr(e.phones), names = arr(e.names)
    const n = Math.max(emails.length, phones.length, names.length)
    for (let i = 0; i < n; i++) {
      const nm = splitName(names[i])
      c.contacts.push({ email: emails[i] ?? null, phone: phones[i] ?? null, fn: nm.fn, ln: nm.ln, source: 'deal_contacts' })
    }
    const nm = splitName(s(e.name) || s(e.customer_name))
    c.contacts.push({ email: s(e.email) || null, phone: s(e.phone) || null, fn: nm.fn, ln: nm.ln, source: 'deal_lead' })
    clients.set(key, c)
  }

  // Cancelamento posterior ao último ganho desativa o cliente.
  const byDeal = new Map<string, Client>()
  for (const c of clients.values()) for (const d of c.dealIds) byDeal.set(d, c)
  for (const e of cancels) {
    const c = clients.get(s(e.account)) ?? byDeal.get(s(e.deal_id))
    if (c && (!c.wonAt || e.ts >= c.wonAt)) { c.status = 'cancelled'; c.cancelledAt = e.ts }
  }

  await enrich(sb, [...clients.values()].filter(c => c.status === 'active'))
  return [...clients.values()]
}

/** Junta outros identificadores do mesmo cliente: eventos anteriores do funil, leads das LPs e enriquecimentos. */
async function enrich(sb: SupabaseClient, active: Client[]) {
  const byDeal = new Map<string, Client>()
  for (const c of active) for (const d of c.dealIds) byDeal.set(d, c)

  // 1) Outros eventos do funil do mesmo negócio (MQL, SQL, reunião...).
  for (const ids of chunk([...byDeal.keys()], 150)) {
    const rows = await selectAll<Record<string, string>>(sb, 'events',
      'deal_id:payload->>deal_id,email:payload->>email,phone:payload->>phone,name:payload->>name,city:payload->>city,state:payload->>state',
      q => q.in('payload->>deal_id', ids).neq('event_type', 'deal_won'))
    for (const r of rows) {
      const c = byDeal.get(s(r.deal_id))
      if (!c) continue
      const nm = splitName(r.name)
      c.contacts.push({ email: s(r.email) || null, phone: s(r.phone) || null, fn: nm.fn, ln: nm.ln, source: 'crm_event' })
      c.city ||= s(r.city) || null
      c.state ||= s(r.state) || null
    }
  }

  // 2) Pelo e-mail: leads das LPs (nome, telefone, cidade) e enriquecimentos (telefone, nome, CEP).
  const byEmail = new Map<string, Client>()
  for (const c of active) for (const ct of c.contacts) { const e = normEmail(ct.email); if (e) byEmail.set(e, c) }
  const emails = [...byEmail.keys()]

  for (const part of chunk(emails, 150)) {
    const { data: leads } = await sb.from('leads').select('email,nome,telefone,city,state').in('email', part)
    for (const r of (leads ?? []) as Record<string, string>[]) {
      const c = byEmail.get(normEmail(r.email) ?? '')
      if (!c) continue
      const nm = splitName(r.nome)
      c.contacts.push({ email: r.email, phone: s(r.telefone) || null, fn: nm.fn, ln: nm.ln, source: 'lp_lead' })
      c.city ||= s(r.city) || null
      c.state ||= s(r.state) || null
    }
    const { data: enr } = await sb.from('lead_enrichments').select('email_norm,phone,fn,ln,city,state,zip').in('email_norm', part)
    for (const r of (enr ?? []) as Record<string, string>[]) {
      const c = byEmail.get(r.email_norm)
      if (!c) continue
      c.contacts.push({ email: r.email_norm, phone: s(r.phone) || null, fn: letters(s(r.fn)) || null, ln: letters(s(r.ln)) || null, source: 'enrichment' })
      c.city ||= s(r.city) || null
      c.state ||= s(r.state) || null
      c.zip ||= s(r.zip) || null
    }
    const { data: aud } = await sb.from('audience').select('email_norm,phone_e164').in('email_norm', part)
    for (const r of (aud ?? []) as Record<string, string>[]) {
      const c = byEmail.get(r.email_norm)
      if (c && r.phone_e164) c.contacts.push({ email: r.email_norm, phone: r.phone_e164, fn: null, ln: null, source: 'enrichment' })
    }
  }
}

// ── Linhas do Meta ───────────────────────────────────────────────────────────

interface MetaRow { key: string; values: (string | null)[] }

function contactRows(c: Client) {
  const ct = normCity(c.city), st = normState(c.state), zip = normZip(c.zip)
  const seen = new Set<string>()
  const out: Array<{ email: string | null; phone: string | null; fn: string | null; ln: string | null; ct: string | null; st: string | null; zip: string | null; source: string }> = []
  for (const k of c.contacts) {
    const email = metaEmail(k.email), phone = metaPhone(k.phone)
    if (!email && !phone) continue // nome + cidade sozinhos quase não casam
    const sig = [email, phone, k.fn, k.ln].join('|')
    if (seen.has(sig)) continue
    seen.add(sig)
    out.push({ email, phone, fn: k.fn, ln: k.ln, ct, st, zip, source: k.source })
  }
  return out
}

async function toMetaRows(clients: Client[]): Promise<MetaRow[]> {
  const rows: MetaRow[] = []
  const h = async (v: string | null) => (v ? await sha256(v) : '')
  for (const c of clients) {
    if (c.status !== 'active') continue
    for (const r of contactRows(c)) {
      rows.push({
        key: c.key,
        values: [await h(r.email), await h(r.phone), await h(r.fn), await h(r.ln), await h(r.ct), await h(r.st), await h(r.zip), await h('br'), c.key],
      })
    }
  }
  return rows
}

function coverage(clients: Client[]) {
  const active = clients.filter(c => c.status === 'active')
  let rows = 0, email = 0, phone = 0, name = 0, city = 0, state = 0, zip = 0
  let clientsWithRow = 0
  const sources: Record<string, number> = {}
  for (const c of active) {
    const rs = contactRows(c)
    if (rs.length) clientsWithRow++
    for (const r of rs) {
      rows++
      if (r.email) email++
      if (r.phone) phone++
      if (r.fn) name++
      if (r.ct) city++
      if (r.st) state++
      if (r.zip) zip++
      sources[r.source] = (sources[r.source] ?? 0) + 1
    }
  }
  const pct = (n: number) => (rows ? Math.round((n / rows) * 1000) / 10 : 0)
  return {
    active_clients: active.length,
    cancelled_clients: clients.length - active.length,
    clients_without_identifier: active.length - clientsWithRow,
    rows,
    avg_rows_per_client: active.length ? Math.round((rows / active.length) * 10) / 10 : 0,
    pct: { email: pct(email), phone: pct(phone), name: pct(name), city: pct(city), state: pct(state), zip: pct(zip) },
    sources,
  }
}

async function persistClients(sb: SupabaseClient, clients: Client[]) {
  const now = new Date().toISOString()
  const rows = clients.map(c => ({
    client_key: c.key, status: c.status, company: c.company, city: c.city, state: c.state, zip: c.zip,
    deal_ids: [...c.dealIds], won_at: c.wonAt, cancelled_at: c.cancelledAt,
    contacts_count: c.status === 'active' ? contactRows(c).length : 0, synced_at: now,
  }))
  for (const part of chunk(rows, 500)) {
    const { error } = await sb.from('crm_clients').upsert(part, { onConflict: 'client_key' })
    if (error) throw new Error(`crm_clients: ${error.message}`)
  }
  await sb.from('crm_client_contacts').delete().neq('id', 0)
  const contacts = clients.filter(c => c.status === 'active').flatMap(c => contactRows(c).map(r => ({
    client_key: c.key, email: r.email, phone_e164: r.phone ? `+${r.phone}` : null, first_name: r.fn, last_name: r.ln, source: r.source,
  })))
  for (const part of chunk(contacts, 500)) {
    const { error } = await sb.from('crm_client_contacts').upsert(part, { onConflict: 'client_key,email,phone_e164,first_name,last_name', ignoreDuplicates: true })
    if (error) throw new Error(`crm_client_contacts: ${error.message}`)
  }
}

// ── Meta Marketing API ───────────────────────────────────────────────────────

async function graph(config: Config, path: string, init?: { method?: string; body?: Record<string, unknown>; query?: Record<string, string> }) {
  const url = new URL(`https://graph.facebook.com/${config.graph_version}/${path}`)
  for (const [k, v] of Object.entries(init?.query ?? {})) url.searchParams.set(k, v)
  url.searchParams.set('access_token', config.access_token!)
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => ({})) as Record<string, any>
  if (!res.ok || data.error) {
    const e = data.error ?? {}
    throw new Error(`Meta ${res.status}: ${e.error_user_msg ?? e.message ?? 'erro'}${e.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''}`)
  }
  return data
}

async function ensureAudience(sb: SupabaseClient, config: Config, acc: Account): Promise<string> {
  if (acc.audience_id) return acc.audience_id
  const list = await graph(config, `act_${acc.ad_account_id}/customaudiences`, { query: { fields: 'id,name', limit: '500' } })
  const found = (list.data ?? []).find((a: { name: string }) => a.name === config.audience_name)
  const id = found?.id ?? (await graph(config, `act_${acc.ad_account_id}/customaudiences`, {
    method: 'POST',
    body: {
      name: config.audience_name,
      subtype: 'CUSTOM',
      customer_file_source: 'USER_PROVIDED_ONLY',
      description: 'Clientes com contrato ativo no CRM. Atualizado todo dia pelo dash Berry (usersreplace). Não editar manualmente.',
    },
  })).id
  await sb.from('meta_audience_accounts').update({ audience_id: id }).eq('ad_account_id', acc.ad_account_id)
  return id
}

async function replaceAudience(config: Config, audienceId: string, rows: MetaRow[]) {
  const sessionId = Math.floor(Math.random() * 9e15) + 1
  const batches = chunk(rows, BATCH)
  let received = 0, invalid = 0
  const samples: unknown[] = []
  for (let i = 0; i < batches.length; i++) {
    const r = await graph(config, `${audienceId}/usersreplace`, {
      method: 'POST',
      body: {
        session: { session_id: sessionId, batch_seq: i + 1, last_batch_flag: i === batches.length - 1, estimated_num_total: rows.length },
        payload: { schema: SCHEMA, data: batches[i].map(r => r.values.map(v => v ?? '')) },
      },
    })
    received += Number(r.num_received ?? 0)
    invalid += Number(r.num_invalid_entries ?? 0)
    if (r.invalid_entry_samples) samples.push(r.invalid_entry_samples)
  }
  return { session_id: sessionId, batches: batches.length, num_received: received, num_invalid_entries: invalid, invalid_entry_samples: samples.slice(0, 3) }
}

async function alert(config: Config, text: string) {
  if (!config.alert_webhook_url) return
  await fetch(config.alert_webhook_url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
  }).catch(() => {})
}

// ── Execução ─────────────────────────────────────────────────────────────────

async function run(sb: SupabaseClient, config: Config, mode: 'preview' | 'sync', trigger: string) {
  const { data: runRow } = await sb.from('meta_audience_runs').insert({ trigger, mode }).select('id').single()
  const runId = (runRow as { id: number }).id
  const finish = (patch: Record<string, unknown>) =>
    sb.from('meta_audience_runs').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', runId)

  try {
    const clients = await buildClients(sb, config)
    await persistClients(sb, clients)
    const cov = coverage(clients)
    const rows = await toMetaRows(clients)
    const base = { active_clients: cov.active_clients, contacts_rows: rows.length, coverage: cov }

    const blockedReason = !config.access_token ? 'Sem token do Meta: lista montada, nada enviado.'
      : !config.enabled ? 'Sincronização desligada: lista montada, nada enviado.' : null
    if (mode === 'preview' || blockedReason) {
      await finish({ ...base, status: 'preview', alert: mode === 'sync' ? blockedReason : null })
      return { ok: true, run_id: runId, status: 'preview', note: mode === 'sync' ? blockedReason : null, ...base }
    }

    // Trava: não esvaziar o público por erro de consulta.
    const { data: prev } = await sb.from('meta_audience_runs').select('contacts_rows')
      .eq('mode', 'sync').eq('status', 'success').order('started_at', { ascending: false }).limit(1).maybeSingle()
    const prevRows = (prev as { contacts_rows: number } | null)?.contacts_rows ?? 0
    const dropPct = prevRows ? Math.round(((prevRows - rows.length) / prevRows) * 100) : 0
    if (rows.length === 0 || (prevRows && dropPct > config.max_drop_pct)) {
      const msg = rows.length === 0
        ? 'Público Clientes Ativos: lista vazia, Replace bloqueado.'
        : `Público Clientes Ativos: lista caiu ${dropPct}% (${prevRows} → ${rows.length} linhas), acima do limite de ${config.max_drop_pct}%. Replace bloqueado.`
      await finish({ ...base, status: 'blocked', alert: msg })
      await alert(config, msg)
      return { ok: false, run_id: runId, status: 'blocked', error: msg, ...base }
    }

    const { data: accs } = await sb.from('meta_audience_accounts').select('ad_account_id,name,enabled,audience_id').eq('enabled', true)
    const results: Record<string, unknown>[] = []
    for (const acc of (accs ?? []) as Account[]) {
      const now = new Date().toISOString()
      try {
        const audienceId = await ensureAudience(sb, config, acc)
        const r = await replaceAudience(config, audienceId, rows)
        await sb.from('meta_audience_accounts').update({
          last_status: 'success', last_error: null, last_sync_at: now,
          last_num_received: r.num_received, last_num_invalid_entries: r.num_invalid_entries,
        }).eq('ad_account_id', acc.ad_account_id)
        results.push({ account: acc.ad_account_id, name: acc.name, audience_id: audienceId, status: 'success', ...r })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        await sb.from('meta_audience_accounts').update({ last_status: 'error', last_error: msg, last_sync_at: now }).eq('ad_account_id', acc.ad_account_id)
        results.push({ account: acc.ad_account_id, name: acc.name, status: 'error', error: msg })
      }
    }

    const failed = results.filter(r => r.status === 'error')
    const status = failed.length === 0 ? 'success' : failed.length === results.length ? 'error' : 'partial'
    const msg = failed.length
      ? `Público Clientes Ativos: falhou em ${failed.length} de ${results.length} contas. ${failed.map(f => `${f.name}: ${f.error}`).join(' | ')}`
      : null
    await finish({ ...base, status, accounts: results, alert: msg })
    await sb.from('meta_audience_config').update({ last_run_at: new Date().toISOString() }).eq('id', 1)
    if (msg) await alert(config, msg)
    return { ok: status !== 'error', run_id: runId, status, accounts: results, ...base }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await finish({ status: 'error', error: msg })
    await alert(config, `Público Clientes Ativos: rotina falhou. ${msg}`)
    return { ok: false, run_id: runId, status: 'error', error: msg }
  }
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

const mask = (v: string | null) => (v ? `••••${v.slice(-4)}` : '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })
  try {
    const body = await req.json().catch(() => ({})) as Record<string, any>
    const action = String(body.action ?? '')
    const sb = serviceClient()
    const { data: cfg, error } = await sb.from('meta_audience_config').select('*').eq('id', 1).single()
    if (error) throw new Error(error.message)
    const config = cfg as Config

    if (action === 'get_config') {
      const { data: accounts } = await sb.from('meta_audience_accounts').select('*').order('name')
      return json({ ok: true, config: { ...config, access_token: mask(config.access_token) }, accounts })
    }

    if (action === 'save_config') {
      const input = (body.config ?? {}) as Record<string, unknown>
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      for (const k of ['enabled', 'graph_version', 'audience_name', 'max_drop_pct', 'alert_webhook_url', 'cancel_event_types']) {
        if (k in input) patch[k] = typeof input[k] === 'string' ? (input[k] as string).trim() || null : input[k]
      }
      const tok = s(input.access_token)
      if (tok && !tok.startsWith('••••')) patch.access_token = tok
      const { error: e1 } = await sb.from('meta_audience_config').update(patch).eq('id', 1)
      if (e1) return json({ ok: false, error: e1.message }, 500)
      for (const a of (body.accounts ?? []) as Array<Record<string, unknown>>) {
        const id = s(a.ad_account_id).replace(/^act_/, '')
        if (!/^\d+$/.test(id)) continue
        await sb.from('meta_audience_accounts').upsert({ ad_account_id: id, name: s(a.name) || id, enabled: a.enabled !== false }, { onConflict: 'ad_account_id' })
      }
      for (const id of (body.remove_accounts ?? []) as string[]) await sb.from('meta_audience_accounts').delete().eq('ad_account_id', id)
      const { data: saved } = await sb.from('meta_audience_config').select('*').eq('id', 1).single()
      const { data: accounts } = await sb.from('meta_audience_accounts').select('*').order('name')
      return json({ ok: true, config: { ...(saved as Config), access_token: mask((saved as Config).access_token) }, accounts })
    }

    if (action === 'preview') return json(await run(sb, config, 'preview', s(body.trigger) || 'manual'))
    if (action === 'sync') return json(await run(sb, config, 'sync', s(body.trigger) || 'manual'))

    return json({ ok: false, error: `Ação desconhecida: ${action}` }, 400)
  } catch (err) {
    console.error('meta-audience-sync', err)
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500)
  }
})
