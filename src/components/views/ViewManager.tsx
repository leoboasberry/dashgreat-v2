import { useState, useEffect } from 'react'
import { X, Save, Trash2, Play, Loader2, Globe, Lock, RefreshCw } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { listViews, saveView, updateView, deleteView, applyView, DashboardView } from '../../api/views'

interface Props {
  onClose: () => void
}

export default function ViewManager({ onClose }: Props) {
  const { user } = useAuth()
  const [views, setViews] = useState<DashboardView[]>([])
  const [loading, setLoading] = useState(true)
  const [saveName, setSaveName] = useState('')
  const [saveShared, setSaveShared] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [applying, setApplying] = useState<string | null>(null)
  const [updating, setUpdating] = useState<string | null>(null)

  async function load() {
    if (!user) return
    setLoading(true)
    try {
      const data = await listViews(user.id)
      setViews(data)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!user || !saveName.trim()) return
    setSaveError('')
    setSaving(true)
    try {
      await saveView(saveName.trim(), user.id, saveShared && user.role === 'admin')
      setSaveName('')
      load()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(v: DashboardView) {
    await deleteView(v.id)
    load()
  }

  async function handleUpdate(v: DashboardView) {
    setUpdating(v.id)
    try {
      await updateView(v.id)
      load()
    } finally {
      setUpdating(null)
    }
  }

  function handleApply(v: DashboardView) {
    setApplying(v.id)
    applyView(v)
  }

  const isOwner = (v: DashboardView) => !v.owner_id || v.owner_id === user?.id
  const canDelete = (v: DashboardView) => isOwner(v) && user?.role === 'admin' || v.owner_id === user?.id

  return (
    <div className="fixed inset-0 bg-black/30 flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col gap-0 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h2 className="text-sm font-semibold text-gray-800">Visões salvas</h2>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600 rounded">
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 border-b border-gray-100">
          <form onSubmit={handleSave} className="flex flex-col gap-2">
            <p className="text-xs font-medium text-gray-500 mb-1">Salvar visão atual</p>
            <input
              value={saveName}
              onChange={e => setSaveName(e.target.value)}
              placeholder="Nome da visão..."
              required
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            {user?.role === 'admin' && (
              <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveShared}
                  onChange={e => setSaveShared(e.target.checked)}
                  className="rounded"
                />
                Compartilhar com todos (visão global)
              </label>
            )}
            {saveError && <p className="text-xs text-red-600">{saveError}</p>}
            <button
              type="submit"
              disabled={saving || !saveName.trim()}
              className="flex items-center justify-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-4 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              <Save size={12} />
              {saving ? 'Salvando...' : 'Salvar visão atual'}
            </button>
          </form>
        </div>

        <div className="px-5 py-4 flex flex-col gap-2 max-h-64 overflow-y-auto">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-gray-400 py-2">
              <Loader2 size={14} className="animate-spin" /> Carregando...
            </div>
          ) : views.length === 0 ? (
            <p className="text-xs text-gray-400 py-2">Nenhuma visão salva ainda.</p>
          ) : (
            views.map(v => (
              <div key={v.id} className="flex items-center gap-2 bg-gray-50 rounded-xl px-3 py-2.5">
                {v.owner_id === null ? (
                  <Globe size={13} className="text-blue-500 shrink-0" />
                ) : (
                  <Lock size={13} className="text-gray-300 shrink-0" />
                )}
                <span className="text-sm flex-1 truncate text-gray-700">{v.name}</span>
                {isOwner(v) && (
                  <button
                    onClick={() => handleUpdate(v)}
                    disabled={updating === v.id}
                    title="Salvar filtros atuais nesta visão"
                    className="p-1.5 text-blue-500 hover:bg-blue-50 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {updating === v.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  </button>
                )}
                <button
                  onClick={() => handleApply(v)}
                  disabled={applying === v.id}
                  title="Aplicar visão"
                  className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors disabled:opacity-50"
                >
                  {applying === v.id ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                </button>
                {canDelete(v) && (
                  <button
                    onClick={() => handleDelete(v)}
                    title="Excluir"
                    className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
