import { useState, useEffect, useCallback, useRef } from 'react'
import { fetchWindsorData, invalidateWindsorCache, type WindsorRow } from '../api/windsor'
import { fetchWindsorForAccount, invalidateWindsorAccountCache } from '../api/windsorAccounts'
import { fetchEvents, invalidateSupabaseCache, type SupabaseEvent } from '../api/supabase'

// Re-export types so existing component imports still work
export type { FunnelCounts, ChannelMetrics, DailySpend } from '../utils/computeMetrics'

interface RawState {
  loading: boolean
  error: string | null
  rawWindsorRows: WindsorRow[]
  rawEvents: SupabaseEvent[]
}

export function useConversionsData(
  dateFrom: string,
  dateTo: string,
  _totalLeadsFromGP?: number,
): RawState & { reload: () => void } {
  const [state, setState] = useState<RawState>({
    loading: false,
    error: null,
    rawWindsorRows: [],
    rawEvents: [],
  })

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async (forceRefresh = false) => {
    // Don't fetch if dates are invalid or inverted
    if (!dateFrom || !dateTo || dateFrom > dateTo) {
      setState({ loading: false, error: null, rawWindsorRows: [], rawEvents: [] })
      return
    }
    if (forceRefresh) {
      invalidateWindsorCache(dateFrom, dateTo)
      invalidateWindsorAccountCache(dateFrom, dateTo, 'lab')
      invalidateWindsorAccountCache(dateFrom, dateTo, 'captacao')
      invalidateWindsorAccountCache(dateFrom, dateTo, 'nutricao')
      invalidateWindsorAccountCache(dateFrom, dateTo, 'distribuicao')
      invalidateWindsorAccountCache(dateFrom, dateTo, 'openai')
      invalidateSupabaseCache(dateFrom, dateTo)
    }
    setState((s) => ({ ...s, loading: true, error: null }))

    const warnings: string[] = []

    const [mainRows, labRows, captacaoRows, nutricaoRows, distribuicaoRows, openaiRows, rawEvents] = await Promise.all([
      // Main combined fetch (Meta Principal + Google + Bing + LinkedIn + TikTok)
      fetchWindsorData(dateFrom, dateTo).catch((err: unknown) => {
        warnings.push(`Windsor: ${err instanceof Error ? err.message : 'erro desconhecido'}`)
        return [] as WindsorRow[]
      }),
      // Contas Meta separadas para evitar dupla contagem
      fetchWindsorForAccount(dateFrom, dateTo, 'lab').catch(() => []),
      fetchWindsorForAccount(dateFrom, dateTo, 'captacao').catch(() => []),
      fetchWindsorForAccount(dateFrom, dateTo, 'nutricao').catch(() => []),
      fetchWindsorForAccount(dateFrom, dateTo, 'distribuicao').catch(() => []),
      // OpenAI Ads — fetched separately
      fetchWindsorForAccount(dateFrom, dateTo, 'openai').catch(() => []),
      fetchEvents(dateFrom, dateTo).catch((err: unknown) => {
        warnings.push(`Supabase: ${err instanceof Error ? err.message : 'erro desconhecido'}`)
        return [] as SupabaseEvent[]
      }),
    ])

    // WindsorRowTagged already has `account` set; cast to WindsorRow (superset)
    const rawWindsorRows: WindsorRow[] = [
      ...mainRows,
      ...(labRows as WindsorRow[]),
      ...(captacaoRows as WindsorRow[]),
      ...(nutricaoRows as WindsorRow[]),
      ...(distribuicaoRows as WindsorRow[]),
      ...(openaiRows as WindsorRow[]),
    ]

    setState({
      loading: false,
      error: warnings.length > 0 ? warnings.join(' | ') : null,
      rawWindsorRows,
      rawEvents,
    })
  }, [dateFrom, dateTo])

  // Debounce: wait 400ms after dates settle before fetching
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => load(false), 400)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [load])

  // reload() bypasses cache and refetches immediately
  const reload = useCallback(() => load(true), [load])

  return { ...state, reload }
}
