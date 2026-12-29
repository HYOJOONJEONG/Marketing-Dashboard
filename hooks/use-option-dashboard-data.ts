import { useCallback, useEffect, useRef, useState } from "react"

export type OptionCategory = {
  category_code: string
  category_name_ko: string
  display_order: number
  count_value?: number
}

export type OptionRecord = {
  record_id?: string
  id_kind?: "contract" | "trial" | "free" | string
  category_code: string
  category_name_ko: string
  sub_type: string
  industry?: string
  company_name: string
  user_id: string
  department: string
  requester_name: string
  contact?: string
  request_date?: string
  real_apply?: string
  billing_month: string
  status: string
  agreement?: string
  customer_type?: string
  tr_cd?: string
  dedicated?: string
  quantity?: string
  recommender?: string
  receiver?: string
  apply_count?: string
  apply_ids?: string
  amount?: string
  note: string
  is_active: number
}

export type OptionDashboardResponse = {
  source: string
  basis: string
  date: string
  categories: OptionCategory[]
  cards: OptionCategory[]
  historyDates: string[]
  records?: OptionRecord[]
}

const REUSE_MS = 30_000

// One authenticated snapshot per open menu. Never persist it across users or navigations.
export function useOptionDashboardData(category: string) {
  const [data, setData] = useState<OptionDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const receivedAt = useRef(0)

  const refresh = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    receivedAt.current = 0
    setLoading(true)
    setError(null)
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const response = await fetch("/api/options?basis=seed&includeRecords=1&readOnly=1&view=options", {
        signal: controller.signal, cache: "no-store",
      })
      if (!response.ok) throw new Error(response.status === 401 ? "로그인이 필요합니다." : "옵션 목록을 불러오지 못했습니다.")
      const next = await response.json()
      if (request.current !== controller) return
      if (!Array.isArray(next.records) || !Array.isArray(next.cards) || !Array.isArray(next.categories)) {
        throw new Error("옵션 목록을 확인할 수 없습니다.")
      }
      setData(next)
      receivedAt.current = Date.now()
    } catch (err) {
      if (request.current !== controller) return
      setError(controller.signal.aborted ? "옵션 조회가 지연되고 있습니다." :
        err instanceof Error ? err.message : "옵션 조회에 실패했습니다.")
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!request.current && (!receivedAt.current || Date.now() - receivedAt.current >= REUSE_MS)) void refresh()
  }, [category, refresh])

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])

  return { data, loading, error, refresh }
}
