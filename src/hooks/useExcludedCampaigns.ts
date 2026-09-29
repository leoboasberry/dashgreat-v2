import { useState, useEffect, useRef } from 'react'
import { loadRemoteSetting, saveRemoteSetting } from '../api/supabase'
import { userKey } from '../utils/userKeys'

const BASE_KEY = 'gp_excluded_campaigns'
const DEBOUNCE_MS = 500

function loadLocal(): string[] {
  try {
    const raw = localStorage.getItem(userKey(BASE_KEY))
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

export function useExcludedCampaigns() {
  const [excluded, setExcluded] = useState<string[]>(loadLocal)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const storageKey = userKey(BASE_KEY)
    loadRemoteSetting<string[]>(storageKey).then((remote) => {
      if (remote) {
        setExcluded(remote)
        localStorage.setItem(storageKey, JSON.stringify(remote))
      }
    })
  }, [])

  function updateExcluded(next: string[]) {
    const storageKey = userKey(BASE_KEY)
    setExcluded(next)
    localStorage.setItem(storageKey, JSON.stringify(next))
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      saveRemoteSetting(storageKey, next)
    }, DEBOUNCE_MS)
  }

  return { excluded, updateExcluded }
}
