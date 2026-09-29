const SESSION_KEY = 'gp_user_session'

export function currentSessionUserId(): string {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return 'guest'
    const s = JSON.parse(raw) as { id?: string }
    return s?.id ?? 'guest'
  } catch {
    return 'guest'
  }
}

export function userKey(base: string): string {
  return `${base}_${currentSessionUserId()}`
}
