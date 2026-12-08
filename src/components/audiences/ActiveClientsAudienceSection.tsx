import { useEffect, useState } from 'react'
import { Loader2, RefreshCw, Settings, Eye, UploadCloud, CheckCircle, XCircle, AlertTriangle, Plus, Trash2 } from 'lucide-react'

const SB_URL = import.meta.env.VITE_SUPABASE_URL as string
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const HEADERS = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }

interface Config {
  enabled: boolean
  access_token: string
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
  last_status: string | null
  last_error: string | null
  last_sync_at: string | null
  last_num_received: number | null
  last_num_invalid_entries: number | null
}
interface Coverage {
  active_clients: number
  cancelled_clients: number
  clients_without_identifier: number
  rows: number
  avg_rows_per_client: number
  pct: Record<'email' | 'phone' | 'name' | 'city' | 'state' | 'zip', number>
  sources: Record<string, number>
}
interface Run {
  id: number
  started_at: string
  finished_at: string | null
  trigger: string
  mode: string
  status: string
  active_clients: number | null
  contacts_rows: number | null
  coverage: Coverage | null
  accounts: Array<Record<string, unknown>> | null
  alert: string | null
  error: string | null
}
interface ClientRow {
  client_key: string
  status: string
  company: string | null
  city: string | null
  state: string | null
  won_at: string | null
  cancelled_at: string | null
  contacts_count: number
}

async function call<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T & { ok: boolean; error?: string }> {
  const res = await fetch(`${SB_URL}/functions/v1/meta-audience-sync`, {
    method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))
}
async function select<T>(path: string): Promise<T[]> {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: HEADERS })
  if (!res.ok) throw new Error(`Supabase ${res.status}`)
  return res.json()
}

const fmt = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
  : '—'

const STATUS: Record<string, { label: string; cls: string }> = {
  success: { label: 'Enviado', cls: 'bg-green-50 text-green-700' },
  partial: { label: 'Parcial', cls: 'bg-amber-50 text-amber-700' },
  blocked: { label: 'Bloqueado', cls: 'bg-red-50 text-red-700' },
  error: { label: 'Erro', cls: 'bg-red-50 text-red-700' },
  preview: { label: 'Prévia', cls: 'bg-gray-100 text-gray-600' },
  running: { label: 'Rodando', cls: 'bg-blue-50 text-blue-700' },
}

const SOURCE_LABEL: Record<string, string> = {
  deal_contacts: 'Contatos do negócio',
  deal_lead: 'Lead do negócio',
  crm_event: 'Outros eventos do CRM',
  lp_lead: 'Leads das LPs',
  enrichment: 'Enriquecimento',
}

export default function ActiveClientsAudienceSection() {
  const [config, setConfig] = useState<Config | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [clients, setClients] = useState<ClientRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [showConfig, setShowConfig] = useState(false)
  const [filter, setFilter] = useState<'active' | 'cancelled' | 'gaps'>('active')

  async function load() {
    setLoading(true)
    try {
      const [cfg, r, c] = await Promise.all([
        call<{ config: Config; accounts: Account[] }>({ action: 'get_config' }),
        select<Run>('meta_audience_runs?select=*&order=started_at.desc&limit=30'),
        select<ClientRow>('crm_clients?select=client_key,status,company,city,state,won_at,cancelled_at,contacts_count&order=won_at.desc&limit=2000'),
      ])
      if (cfg.ok) { setConfig(cfg.config); setAccounts(cfg.accounts) }
      setRuns(r)
      setClients(c)
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { load() }, [])

  async function act(action: 'preview' | 'sync') {
    setBusy(action)
    setNotice(null)
    const r = await call<{ status: string; note?: string; contacts_rows?: number; active_clients?: number }>({ action })
    setBusy(null)
    if (!r.ok) setNotice({ kind: 'err', text: r.error ?? 'Falhou' })
    else setNotice({ kind: 'ok', text: r.note ?? `${r.active_clients} clientes ativos, ${r.contacts_rows} contatos${r.status === 'success' ? ' enviados ao Meta' : ''}.` })
    await load()
  }

  const last = runs.find(r => r.coverage)
  const cov = last?.coverage
  const lastSync = runs.find(r => r.mode === 'sync' && r.status !== 'preview')

  const visible = clients.filter(c =>
    filter === 'active' ? c.status === 'active' : filter === 'cancelled' ? c.status === 'cancelled' : c.status === 'active' && (!c.city || c.contacts_count === 0))

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white border border-gray-100 rounded-2xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold text-gray-800">Público Clientes Ativos no Meta</h2>
          <p className="text-xs text-gray-500 mt-1">
            Lista diária dos clientes com contrato ativo no CRM, com e-mail, telefone, nome, cidade, UF e CEP em hash,
            enviada por Replace ao público <b>{config?.audience_name ?? '[AUTO] Clientes Ativos - CRM'}</b> em cada conta. O Marketing exclui esse público das campanhas de aquisição.
          </p>
          <div className="flex flex-wrap gap-2 mt-2 text-[11px]">
            <span className={`px-2 py-0.5 rounded-full ${config?.enabled && config.access_token ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'}`}>
              {!config?.access_token ? 'Sem token do Meta: só prévia' : config.enabled ? 'Sincronização ligada' : 'Sincronização desligada'}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Todo dia às 06:00</span>
            <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Último envio: {fmt(lastSync?.started_at ?? null)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => act('preview')} disabled={!!busy}
            className="flex items-center gap-1.5 text-xs border border-gray-200 px-3 py-2 rounded-lg hover:bg-gray-50 disabled:opacity-50">
            {busy === 'preview' ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />} Atualizar prévia
          </button>
          <button onClick={() => act('sync')} disabled={!!busy || !config?.access_token || !config.enabled}
            className="flex items-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-3 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50">
            {busy === 'sync' ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />} Sincronizar agora
          </button>
          <button onClick={() => setShowConfig(v => !v)} className="flex items-center gap-1.5 text-xs border border-gray-200 px-3 py-2 rounded-lg hover:bg-gray-50">
            <Settings size={13} /> Configurar
          </button>
          <button onClick={load} className="p-2 text-gray-400 hover:text-gray-600"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
        </div>
      </div>

      {notice && (
        <div className={`text-xs px-4 py-2.5 rounded-xl ${notice.kind === 'ok' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{notice.text}</div>
      )}

      {showConfig && config && <ConfigPanel config={config} accounts={accounts} onSaved={(c, a) => { setConfig(c); setAccounts(a); setNotice({ kind: 'ok', text: 'Configuração salva' }) }} />}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Kpi label="Clientes ativos" value={cov?.active_clients ?? 0} />
        <Kpi label="Linhas enviadas (contatos)" value={cov?.rows ?? 0} sub={cov ? `${cov.avg_rows_per_client} por cliente` : undefined} />
        <Kpi label="Cancelados (fora do público)" value={cov?.cancelled_clients ?? 0} />
        <Kpi label="Sem e-mail nem telefone" value={cov?.clients_without_identifier ?? 0} color={cov?.clients_without_identifier ? 'text-red-600' : 'text-gray-800'} />
        <Kpi label="Aceitos pelo Meta (último envio)" value={accounts.reduce((m, a) => Math.max(m, a.last_num_received ?? 0), 0)}
          sub={`${accounts.reduce((m, a) => Math.max(m, a.last_num_invalid_entries ?? 0), 0)} inválidos`} />
      </div>

      {cov && (
        <div className="grid md:grid-cols-2 gap-4">
          <Card title="Cobertura dos identificadores (% das linhas)">
            <div className="flex flex-col gap-2">
              {([['email', 'E-mail'], ['phone', 'Telefone'], ['name', 'Nome'], ['city', 'Cidade'], ['state', 'UF'], ['zip', 'CEP']] as const).map(([k, label]) => (
                <div key={k} className="flex items-center gap-3 text-xs">
                  <span className="w-20 text-gray-500">{label}</span>
                  <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div className={`h-full ${cov.pct[k] >= 90 ? 'bg-green-500' : cov.pct[k] >= 60 ? 'bg-amber-400' : 'bg-red-400'}`} style={{ width: `${cov.pct[k]}%` }} />
                  </div>
                  <span className="w-12 text-right text-gray-700">{cov.pct[k]}%</span>
                </div>
              ))}
              <p className="text-[11px] text-gray-400 mt-1">País (br) vai em todas as linhas. ID do cliente no CRM vai como EXTERN_ID.</p>
            </div>
          </Card>
          <Card title="De onde vieram os contatos">
            <div className="flex flex-col gap-1.5 text-xs">
              {Object.entries(cov.sources).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <div key={k} className="flex justify-between"><span className="text-gray-600">{SOURCE_LABEL[k] ?? k}</span><span className="text-gray-800 font-medium">{v}</span></div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <Card title="Contas de anúncios">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-gray-400 border-b border-gray-100">
            <th className="py-2 pr-3 font-medium">Conta</th><th className="py-2 pr-3 font-medium">Público</th><th className="py-2 pr-3 font-medium">Último envio</th>
            <th className="py-2 pr-3 font-medium">Recebidos</th><th className="py-2 pr-3 font-medium">Inválidos</th><th className="py-2 font-medium">Status</th>
          </tr></thead>
          <tbody>
            {accounts.map(a => (
              <tr key={a.ad_account_id} className="border-b border-gray-50">
                <td className="py-2 pr-3"><div className="text-gray-800">{a.name}</div><div className="text-gray-400">act_{a.ad_account_id}{!a.enabled && ' · desligada'}</div></td>
                <td className="py-2 pr-3 text-gray-600">{a.audience_id ?? 'Será criado no 1º envio'}</td>
                <td className="py-2 pr-3 text-gray-600">{fmt(a.last_sync_at)}</td>
                <td className="py-2 pr-3 text-gray-600">{a.last_num_received ?? '—'}</td>
                <td className="py-2 pr-3 text-gray-600">{a.last_num_invalid_entries ?? '—'}</td>
                <td className="py-2">
                  {a.last_status === 'success' ? <span className="flex items-center gap-1 text-green-700"><CheckCircle size={12} /> OK</span>
                    : a.last_status === 'error' ? <span className="flex items-start gap-1 text-red-600"><XCircle size={12} className="mt-0.5 shrink-0" /> {a.last_error}</span>
                      : <span className="text-gray-400">Aguardando</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Execuções">
        {runs.length === 0 ? <p className="text-xs text-gray-400">Nenhuma execução ainda.</p> : (
          <table className="w-full text-xs">
            <thead><tr className="text-left text-gray-400 border-b border-gray-100">
              <th className="py-2 pr-3 font-medium">Quando</th><th className="py-2 pr-3 font-medium">Origem</th><th className="py-2 pr-3 font-medium">Clientes</th>
              <th className="py-2 pr-3 font-medium">Linhas</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2 font-medium">Observação</th>
            </tr></thead>
            <tbody>
              {runs.map(r => (
                <tr key={r.id} className="border-b border-gray-50 align-top">
                  <td className="py-2 pr-3 text-gray-600 whitespace-nowrap">{fmt(r.started_at)}</td>
                  <td className="py-2 pr-3 text-gray-600">{r.trigger === 'cron' ? 'Automática' : 'Manual'}</td>
                  <td className="py-2 pr-3 text-gray-800">{r.active_clients ?? '—'}</td>
                  <td className="py-2 pr-3 text-gray-800">{r.contacts_rows ?? '—'}</td>
                  <td className="py-2 pr-3"><span className={`px-2 py-0.5 rounded-full ${STATUS[r.status]?.cls ?? 'bg-gray-100'}`}>{STATUS[r.status]?.label ?? r.status}</span></td>
                  <td className="py-2 text-gray-500">{r.error ?? r.alert ?? (r.accounts ? r.accounts.map(a => `${a.name}: ${a.num_received ?? a.error}`).join(' · ') : '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card title="Clientes do CRM">
        <div className="flex gap-1 mb-3 text-xs">
          {([['active', 'Ativos'], ['cancelled', 'Cancelados'], ['gaps', 'Com lacunas']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)} className={`px-3 py-1 rounded-lg ${filter === k ? 'bg-[#0D2F9F] text-white' : 'bg-gray-100 text-gray-600'}`}>{label}</button>
          ))}
          <span className="ml-auto text-gray-400 self-center">{visible.length} clientes</span>
        </div>
        {filter === 'cancelled' && visible.length === 0 && (
          <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mb-3 flex gap-2">
            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
            O CRM ainda não envia cancelamentos de contrato. Assim que mandar um dos eventos configurados ({config?.cancel_event_types.join(', ')}), o cliente sai do público no envio seguinte.
          </p>
        )}
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white"><tr className="text-left text-gray-400 border-b border-gray-100">
              <th className="py-2 pr-3 font-medium">Empresa</th><th className="py-2 pr-3 font-medium">Cidade / UF</th><th className="py-2 pr-3 font-medium">Ganho em</th>
              <th className="py-2 pr-3 font-medium">{filter === 'cancelled' ? 'Cancelado em' : 'Contatos'}</th><th className="py-2 font-medium">ID CRM</th>
            </tr></thead>
            <tbody>
              {visible.map(c => (
                <tr key={c.client_key} className="border-b border-gray-50">
                  <td className="py-1.5 pr-3 text-gray-800">{c.company ?? '—'}</td>
                  <td className="py-1.5 pr-3 text-gray-600">{[c.city, c.state].filter(Boolean).join(' / ') || <span className="text-amber-600">sem cidade</span>}</td>
                  <td className="py-1.5 pr-3 text-gray-600">{fmt(c.won_at)}</td>
                  <td className="py-1.5 pr-3 text-gray-600">{filter === 'cancelled' ? fmt(c.cancelled_at) : c.contacts_count}</td>
                  <td className="py-1.5 text-gray-400">{c.client_key}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function ConfigPanel({ config, accounts, onSaved }: { config: Config; accounts: Account[]; onSaved: (c: Config, a: Account[]) => void }) {
  const [form, setForm] = useState(config)
  const [accs, setAccs] = useState(accounts.map(a => ({ ad_account_id: a.ad_account_id, name: a.name, enabled: a.enabled })))
  const [removed, setRemoved] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = <K extends keyof Config>(k: K, v: Config[K]) => setForm(f => ({ ...f, [k]: v }))

  async function save() {
    setSaving(true); setError('')
    const r = await call<{ config: Config; accounts: Account[] }>({
      action: 'save_config', config: form, accounts: accs.filter(a => a.ad_account_id.trim()), remove_accounts: removed,
    })
    setSaving(false)
    if (r.ok) { setForm(r.config); onSaved(r.config, r.accounts) } else setError(r.error ?? 'Erro ao salvar')
  }

  const input = 'border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-200'
  return (
    <div className="bg-white border border-gray-100 rounded-2xl p-5 flex flex-col gap-4">
      <h3 className="text-sm font-semibold text-gray-800">Configuração</h3>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-xs text-gray-500">Token do usuário do sistema (ads_management)
          <input className={input} value={form.access_token ?? ''} onChange={e => set('access_token', e.target.value)} placeholder="Cole o token gerado na BM" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-500">Nome do público
          <input className={input} value={form.audience_name} onChange={e => set('audience_name', e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-500">Webhook de alerta (Slack ou outro que aceite {'{"text"}'})
          <input className={input} value={form.alert_webhook_url ?? ''} onChange={e => set('alert_webhook_url', e.target.value)} placeholder="https://hooks.slack.com/services/..." />
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-500">Eventos do CRM que indicam cancelamento (separados por vírgula)
          <input className={input} value={form.cancel_event_types.join(', ')} onChange={e => set('cancel_event_types', e.target.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))} />
        </label>
      </div>

      <div>
        <p className="text-xs font-medium text-gray-500 mb-2">Contas de anúncios</p>
        <div className="flex flex-col gap-2">
          {accs.map((a, i) => (
            <div key={i} className="flex gap-2 items-center">
              <input className={`${input} w-48`} value={a.ad_account_id} placeholder="ID da conta" onChange={e => setAccs(l => l.map((x, j) => j === i ? { ...x, ad_account_id: e.target.value } : x))} />
              <input className={`${input} flex-1`} value={a.name} placeholder="Nome" onChange={e => setAccs(l => l.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
              <label className="flex items-center gap-1 text-xs text-gray-600"><input type="checkbox" checked={a.enabled} onChange={e => setAccs(l => l.map((x, j) => j === i ? { ...x, enabled: e.target.checked } : x))} /> ativa</label>
              <button onClick={() => { if (accounts.some(x => x.ad_account_id === a.ad_account_id)) setRemoved(r => [...r, a.ad_account_id]); setAccs(l => l.filter((_, j) => j !== i)) }} className="p-1.5 text-gray-400 hover:text-red-500"><Trash2 size={13} /></button>
            </div>
          ))}
          <button onClick={() => setAccs(l => [...l, { ad_account_id: '', name: '', enabled: true }])} className="self-start flex items-center gap-1 text-xs text-blue-600 hover:underline"><Plus size={12} /> Adicionar conta (ex.: franquia)</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-5 text-xs text-gray-600">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.enabled} onChange={e => set('enabled', e.target.checked)} /> Sincronização ligada</label>
        <label className="flex items-center gap-2">Bloquear envio se a lista cair mais de
          <input type="number" min={1} max={100} value={form.max_drop_pct} onChange={e => set('max_drop_pct', Number(e.target.value))} className="w-16 border border-gray-200 rounded-lg px-2 py-1" /> %
        </label>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button onClick={save} disabled={saving} className="self-start flex items-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-4 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50">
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
