/**
 * Webhook do BerryMax direto no dash (sem N8N).
 * POST /functions/v1/crm-webhook?token=CRM_WEBHOOK_SECRET   (ou header x-webhook-secret)
 * Grava o evento em `events` e, se o tipo estiver mapeado, envia a conversão offline ao Microsoft Ads.
 */
import {
  CORS_HEADERS, json, serviceClient, secretMatches, normEmail,
  loadConfig, configReady, dispatchEvents, type CrmEvent,
} from '../_shared/msads.ts'

function saoPauloDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)
  if (!secretMatches(req, 'CRM_WEBHOOK_SECRET', 'x-webhook-secret')) return json({ ok: false, error: 'Não autorizado' }, 401)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ ok: false, error: 'JSON inválido' }, 400) }

  const payload = (Array.isArray(body) ? body[0] : (body.body ?? body)) as Record<string, unknown>
  const deal = (payload.deal ?? {}) as Record<string, unknown>
  const eventType = String(payload.event_type ?? '').trim().toLowerCase()
  const dealId = String(payload.deal_id ?? payload.dealKey ?? deal._key ?? '').trim()
  const tsRaw = payload.event_timestamp ?? payload.updatedAt ?? new Date().toISOString()
  const ts = new Date(String(tsRaw))

  if (!eventType || !dealId || isNaN(ts.getTime())) {
    return json({ ok: false, error: 'event_type, deal_id e event_timestamp são obrigatórios' }, 400)
  }

  const eventTs = ts.toISOString()
  const event: CrmEvent = {
    event_id: `${dealId}:${eventType}:${eventTs}`,
    event_type: eventType,
    event_ts: eventTs,
    email_norm: normEmail(payload.email) ?? normEmail((deal.contactEmails as string[] | undefined)?.[0]),
    payload: { ...payload, event_type: eventType, event_timestamp: eventTs, deal_id: dealId },
  }

  const sb = serviceClient()
  const { data: existing } = await sb.from('events').select('event_id').eq('event_id', event.event_id).maybeSingle()
  if (!existing) {
    const { error } = await sb.from('events').insert({
      event_id: event.event_id,
      event_type: event.event_type,
      event_ts: event.event_ts,
      event_date: saoPauloDate(ts),
      deal_id: dealId,
      email_norm: event.email_norm,
      payload: event.payload,
    })
    if (error && !/duplicate key/i.test(error.message)) return json({ ok: false, error: error.message }, 500)
  }

  const config = await loadConfig(sb)
  if (!config.enabled || !config.event_mapping[eventType] || configReady(config)) {
    return json({ ok: true, stored: !existing, msads: 'not_dispatched' })
  }

  const { data: sent } = await sb.from('msads_sent').select('status').eq('event_id', event.event_id).maybeSingle()
  if (sent?.status === 'success') return json({ ok: true, stored: !existing, msads: 'already_sent' })

  const [result] = await dispatchEvents(sb, config, [event])
  return json({ ok: true, stored: !existing, msads: result ?? null })
})
