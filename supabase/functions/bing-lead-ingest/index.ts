/**
 * Recebe leads das Smart LPs (send-lead do financial-c-berry) e guarda os que vieram do Bing.
 * POST /functions/v1/bing-lead-ingest  — header x-ingest-secret: MSADS_INGEST_SECRET
 */
import {
  CORS_HEADERS, json, serviceClient, secretMatches,
  normEmail, normPhoneE164, validMsclkid, msclkidFromUrl, isBingSource,
} from '../_shared/msads.ts'

const s = (v: unknown): string | null => {
  const t = v === null || v === undefined ? '' : String(v).trim()
  return t ? t : null
}

function parseLeadAt(v: unknown): string | null {
  const t = s(v)
  if (!t) return null
  // date_conversion chega como "YYYY-MM-DD HH:mm:ss" no horário de Brasília.
  const local = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/)
  const d = new Date(local ? `${local[1]}T${local[2]}-03:00` : t)
  return isNaN(d.getTime()) ? null : d.toISOString()
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)
  if (!secretMatches(req, 'MSADS_INGEST_SECRET', 'x-ingest-secret')) return json({ ok: false, error: 'Não autorizado' }, 401)

  let b: Record<string, unknown>
  try { b = await req.json() } catch { return json({ ok: false, error: 'JSON inválido' }, 400) }

  const msclkid = validMsclkid(b.msclkid) ?? msclkidFromUrl(b.url)
  if (!msclkid && !isBingSource(b.utmSource, b.utm_source, b.referer)) {
    return json({ ok: true, stored: false, reason: 'not_bing' })
  }

  const row = {
    id_formulario: s(b.id_formulario),
    updated_at: new Date().toISOString(),
    lead_at: parseLeadAt(b.date_conversion) ?? new Date().toISOString(),
    msclkid,
    email: s(b.email),
    email_norm: normEmail(b.email),
    phone: s(b.phone),
    phone_e164: normPhoneE164(b.phone),
    name: s(b.name),
    company: s(b.company),
    segment: s(b.segment),
    revenue: s(b.revenue),
    challenge: s(b.challenge),
    employees_band: s(b.employeesBand),
    product: s(b.product),
    pagina: s(b.pagina),
    origin: s(b.origin),
    variation_slug: s(b.variation_slug),
    url: s(b.url),
    referer: s(b.referer),
    ip: s(b.ip),
    user_agent: s(b.user_agent),
    os: s(b.os),
    country: s(b.country),
    state: s(b.state),
    city: s(b.city),
    utm_source: s(b.utmSource ?? b.utm_source),
    utm_medium: s(b.utmMedium ?? b.utm_medium),
    utm_campaign: s(b.utmCampaign ?? b.utm_campaign),
    utm_content: s(b.utmContent ?? b.utm_content),
    utm_term: s(b.utmTerm ?? b.utm_term),
    gclid: s(b.gclid),
    fbclid: s(b.fbclid),
    raw: b,
  }

  const sb = serviceClient()
  const { data, error } = row.id_formulario
    ? await sb.from('bing_leads').upsert(row, { onConflict: 'id_formulario' }).select('id').single()
    : await sb.from('bing_leads').insert(row).select('id').single()

  if (error) return json({ ok: false, error: error.message }, 500)
  return json({ ok: true, stored: true, id: data.id })
})
