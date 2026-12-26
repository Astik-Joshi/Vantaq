import { useQuery } from "@tanstack/react-query"
import { useHasAccessToken } from "@/hooks/useHasAccessToken"
import { apiFetch } from "@/libs/api"

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const envelope = await apiFetch<T>(url, options)
  if (envelope.data !== undefined) return envelope.data
  return envelope as T
}

export interface WorkerStats {
  total: number
  online: number
  offline: number
  unhealthy: number
  busy: number
  idle: number
  queueStats: {
    waiting: number
    active: number
    completed: number
    failed: number
    cancelled: number
  }
}

export interface Worker {
  id: string
  name: string
  status: string
  concurrency: number
  activeJobs: number
  totalProcessed: number
  succeededJobs: number
  failedJobs: number
  lastHeartbeat: string | null
  startedAt: string
}

export interface WorkerListing {
  total: number
  page: number
  limit: number
  totalPages: number
  workers: Worker[]
}

export interface WorkerDetail {
  id: string
  name: string
  status: string
  concurrency: number
  activeJobs: number
  totalProcessed: number
  lastHeartbeat: string
  startedAt: string
  currentJobs: string[]
}

// Worker stats
export function useWorkerStats() {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkerStats, Error>({
    queryKey: ["/api/v1/workers/stats"],
    queryFn: () => fetchJson<WorkerStats>("/api/v1/workers/stats"),
    enabled: isAuthenticated,
    refetchInterval: 10_000,
  })
}

// Worker listing
export function useWorkerListing(params?: { page?: number; limit?: number }) {
  const isAuthenticated = useHasAccessToken()
  const queryParams = new URLSearchParams()
  if (params?.page) queryParams.set("page", params.page.toString())
  if (params?.limit) queryParams.set("limit", params.limit.toString())
  const queryString = queryParams.toString() ? `?${queryParams.toString()}` : ""

  return useQuery<WorkerListing, Error>({
    queryKey: ["/api/v1/workers/listing", params],
    queryFn: () => fetchJson<WorkerListing>(`/api/v1/workers/listing${queryString}`),
    enabled: isAuthenticated,
    refetchInterval: 10_000,
  })
}

// Worker detail
export function useWorkerDetail(workerId: string | null) {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkerDetail, Error>({
    queryKey: ["/api/v1/workers", workerId],
    queryFn: () => fetchJson<WorkerDetail>(`/api/v1/workers/${workerId}`),
    enabled: !!workerId && isAuthenticated,
  })
}