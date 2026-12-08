import { useState } from 'react'
import { RefreshCw, LogOut, Clock, AlertCircle, Loader2, Trash2, Users } from 'lucide-react'
import type { Config } from './types/greatpages'
import { useDashboard } from './hooks/useDashboard'
import ConfigScreen from './components/ConfigScreen'
import MultiUserLoginScreen from './components/MultiUserLoginScreen'
import MetricCard from './components/MetricCard'
import PageRow from './components/PageRow'
import SummaryChart from './components/SummaryChart'
import CampaignsSection from './components/campaigns/CampaignsSection'
import ConversionsSection from './components/conversions/ConversionsSection'
import LeadCentricSection from './components/conversions/LeadCentricSection'
import LeadsSection from './components/leads/LeadsSection'
import BackfillSection from './components/backfill/BackfillSection'
import AudiencesSection from './components/audiences/AudiencesSection'
import CapiSection from './components/capi/CapiSection'
import MsadsSection from './components/msads/MsadsSection'
import ActiveClientsAudienceSection from './components/audiences/ActiveClientsAudienceSection'
import TestsSection from './components/tests/TestsSection'
import UserManagementPanel from './components/admin/UserManagementPanel'
import ViewSelector from './components/views/ViewSelector'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { clearAllCache } from './api/cache'

const STORAGE_KEY = 'gp_config'

const ENV_CONFIG: Config | null =
  import.meta.env.VITE_GP_TOKEN
    ? {
        token: import.meta.env.VITE_GP_TOKEN as string,
        id_usuario: import.meta.env.VITE_GP_USER_ID as string,
        id_projeto: import.meta.env.VITE_GP_PROJECT_ID as string,
        cacheTtlMinutes: 10,
      }
    : null

type Tab = 'overview' | 'campaigns' | 'conversions' | 'cohort' | 'leads' | 'backfill' | 'audiences' | 'capi' | 'msads' | 'clientsaud' | 'tests' | 'admin'

function loadConfig(): Config | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function AppInner() {
  const { user, loading: authLoading, firstAccess, logout } = useAuth()
  const [localConfig, setLocalConfig] = useState<Config | null>(loadConfig)
  const config = ENV_CONFIG ?? localConfig
  const [activeTab, setActiveTab] = useState<Tab>('conversions')

  const { pages, loading, error, cacheAgeSeconds, lastRefreshed, refresh } = useDashboard(
    config && user ? config : null,
  )

  const hideHeader = localStorage.getItem('__h') === '1'

  function handleFirstSetup(c: Config) {
    clearAllCache()
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c))
    setLocalConfig(c)
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 size={28} className="animate-spin text-blue-400" />
      </div>
    )
  }

  if (!user) {
    if (firstAccess || import.meta.env.VITE_SUPABASE_URL) {
      return <MultiUserLoginScreen />
    }
    // Fallback: no Supabase configured, show config screen
    if (!localConfig) {
      return <ConfigScreen existingConfig={null} onSave={(c, _hash) => handleFirstSetup(c)} />
    }
    return <MultiUserLoginScreen />
  }

  // Aggregate totals
  const totals = pages.reduce(
    (acc, p) => ({
      visitas: acc.visitas + p.summary.visitas.total,
      visitas7d: acc.visitas7d + p.summary.visitas['7_dias'],
      conversoes: acc.conversoes + p.summary.conversoes.total,
      conversoes7d: acc.conversoes7d + p.summary.conversoes['7_dias'],
      leads: acc.leads + (p.leads?.retorno?.quantidade ?? 0),
    }),
    { visitas: 0, visitas7d: 0, conversoes: 0, conversoes7d: 0, leads: 0 },
  )

  const taxaGeral =
    totals.visitas > 0 ? ((totals.conversoes / totals.visitas) * 100).toFixed(1) : '0.0'

  const cacheLabel =
    cacheAgeSeconds !== null
      ? cacheAgeSeconds < 60
        ? `Cache: ${cacheAgeSeconds}s atrás`
        : `Cache: ${Math.floor(cacheAgeSeconds / 60)}min atrás`
      : null

  const loadingLeads = pages.some((p) => p.loadingLeads)

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-100 sticky top-0 z-10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {!hideHeader && <img src="/berry-logo.png" alt="Berry" className="h-8 w-auto object-contain" />}
            {!hideHeader && <span className="text-[10px] text-gray-400 font-medium tracking-wide">Controle Geral Performance Berry - Consultoria</span>}
          </div>

          <div className="flex items-center gap-2">
            {cacheLabel && (
              <span className="hidden sm:flex items-center gap-1 text-xs text-gray-400 bg-gray-100 px-2.5 py-1 rounded-full">
                <Clock size={11} /> {cacheLabel}
              </span>
            )}
            {lastRefreshed && (
              <span className="hidden md:flex items-center gap-1 text-xs text-gray-400">
                Atualizado: {lastRefreshed.toLocaleTimeString('pt-BR')}
              </span>
            )}
            {user && (
              <span className="hidden sm:flex items-center gap-1 text-xs text-gray-400 bg-gray-100 px-2.5 py-1 rounded-full">
                {user.display_name || user.username}
              </span>
            )}
            <ViewSelector />
            <button
              onClick={() => { clearAllCache(); window.location.reload() }}
              className="flex items-center gap-1.5 text-sm text-gray-400 hover:text-red-500 hover:bg-red-50 px-3 py-1.5 rounded-lg transition-colors"
              title="Limpar cache"
            >
              <Trash2 size={14} />
              <span className="hidden sm:inline">Limpar cache</span>
            </button>
            <button
              onClick={refresh}
              disabled={loading}
              className="flex items-center gap-1.5 text-sm text-[#0D2F9F] hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            <button
              onClick={logout}
              className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
              title="Sair"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>

        {/* Tab bar */}
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex gap-1 border-t border-gray-100 overflow-x-auto">
          <TabButton active={activeTab === 'conversions'} onClick={() => setActiveTab('conversions')}>
            Conversões
          </TabButton>
          <TabButton active={activeTab === 'cohort'} onClick={() => setActiveTab('cohort')}>
            Coorte de Leads
          </TabButton>
          <TabButton active={activeTab === 'tests'} onClick={() => setActiveTab('tests')}>
            Testes
          </TabButton>
          {pages.length > 0 && (
            <>
              <TabButton active={activeTab === 'leads'} onClick={() => setActiveTab('leads')}>
                Leads do Dia
              </TabButton>
              <TabButton active={activeTab === 'overview'} onClick={() => setActiveTab('overview')}>
                Visão Geral
              </TabButton>
              <TabButton
                active={activeTab === 'campaigns'}
                onClick={() => setActiveTab('campaigns')}
                loading={loadingLeads}
              >
                Origem &amp; Campanhas
              </TabButton>
            </>
          )}
          <TabButton active={activeTab === 'backfill'} onClick={() => setActiveTab('backfill')}>
            Backfill CRM
          </TabButton>
          <TabButton active={activeTab === 'audiences'} onClick={() => setActiveTab('audiences')}>
            Audiências Meta
          </TabButton>
          <TabButton active={activeTab === 'capi'} onClick={() => setActiveTab('capi')}>
            CAPI Meta
          </TabButton>
          <TabButton active={activeTab === 'msads'} onClick={() => setActiveTab('msads')}>
            Microsoft Ads
          </TabButton>
          <TabButton active={activeTab === 'clientsaud'} onClick={() => setActiveTab('clientsaud')}>
            Público Clientes
          </TabButton>
          {user?.role === 'admin' && (
            <TabButton active={activeTab === 'admin'} onClick={() => setActiveTab('admin')}>
              <span className="flex items-center gap-1">
                <Users size={12} /> Admin
              </span>
            </TabButton>
          )}
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">
        {error && (
          <div className="flex items-center gap-3 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">
            <AlertCircle size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && pages.length === 0 && activeTab !== 'conversions' && activeTab !== 'msads' && activeTab !== 'clientsaud' && (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-gray-400">
            <Loader2 size={32} className="animate-spin text-blue-400" />
            <span>Carregando dados das páginas...</span>
          </div>
        )}

        {activeTab === 'conversions' && <ConversionsSection pages={pages} />}
        {activeTab === 'cohort' && <LeadCentricSection pages={pages} />}
        {activeTab === 'backfill' && <BackfillSection pages={pages} />}
        {activeTab === 'audiences' && <AudiencesSection pages={pages} />}
        {activeTab === 'capi' && <CapiSection pages={pages} />}
        {activeTab === 'msads' && <MsadsSection />}
        {activeTab === 'clientsaud' && <ActiveClientsAudienceSection />}
        {activeTab === 'tests' && <TestsSection />}
        {activeTab === 'admin' && user?.role === 'admin' && (
          <div className="bg-white border border-gray-100 rounded-2xl p-6">
            <UserManagementPanel />
          </div>
        )}

        {pages.length > 0 && (
          <>
            {activeTab === 'overview' && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <MetricCard
                    label="Visitas totais"
                    value={totals.visitas.toLocaleString('pt-BR')}
                    sub={`${totals.visitas7d.toLocaleString('pt-BR')} nos últimos 7 dias`}
                    color="text-[#0D2F9F]"
                  />
                  <MetricCard
                    label="Conversões"
                    value={totals.conversoes.toLocaleString('pt-BR')}
                    sub={`${totals.conversoes7d.toLocaleString('pt-BR')} nos últimos 7 dias`}
                    color="text-emerald-600"
                  />
                  <MetricCard
                    label="Taxa de conversão"
                    value={`${taxaGeral}%`}
                    sub="Total acumulado"
                    color="text-orange-500"
                  />
                  <MetricCard
                    label="Leads gerados"
                    value={totals.leads.toLocaleString('pt-BR')}
                    sub={`em ${pages.length} páginas`}
                    color="text-purple-600"
                  />
                </div>
                <SummaryChart pages={pages} />
                <div>
                  <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">
                    Páginas ({pages.length})
                  </h2>
                  <div className="flex flex-col gap-3">
                    {pages.map((p) => (
                      <PageRow key={p.summary.id} data={p} />
                    ))}
                  </div>
                </div>
              </>
            )}

            {activeTab === 'leads' && <LeadsSection pages={pages} />}

            {activeTab === 'campaigns' && (
              <>
                {loadingLeads && (
                  <div className="flex items-center gap-2 text-sm text-gray-400 bg-amber-50 border border-amber-100 px-4 py-3 rounded-xl">
                    <Loader2 size={14} className="animate-spin text-amber-500 shrink-0" />
                    Carregando leads de algumas páginas... os dados abaixo podem estar incompletos.
                  </div>
                )}
                <CampaignsSection pages={pages} />
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppInner />
    </AuthProvider>
  )
}

function TabButton({
  active,
  onClick,
  children,
  loading,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  loading?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-4 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
        active
          ? 'border-[#0D2F9F] text-[#0D2F9F]'
          : 'border-transparent text-gray-500 hover:text-gray-700'
      }`}
    >
      {children}
      {loading && <Loader2 size={11} className="animate-spin text-gray-400" />}
    </button>
  )
}
