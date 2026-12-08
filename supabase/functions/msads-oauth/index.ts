/**
 * Microsoft Ads — retorno do login OAuth ("Conectar conta Microsoft" no dash).
 * GET /functions/v1/msads-oauth?code=…&state=…
 * Troca o code por refresh token, grava em msads_config e volta para o dash.
 */
import { serviceClient, loadConfig, MSADS_SCOPE, msadsRedirectUri } from '../_shared/msads.ts'

const STATE_TTL_MS = 15 * 60 * 1000

function page(title: string, msg: string, back: string | null, status = 200): Response {
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  const link = back ? `<p><a href="${esc(back)}">Voltar para o dash</a></p>` : ''
  const redirect = back && status === 200 ? `<meta http-equiv="refresh" content="2;url=${esc(back)}">` : ''
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">${redirect}<title>${esc(title)}</title></head>` +
    `<body style="font-family:system-ui;max-width:520px;margin:80px auto;color:#1f2937"><h2>${esc(title)}</h2><p>${esc(msg)}</p>${link}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const sb = serviceClient()
  const config = await loadConfig(sb) as Awaited<ReturnType<typeof loadConfig>> & {
    oauth_state: string | null; oauth_state_at: string | null; oauth_return_url: string | null
  }
  const back = config.oauth_return_url

  const err = url.searchParams.get('error_description') ?? url.searchParams.get('error')
  if (err) return page('Conexão não concluída', `A Microsoft respondeu: ${err}`, back, 400)

  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const fresh = config.oauth_state_at && Date.now() - new Date(config.oauth_state_at).getTime() < STATE_TTL_MS
  if (!code || !state || !config.oauth_state || state !== config.oauth_state || !fresh) {
    return page('Link expirado', 'Volte ao dash e clique em "Conectar conta Microsoft" de novo.', back, 400)
  }
  if (!config.client_id) return page('Falta o Client ID', 'Salve o Client ID no dash antes de conectar.', back, 400)

  const form = new URLSearchParams({
    client_id: config.client_id,
    grant_type: 'authorization_code',
    code,
    redirect_uri: msadsRedirectUri(),
    scope: MSADS_SCOPE,
  })
  if (config.client_secret) form.set('client_secret', config.client_secret)

  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const data = await res.json() as Record<string, string>
  if (!data.refresh_token) {
    await sb.from('msads_config').update({ oauth_state: null }).eq('id', 1)
    return page('Conexão não concluída', `Microsoft: ${data.error_description ?? data.error ?? res.status}`, back, 400)
  }

  await sb.from('msads_config').update({
    refresh_token: data.refresh_token,
    oauth_state: null,
    oauth_state_at: null,
    updated_at: new Date().toISOString(),
  }).eq('id', 1)

  return page('Conta Microsoft conectada', 'O dash já pode enviar as conversões. Voltando…', back)
})
