import { useEffect, useMemo, useState } from 'react'
import { CheckCircle, XCircle, Loader2, Play, PlugZap, Settings, RefreshCw, Plus, Trash2, RotateCcw } from 'lucide-react'
import { callMsads, fetchBingLeads, fetchMsadsSent, type BingLead, type MsadsConfig, type MsadsSent } from '../../api/msads'

const PERIODS = [7, 30, 90] as const

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

type Notice = { kind: 'ok' | 'err'; text: string } | null

export default function MsadsSection() {
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30)
  const [config, setConfig] = useState<MsadsConfig | null>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const [leads, setLeads] = useState<BingLead[]>([])
  const [sent, setSent] = useState<MsadsSent[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [showConfig, setShowConfig] = useState(false)

  async function load() {
    setLoading(true)
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    try {
      const [cfg, l, s] = await Promise.all([
        callMsads<{ config: MsadsConfig; missing: string | null }>({ action: 'get_config' }),
        fetchBingLeads(since),
        fetchMsadsSent(since),
      ])
      if (cfg.ok) { setConfig(cfg.config); setMissing(cfg.missing) }
      else setNotice({ kind: 'err', text: cfg.error ?? 'Erro ao carregar configuração' })
      setLeads(l)
      setSent(s)
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [days])

  async function run(label: string, body: Record<string, unknown>, success: (r: Record<string, unknown>) => string) {
    setBusy(label)
    setNotice(null)
    try {
      const r = await callMsads(body)
      setNotice(r.ok ? { kind: 'ok', text: success(r) } : { kind: 'err', text: r.error ?? 'Falhou' })
      if (r.ok) await load()
    } finally {
      setBusy(null)
    }
  }

  const sentByLead = useMemo(() => {
    const m = new Map<string, MsadsSent>()
    for (const s of sent) if (s.bing_lead_id && !m.has(s.bing_lead_id)) m.set(s.bing_lead_id, s)
    return m
  }, [sent])

  const stats = useMemo(() => ({
    leads: leads.length,
    withClick: leads.filter(l => l.msclkid).length,
    success: sent.filter(s => s.status === 'success').length,
    errors: sent.filter(s => s.status === 'error').length,
  }), [leads, sent])

  const ready = config?.enabled && !missing

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-gray-100 rounded-2xl p-5 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[240px]">
          <h2 className="text-base font-semibold text-gray-800">Microsoft Ads: conversões offline</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Leads do Bing chegam das Smart LPs. Quando o CRM marca o evento mapeado (ex.: MQL), a conversão vai para o Microsoft Ads com msclkid, e-mail e telefone.
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className={`px-2 py-0.5 rounded-full ${ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {ready ? 'Ativo' : config?.enabled ? 'Ligado, faltam credenciais' : 'Desligado'}
            </span>
            {config?.auto_dispatch && <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Envio automático a cada 15 min</span>}
            {config?.last_dispatched_at && <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Última rodada: {fmtDate(config.last_dispatched_at)}</span>}
          </div>
        </div>
        <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
          {PERIODS.map(p => (
            <button key={p} onClick={() => setDays(p)}
              className={`text-xs px-3 py-1.5 rounded-md ${days === p ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500'}`}>
              {p} dias
            </button>
          ))}
        </div>
        <button onClick={() => run('test', { action: 'test' }, r => String(r.message))} disabled={!!busy || !!missing}
          className="flex items-center gap-1.5 text-xs border border-gray-200 px-3 py-2 rounded-lg hover:bg-gray-50 disabled:opacity-50">
          {busy === 'test' ? <Loader2 size={13} className="animate-spin" /> : <PlugZap size={13} />} Testar conexão
        </button>
        <button onClick={() => run('auto', { action: 'auto', full: true }, r => r.skipped ? String(r.skipped) : `${r.checked} eventos verificados · ${r.success} enviados · ${r.error} erros`)}
          disabled={!!busy || !ready}
          className="flex items-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-3 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50">
          {busy === 'auto' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Enviar pendentes agora
        </button>
        <button onClick={() => setShowConfig(v => !v)}
          className="flex items-center gap-1.5 text-xs border border-gray-200 px-3 py-2 rounded-lg hover:bg-gray-50">
          <Settings size={13} /> Configurar
        </button>
        <button onClick={load} title="Recarregar" className="p-2 text-gray-400 hover:text-gray-600">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {notice && (
        <div className={`flex items-center gap-2 text-sm px-4 py-3 rounded-xl border ${notice.kind === 'ok' ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-red-50 border-red-100 text-red-700'}`}>
          {notice.kind === 'ok' ? <CheckCircle size={15} /> : <XCircle size={15} />} {notice.text}
        </div>
      )}

      {(showConfig || (config && !ready && !loading)) && config && (
        <ConfigPanel config={config} missing={missing} onSaved={(c, m) => { setConfig(c); setMissing(m); setNotice({ kind: 'ok', text: 'Configuração salva' }) }} />
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Kpi label="Leads do Bing" value={stats.leads} />
        <Kpi label="Com msclkid" value={stats.withClick} sub={stats.leads ? `${Math.round((stats.withClick / stats.leads) * 100)}% dos leads` : undefined} />
        <Kpi label="Conversões enviadas" value={stats.success} color="text-emerald-600" />
        <Kpi label="Envios com erro" value={stats.errors} color={stats.errors ? 'text-red-600' : 'text-gray-800'} />
      </div>

      <Card title={`Envios ao Microsoft Ads (${sent.length})`}>
        {sent.length === 0 ? <Empty loading={loading} text="Nenhuma conversão enviada no período." /> : (
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-400 border-b border-gray-100">
              <th className="py-2 pr-3 font-medium">Evento no CRM</th><th className="pr-3 font-medium">Conversão</th>
              <th className="pr-3 font-medium">E-mail</th><th className="pr-3 font-medium">Correspondência</th>
              <th className="pr-3 font-medium">Status</th><th className="pr-3 font-medium">Enviado</th><th />
            </tr></thead>
            <tbody>
              {sent.map(s => (
                <tr key={s.event_id} className="border-b border-gray-50 align-top">
                  <td className="py-2 pr-3 text-gray-600">{s.event_type} · {fmtDate(s.event_ts)}</td>
                  <td className="pr-3 text-gray-700">{s.conversion_name}</td>
                  <td className="pr-3 text-gray-600">{s.email_norm ?? '—'}</td>
                  <td className="pr-3"><div className="flex flex-wrap gap-1">{s.match_keys.map(k => <span key={k} className="bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded">{k}</span>)}</div></td>
                  <td className="pr-3">
                    {s.status === 'success'
                      ? <span className="text-emerald-600">Enviado</span>
                      : <span className="text-red-600" title={s.error ?? ''}>Erro{s.attempts > 1 ? ` (${s.attempts}x)` : ''}: {s.error?.slice(0, 80)}</span>}
                  </td>
                  <td className="pr-3 text-gray-500 whitespace-nowrap">{fmtDate(s.sent_at)}</td>
                  <td>
                    <button onClick={() => run(s.event_id, { action: 'send', event_id: s.event_id, force: true }, () => 'Reenviado')}
                      disabled={!!busy || !ready} title="Reenviar"
                      className="p-1 text-gray-400 hover:text-blue-600 disabled:opacity-40">
                      {busy === s.event_id ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title={`Leads do Bing recebidos das Smart LPs (${leads.length})`}>
        {leads.length === 0 ? <Empty loading={loading} text="Nenhum lead do Bing no período." /> : (
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-400 border-b border-gray-100">
              <th className="py-2 pr-3 font-medium">Data</th><th className="pr-3 font-medium">Lead</th>
              <th className="pr-3 font-medium">Faturamento</th><th className="pr-3 font-medium">Campanha</th>
              <th className="pr-3 font-medium">msclkid</th><th className="pr-3 font-medium">Conversão</th>
            </tr></thead>
            <tbody>
              {leads.map(l => {
                const s = sentByLead.get(l.id)
                return (
                  <tr key={l.id} className="border-b border-gray-50 align-top">
                    <td className="py-2 pr-3 text-gray-500 whitespace-nowrap">{fmtDate(l.lead_at)}</td>
                    <td className="pr-3">
                      <div className="text-gray-800">{l.name ?? '—'}{l.company ? ` · ${l.company}` : ''}</div>
                      <div className="text-gray-400">{l.email ?? ''} {l.phone ?? ''}</div>
                    </td>
                    <td className="pr-3 text-gray-600">{l.revenue ?? '—'}</td>
                    <td className="pr-3 text-gray-600">
                      <div>{l.utm_campaign ?? '—'}</div>
                      <div className="text-gray-400">{[l.utm_source, l.utm_medium, l.utm_term].filter(Boolean).join(' / ')}</div>
                    </td>
                    <td className="pr-3 font-mono text-gray-500">{l.msclkid ? `${l.msclkid.slice(0, 10)}…` : '—'}</td>
                    <td className="pr-3">
                      {!s ? <span className="text-gray-400">Aguardando CRM</span>
                        : s.status === 'success' ? <span className="text-emerald-600">{s.conversion_name} enviado</span>
                        : <span className="text-red-600" title={s.error ?? ''}>{s.conversion_name}: erro</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function ConfigPanel({ config, missing, onSaved }: {
  config: MsadsConfig
  missing: string | null
  onSaved: (c: MsadsConfig, missing: string | null) => void
}) {
  const [form, setForm] = useState<MsadsConfig>(config)
  const [mapping, setMapping] = useState<Array<[string, string]>>(Object.entries(config.event_mapping))
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const redirectUri = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/msads-oauth`

  const set = <K extends keyof MsadsConfig>(k: K, v: MsadsConfig[K]) => setForm(f => ({ ...f, [k]: v }))

  async function save() {
    setSaving(true)
    setError('')
    const r = await callMsads<{ config: MsadsConfig; missing: string | null }>({
      action: 'save_config',
      config: { ...form, event_mapping: Object.fromEntries(mapping.filter(([k, v]) => k.trim() && v.trim())) },
    })
    setSaving(false)
    if (r.ok) { setForm(r.config); setMapping(Object.entries(r.config.event_mapping)); onSaved(r.config, r.missing) }
    else setError(r.error ?? 'Erro ao salvar')
    return r.ok
  }

  async function connect() {
    setConnecting(true)
    if (await save()) {
      const r = await callMsads<{ url: string }>({ action: 'oauth_start', return_url: window.location.href })
      if (r.ok) { window.location.href = r.url; return }
      setError(r.error ?? 'Erro ao iniciar conexão')
    }
    setConnecting(false)
  }

  const field = (label: string, k: 'customer_id' | 'account_id' | 'client_id' | 'developer_token' | 'client_secret' | 'refresh_token', hint?: string) => (
    <label className="flex flex-col gap-1 text-xs text-gray-500">
      {label}
      <input value={(form[k] as string | null) ?? ''} onChange={e => set(k, e.target.value)} placeholder={hint}
        className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-200" />
    </label>
  )

  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-800">Configuração</h3>
        {missing && <span className="text-xs text-amber-700">{missing}</span>}
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        {field('Customer ID (conta gerente)', 'customer_id')}
        {field('Account ID (conta de anúncios)', 'account_id')}
        {field('Developer token', 'developer_token', 'Deixe como está para manter')}
        {field('Client ID (app Azure)', 'client_id')}
        {field('Client secret', 'client_secret', 'Deixe como está para manter')}
        {field('Refresh token', 'refresh_token', 'Preenchido ao conectar a conta')}
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-blue-50/60 border border-blue-100 rounded-xl px-4 py-3">
        <button onClick={connect} disabled={connecting || !form.client_id}
          className="flex items-center gap-1.5 text-xs bg-white border border-blue-200 text-blue-800 px-3 py-1.5 rounded-lg hover:bg-blue-50 disabled:opacity-50">
          {connecting ? <Loader2 size={12} className="animate-spin" /> : <PlugZap size={12} />}
          {form.refresh_token ? 'Reconectar conta Microsoft' : 'Conectar conta Microsoft'}
        </button>
        <p className="text-[11px] text-gray-500 flex-1 min-w-[240px]">
          Gera o refresh token com o login da Microsoft. No app do Azure, cadastre esta URL de redirecionamento:{' '}
          <code className="bg-white border border-gray-200 rounded px-1 select-all">{redirectUri}</code>
        </p>
      </div>

      <div>
        <p className="text-xs font-medium text-gray-500 mb-2">Evento do CRM → nome da meta de conversão offline no Microsoft Ads</p>
        <div className="flex flex-col gap-2">
          {mapping.map(([k, v], i) => (
            <div key={i} className="flex gap-2 items-center">
              <input value={k} onChange={e => setMapping(m => m.map((row, j) => j === i ? [e.target.value, row[1]] : row))}
                placeholder="mql" className="w-40 border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
              <span className="text-gray-300">→</span>
              <input value={v} onChange={e => setMapping(m => m.map((row, j) => j === i ? [row[0], e.target.value] : row))}
                placeholder="MQL" className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
              <button onClick={() => setMapping(m => m.filter((_, j) => j !== i))} className="p-1.5 text-gray-400 hover:text-red-500"><Trash2 size={13} /></button>
            </div>
          ))}
          <button onClick={() => setMapping(m => [...m, ['', '']])} className="self-start flex items-center gap-1 text-xs text-blue-600 hover:underline">
            <Plus size={12} /> Adicionar evento
          </button>
          <p className="text-[11px] text-gray-400">Eventos disponíveis no CRM: mql, not_mql, sql, opportunity, meeting_completed, deal_won, deal_lost. Em deal_won o valor enviado é o MRR do negócio.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-5 text-xs text-gray-600">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.enabled} onChange={e => set('enabled', e.target.checked)} /> Integração ligada</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.auto_dispatch} onChange={e => set('auto_dispatch', e.target.checked)} /> Reprocessar a cada 15 min</label>
        <label className="flex items-center gap-2">Olhar eventos dos últimos
          <input type="number" min={1} max={90} value={form.lookback_days} onChange={e => set('lookback_days', Number(e.target.value))}
            className="w-16 border border-gray-200 rounded-lg px-2 py-1" /> dias
        </label>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={save} disabled={saving}
        className="self-start flex items-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-4 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50">
        {saving && <Loader2 size={12} className="animate-spin" />} Salvar configuração
      </button>
    </div>
  )
}

function Kpi({ label, value, sub, color = 'text-gray-800' }: { label: string; value: number; sub?: string; color?: string }) {
  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-4">
      <p className="text-xs text-gray-400">{label}</p>
      <p className={`text-2xl font-semibold mt-1 ${color}`}>{value.toLocaleString('pt-BR')}</p>
      {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
    </div>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-5">
      <h3 className="text-sm font-semibold text-gray-800 mb-3">{title}</h3>
      <div className="overflow-x-auto">{children}</div>
    </div>
  )
}

function Empty({ loading, text }: { loading: boolean; text: string }) {
  return loading
    ? <div className="flex items-center gap-2 text-sm text-gray-400 py-4"><Loader2 size={14} className="animate-spin" /> Carregando...</div>
    : <p className="text-xs text-gray-400 py-4">{text}</p>
}
