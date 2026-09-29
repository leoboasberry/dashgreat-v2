import { useState, useEffect } from 'react'
import { UserPlus, Power, Key, Loader2 } from 'lucide-react'
import {
  DashboardUser,
  listUsers,
  createUser,
  updateUserPassword,
  toggleUserActive,
} from '../../api/auth'

export default function UserManagementPanel() {
  const [users, setUsers] = useState<DashboardUser[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState({ username: '', display_name: '', email: '', password: '', role: 'viewer' as 'admin' | 'viewer' })
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)
  const [pwForm, setPwForm] = useState<{ userId: string; value: string } | null>(null)
  const [pwError, setPwError] = useState('')
  const [pwSaving, setPwSaving] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const data = await listUsers()
      setUsers(data)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    setCreateError('')
    if (createForm.password.length < 6) {
      setCreateError('Senha deve ter ao menos 6 caracteres')
      return
    }
    setCreating(true)
    try {
      await createUser({ ...createForm })
      setShowCreate(false)
      setCreateForm({ username: '', display_name: '', email: '', password: '', role: 'viewer' })
      load()
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Erro ao criar')
    } finally {
      setCreating(false)
    }
  }

  async function handleToggle(u: DashboardUser) {
    await toggleUserActive(u.id, !u.is_active)
    load()
  }

  async function handlePwSave(e: React.FormEvent) {
    e.preventDefault()
    if (!pwForm) return
    setPwError('')
    if (pwForm.value.length < 6) {
      setPwError('Senha deve ter ao menos 6 caracteres')
      return
    }
    setPwSaving(true)
    try {
      await updateUserPassword(pwForm.userId, pwForm.value)
      setPwForm(null)
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setPwSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-700">Usuários</h2>
        <button
          onClick={() => setShowCreate(!showCreate)}
          className="flex items-center gap-1.5 text-xs bg-[#0D2F9F] text-white px-3 py-1.5 rounded-lg hover:bg-blue-800 transition-colors"
        >
          <UserPlus size={13} /> Novo usuário
        </button>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="border border-gray-100 bg-gray-50 rounded-xl p-4 flex flex-col gap-3">
          <p className="text-xs font-medium text-gray-600">Criar usuário</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-gray-500">Usuário *</label>
              <input value={createForm.username} onChange={e => setCreateForm(f => ({ ...f, username: e.target.value }))} required placeholder="usuario" className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-gray-500">Nome de exibição</label>
              <input value={createForm.display_name} onChange={e => setCreateForm(f => ({ ...f, display_name: e.target.value }))} placeholder="Nome" className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-gray-500">E-mail</label>
              <input type="email" value={createForm.email} onChange={e => setCreateForm(f => ({ ...f, email: e.target.value }))} placeholder="email@berry.com.br" className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-gray-500">Papel</label>
              <select value={createForm.role} onChange={e => setCreateForm(f => ({ ...f, role: e.target.value as 'admin' | 'viewer' }))} className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200 bg-white">
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="flex flex-col gap-1 col-span-2">
              <label className="text-xs text-gray-500">Senha *</label>
              <input type="password" value={createForm.password} onChange={e => setCreateForm(f => ({ ...f, password: e.target.value }))} required autoComplete="new-password" className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200" />
            </div>
          </div>
          {createError && <p className="text-xs text-red-600">{createError}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={creating} className="text-xs bg-[#0D2F9F] text-white px-4 py-1.5 rounded-lg hover:bg-blue-800 disabled:opacity-50">
              {creating ? 'Criando...' : 'Criar'}
            </button>
            <button type="button" onClick={() => setShowCreate(false)} className="text-xs text-gray-500 px-4 py-1.5 rounded-lg hover:bg-gray-100">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-gray-400 py-4">
          <Loader2 size={14} className="animate-spin" /> Carregando...
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {users.map(u => (
            <div key={u.id} className="flex items-center gap-3 bg-white border border-gray-100 rounded-xl px-4 py-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-800 truncate">{u.display_name || u.username}</p>
                <p className="text-xs text-gray-400">{u.username} · {u.role} {!u.is_active && '· inativo'}</p>
              </div>
              <button
                onClick={() => setPwForm({ userId: u.id, value: '' })}
                title="Alterar senha"
                className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
              >
                <Key size={14} />
              </button>
              <button
                onClick={() => handleToggle(u)}
                title={u.is_active ? 'Desativar' : 'Ativar'}
                className={`p-1.5 rounded-lg transition-colors ${u.is_active ? 'text-emerald-600 hover:bg-red-50 hover:text-red-500' : 'text-gray-400 hover:text-emerald-600 hover:bg-emerald-50'}`}
              >
                <Power size={14} />
              </button>
            </div>
          ))}
        </div>
      )}

      {pwForm && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
          <form onSubmit={handlePwSave} className="bg-white rounded-2xl shadow-xl p-6 flex flex-col gap-4 w-80">
            <p className="text-sm font-semibold text-gray-800">Alterar senha</p>
            <input
              type="password"
              value={pwForm.value}
              onChange={e => setPwForm(f => f ? { ...f, value: e.target.value } : null)}
              placeholder="Nova senha"
              autoComplete="new-password"
              required
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            {pwError && <p className="text-xs text-red-600">{pwError}</p>}
            <div className="flex gap-2">
              <button type="submit" disabled={pwSaving} className="text-xs bg-[#0D2F9F] text-white px-4 py-2 rounded-lg hover:bg-blue-800 disabled:opacity-50">
                {pwSaving ? 'Salvando...' : 'Salvar'}
              </button>
              <button type="button" onClick={() => setPwForm(null)} className="text-xs text-gray-500 px-4 py-2 rounded-lg hover:bg-gray-100">
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
