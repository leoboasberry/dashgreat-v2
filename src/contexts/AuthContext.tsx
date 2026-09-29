import React, { createContext, useContext, useEffect, useState } from 'react'
import { DashboardUser, hasAnyUser, loginUser, createUser } from '../api/auth'

const SESSION_KEY = 'gp_user_session'

interface AuthState {
  user: DashboardUser | null
  loading: boolean
  firstAccess: boolean
}

interface AuthContextValue extends AuthState {
  login: (username: string, password: string) => Promise<void>
  logout: () => void
  setupAdmin: (data: { username: string; email?: string; display_name?: string; password: string }) => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({ user: null, loading: true, firstAccess: false })

  useEffect(() => {
    async function init() {
      // Restore session from sessionStorage
      try {
        const raw = sessionStorage.getItem(SESSION_KEY)
        if (raw) {
          const user = JSON.parse(raw) as DashboardUser
          setState({ user, loading: false, firstAccess: false })
          return
        }
      } catch { /* ignore */ }

      // Check if any user exists
      try {
        const anyUser = await hasAnyUser()
        setState({ user: null, loading: false, firstAccess: !anyUser })
      } catch {
        setState({ user: null, loading: false, firstAccess: false })
      }
    }
    init()
  }, [])

  async function login(username: string, password: string) {
    const user = await loginUser(username, password)
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
    setState({ user, loading: false, firstAccess: false })
  }

  function logout() {
    sessionStorage.removeItem(SESSION_KEY)
    setState({ user: null, loading: false, firstAccess: false })
    window.location.reload()
  }

  async function setupAdmin(data: { username: string; email?: string; display_name?: string; password: string }) {
    const user = await createUser({ ...data, role: 'admin' })
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
    setState({ user, loading: false, firstAccess: false })
  }

  return (
    <AuthContext.Provider value={{ ...state, login, logout, setupAdmin }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
