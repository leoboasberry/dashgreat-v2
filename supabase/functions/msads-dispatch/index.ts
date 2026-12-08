/**
 * Microsoft Ads — conversões offline.
 * POST /functions/v1/msads-dispatch
 *   { action: 'auto' }                    cron: envia eventos mapeados ainda não enviados
 *   { action: 'send', event_id, force? }  reenvio manual de um evento
 *   { action: 'get_config' }              config com credenciais mascaradas
 *   { action: 'save_config', config }     salva config (credencial vazia ou mascarada mantém a atual)
 *   { action: 'test' }                    valida OAuth
 */
import {
  CORS_HEADERS, json, serviceClient, loadConfig, configReady,
  getAccessToken, dispatchEvents, MSADS_SCOPE, msadsRedirectUri, type CrmEvent, type MsadsConfig,
} from '../_shared/msads.ts'

const SECRET_FIELDS = ['developer_token', 'client_secret', 'refresh_token'] as const
const PLAIN_FIELDS = ['enabled', 'auto_dispatch', 'customer_id', 'account_id', 'client_id', 'event_mapping', 'currency', 'lookback_days'] as const
const ID_FIELDS = new Set<string>(['customer_id', 'account_id', 'client_id'])
const MAX_ATTEMPTS = 3

const mask = (v: string | null) => (v ? `••••${v.slice(-4)}` : '')

function publicConfig(c: MsadsConfig & { last_dispatched_at?: string | null }) {
  const out: Record<string, unknown> = { last_dispatched_at: c.last_dispatched_at ?? null }
  for (const k of PLAIN_FIELDS) out[k] = c[k]
  for (const k of SECRET_FIELDS) out[k] = mask(c[k])
  return out
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })

  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const action = String(body.action ?? (body.auto ? 'auto' : ''))
    const sb = serviceClient()
    const config = await loadConfig(sb)

    if (action === 'get_config') {
      return json({ ok: true, config: publicConfig(config), missing: configReady(config) })
    }

    if (action === 'save_config') {
      const input = (body.config ?? {}) as Record<string, unknown>
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      for (const k of PLAIN_FIELDS) {
        if (!(k in input)) continue
        // Campo de ID vazio (ex.: formulário aberto antes de outra pessoa salvar) não apaga o valor salvo.
        if (ID_FIELDS.has(k) && !String(input[k] ?? '').trim()) continue
        patch[k] = typeof input[k] === 'string' ? (input[k] as string).trim() : input[k]
      }
      for (const k of SECRET_FIELDS) {
        const v = typeof input[k] === 'string' ? (input[k] as string).trim() : ''
        if (v && !v.startsWith('••••')) patch[k] = v
      }
      if (patch.event_mapping && typeof patch.event_mapping === 'object') {
        patch.event_mapping = Object.fromEntries(
          Object.entries(patch.event_mapping as Record<string, string>)
            .map(([k, v]) => [k.trim().toLowerCase(), String(v ?? '').trim()])
            .filter(([k, v]) => k && v),
        )
      }
      const { error } = await sb.from('msads_config').update(patch).eq('id', 1)
      if (error) return json({ ok: false, error: error.message }, 500)
      const saved = await loadConfig(sb)
      return json({ ok: true, config: publicConfig(saved), missing: configReady(saved) })
    }

    if (action === 'oauth_start') {
      if (!config.client_id) return json({ ok: false, error: 'Salve o Client ID antes de conectar' })
      const state = crypto.randomUUID()
      const returnUrl = typeof body.return_url === 'string' && /^https?:\/\//.test(body.return_url) ? body.return_url : null
      await sb.from('msads_config').update({
        oauth_state: state, oauth_state_at: new Date().toISOString(), oauth_return_url: returnUrl,
      }).eq('id', 1)
      const auth = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
      auth.search = new URLSearchParams({
        client_id: config.client_id,
        response_type: 'code',
        redirect_uri: msadsRedirectUri(),
        response_mode: 'query',
        scope: MSADS_SCOPE,
        prompt: 'select_account',
        state,
      }).toString()
      return json({ ok: true, url: auth.toString(), redirect_uri: msadsRedirectUri() })
    }

    if (action === 'redirect_uri') return json({ ok: true, redirect_uri: msadsRedirectUri() })

    const missing = configReady(config)
    if (missing) return json({ ok: false, error: missing })

    if (action === 'test') {
      const token = await getAccessToken(sb, config)
      // Consulta só leitura: valida developer token + contas e confere as metas offline mapeadas.
      const res = await fetch('https://campaign.api.bingads.microsoft.com/CampaignManagement/v13/ConversionGoals/QueryByIds', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          DeveloperToken: config.developer_token!,
          CustomerId: config.customer_id!,
          CustomerAccountId: config.account_id!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ConversionGoalIds: null, ConversionGoalTypes: 'OfflineConversion' }),
      })
      const data = await res.json().catch(() => ({})) as Record<string, unknown>
      if (!res.ok) {
        const errs = (data.OperationErrors ?? data.BatchErrors ?? []) as Array<{ Message?: string; Code?: number }>
        const msg = errs.map(e => `${e.Code}: ${e.Message}`).join('; ') || JSON.stringify(data).slice(0, 300)
        return json({ ok: false, error: `Microsoft Ads API (${res.status}): ${msg}` })
      }
      const goals = ((data.ConversionGoals ?? []) as Array<{ Name?: string; Status?: string } | null>)
        .filter(Boolean).map(g => ({ name: g!.Name ?? '', status: g!.Status ?? '' }))
      const names = new Set(goals.map(g => g.name))
      const missingGoals = Object.values(config.event_mapping ?? {}).filter(n => !names.has(n))
      if (missingGoals.length) {
        return json({ ok: false, error: `Metas offline não encontradas no Microsoft Ads: ${missingGoals.join(', ')}`, goals })
      }
      return json({ ok: true, message: `Conectado. Metas offline: ${goals.map(g => `${g.name} (${g.status})`).join(', ')}`, goals })
    }

    if (action === 'send') {
      const eventId = String(body.event_id ?? '')
      const { data: ev } = await sb.from('events')
        .select('event_id,event_type,event_ts,email_norm,payload').eq('event_id', eventId).maybeSingle()
      if (!ev) return json({ ok: false, error: 'Evento não encontrado' }, 404)
      const { data: sent } = await sb.from('msads_sent').select('status').eq('event_id', eventId).maybeSingle()
      if (sent?.status === 'success' && !body.force) return json({ ok: false, error: 'Evento já enviado' })
      const results = await dispatchEvents(sb, config, [ev as CrmEvent])
      return json({ ok: true, results })
    }

    if (action === 'auto') {
      if (!config.enabled || !config.auto_dispatch) return json({ ok: true, skipped: 'auto_dispatch desligado' })
      const types = Object.keys(config.event_mapping)
      if (types.length === 0) return json({ ok: true, skipped: 'nenhum evento mapeado' })

      // Rodada normal: só eventos desde a última execução (margem de 2 dias) + erros com tentativas restantes.
      // full=true (botão "Enviar pendentes agora") varre a janela inteira configurada.
      const windowStart = Date.now() - Math.min(config.lookback_days, 90) * 86400_000
      const lastAt = (config as { last_dispatched_at?: string | null }).last_dispatched_at
      const last = lastAt ? new Date(lastAt).getTime() - 2 * 86400_000 : 0
      const since = new Date(body.full ? windowStart : Math.max(windowStart, last)).toISOString()
      const cols = 'event_id,event_type,event_ts,email_norm,payload'
      const byId = new Map<string, CrmEvent>()
      for (let from = 0; ; from += 1000) {
        const { data } = await sb.from('events').select(cols)
          .in('event_type', types).gte('event_ts', since)
          .order('event_ts', { ascending: true }).range(from, from + 999)
        if (!data?.length) break
        for (const e of data as CrmEvent[]) byId.set(e.event_id, e)
        if (data.length < 1000) break
      }
      const { data: retry } = await sb.from('msads_sent').select('event_id')
        .eq('status', 'error').lt('attempts', MAX_ATTEMPTS).gte('event_ts', new Date(windowStart).toISOString())
      const retryIds = ((retry ?? []) as Array<{ event_id: string }>).map(r => r.event_id).filter(id => !byId.has(id))
      for (let i = 0; i < retryIds.length; i += 200) {
        const { data } = await sb.from('events').select(cols).in('event_id', retryIds.slice(i, i + 200))
        for (const e of (data ?? []) as CrmEvent[]) byId.set(e.event_id, e)
      }
      const events = [...byId.values()]

      const done = new Set<string>()
      for (let i = 0; i < events.length; i += 300) {
        const ids = events.slice(i, i + 300).map(e => e.event_id)
        const { data } = await sb.from('msads_sent').select('event_id,status,attempts').in('event_id', ids)
        for (const r of (data ?? []) as Array<{ event_id: string; status: string; attempts: number }>) {
          if (r.status === 'success' || r.attempts >= MAX_ATTEMPTS) done.add(r.event_id)
        }
      }

      const pending = events.filter(e => !done.has(e.event_id))
      const results = await dispatchEvents(sb, config, pending)
      await sb.from('msads_config').update({ last_dispatched_at: new Date().toISOString() }).eq('id', 1)

      const count = (s: string) => results.filter(r => r.status === s).length
      return json({ ok: true, checked: pending.length, success: count('success'), error: count('error'), skipped: count('skipped') })
    }

    return json({ ok: false, error: `Ação desconhecida: ${action}` }, 400)
  } catch (err) {
    console.error('msads-dispatch', err)
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500)
  }
})
