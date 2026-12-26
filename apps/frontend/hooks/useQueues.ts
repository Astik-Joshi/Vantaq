import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useHasAccessToken } from "@/hooks/useHasAccessToken"
import { apiFetch } from "@/libs/api"

export interface QueueStats {
  total: number
  waiting: number
  active: number
  completed: number
  failed: number
  cancelled: number
  priorityBreakdown: Record<string, number>
}

export interface QueueStatsSummary {
  total: number
  waiting: number
  active: number
  failed: number
}

export function useQueueStats() {
  const isAuthenticated = useHasAccessToken()
  return useQuery<QueueStats, Error>({
    queryKey: ["/api/v1/queues/stats"],
    queryFn: async () => {
      const envelope = await apiFetch<QueueStats>("/api/v1/queues/stats")
      if (!envelope.data) throw new Error(envelope.error || "Queue statistics unavailable")
      return envelope.data
    },
    enabled: isAuthenticated,
  })
}

export interface JobRecord {
  id: string
  type: string
  priority: string
  payload: Record<string, unknown>
  status: string
  currentAttempt: number
  maxAttempts: number
  idempotencyKey?: string | null
  errorMessage?: string | null
  result?: Record<string, unknown> | null
  completedAt?: string | null
  createdAt: string
  submittedBy: string
  leaseExpiresAt?: string | null
}

export interface QueueListing {
  total: number
  page: number
  limit: number
  totalPages: number
  jobs: JobRecord[]
}

export interface QueuePriorityResponse {
  priority: string
  total: number
  page: number
  limit: number
  totalPages: number
  jobs: JobRecord[]
}

export interface RecoverStalledResponse {
  recovered: number
  stats: {
    waiting: number
    active: number
    completed: number
    failed: number
    cancelled: number
  }
}

export interface ReconcileResponse {
  reconciled: number
  stats: {
    waiting: number
    active: number
    completed: number
    failed: number
    cancelled: number
  }
}

export interface SubmitJobRequest {
  type: string
  priority: "CRITICAL" | "HIGH" | "NORMAL" | "LOW"
  payload: Record<string, unknown>
  idempotencyKey?: string
}

export function useSubmitJob() {
  const queryClient = useQueryClient()
  return useMutation<{ job: Record<string, unknown> }, Error, SubmitJobRequest>({
    mutationFn: async (data) => {
      const envelope = await apiFetch<{ job: Record<string, unknown> }>("/api/v1/jobs/submit", {
        method: "POST",
        body: JSON.stringify(data),
      })
      if (!envelope.success) throw new Error(envelope.error || "Failed to submit job")
      const result = envelope as unknown as { job: Record<string, unknown> }
      if (!result.job) throw new Error("Job submission returned no job")
      return result
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues"] })
    },
  })
}

export function useRetryJob() {
  const queryClient = useQueryClient()
  return useMutation<{ id: string; status: string }, Error, string>({
    mutationFn: async (jobId) => {
      const envelope = await apiFetch<{ id: string; status: string }>(`/api/v1/queues/jobs/${jobId}/retry`, { method: "POST" })
      if (!envelope.data) throw new Error(envelope.error || "Failed to retry job")
      return envelope.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues"] })
    },
  })
}

export function useCancelJob() {
  const queryClient = useQueryClient()
  return useMutation<{ id: string; status: string }, Error, string>({
    mutationFn: async (jobId) => {
      const envelope = await apiFetch<{ id: string; status: string }>(`/api/v1/queues/jobs/${jobId}/cancel`, { method: "POST" })
      if (!envelope.data) throw new Error(envelope.error || "Failed to cancel job")
      return envelope.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues"] })
    },
  })
}

// Queue listing
export function useQueueListing(params?: {
  page?: number
  limit?: number
  status?: string
  priority?: string
  search?: string
}) {
  const isAuthenticated = useHasAccessToken()
  const queryParams = new URLSearchParams()
  if (params?.page) queryParams.set("page", params.page.toString())
  if (params?.limit) queryParams.set("limit", params.limit.toString())
  if (params?.status) queryParams.set("status", params.status)
  if (params?.priority) queryParams.set("priority", params.priority)
  if (params?.search) queryParams.set("search", params.search)
  const queryString = queryParams.toString() ? `?${queryParams.toString()}` : ""

  return useQuery<QueueListing, Error>({
    queryKey: ["/api/v1/queues/listing", params],
    queryFn: async () => {
      const envelope = await apiFetch<QueueListing>(`/api/v1/queues/listing${queryString}`)
      if (!envelope.data) throw new Error(envelope.error || "Queue listing unavailable")
      return envelope.data
    },
    enabled: isAuthenticated,
  })
}

// Queue by priority
export function useQueuePriority(priority: string | null, params?: { page?: number; limit?: number }) {
  const isAuthenticated = useHasAccessToken()
  const queryParams = new URLSearchParams()
  if (params?.page) queryParams.set("page", params.page.toString())
  if (params?.limit) queryParams.set("limit", params.limit.toString())
  const queryString = queryParams.toString() ? `?${queryParams.toString()}` : ""

  return useQuery<QueuePriorityResponse, Error>({
    queryKey: ["/api/v1/queues", priority, params],
    queryFn: async () => {
      const envelope = await apiFetch<QueuePriorityResponse>(`/api/v1/queues/${priority}${queryString}`)
      if (!envelope.data) throw new Error(envelope.error || "Priority queue unavailable")
      return envelope.data
    },
    enabled: !!priority && isAuthenticated,
  })
}

// Recover stalled jobs
export function useRecoverStalledJobs() {
  const queryClient = useQueryClient()
  return useMutation<RecoverStalledResponse, Error>({
    mutationFn: async () => {
      const envelope = await apiFetch<RecoverStalledResponse>("/api/v1/queues/recover", { method: "POST" })
      if (!envelope.data) throw new Error(envelope.error || "Failed to recover stalled jobs")
      return envelope.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues/stats"] })
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues/listing"] })
    },
  })
}

// Reconcile Redis and PostgreSQL
export function useReconcileQueues() {
  const queryClient = useQueryClient()
  return useMutation<ReconcileResponse, Error>({
    mutationFn: async () => {
      const envelope = await apiFetch<ReconcileResponse>("/api/v1/queues/reconcile", { method: "POST" })
      if (!envelope.data) throw new Error(envelope.error || "Failed to reconcile queues")
      return envelope.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues/stats"] })
      queryClient.invalidateQueries({ queryKey: ["/api/v1/queues/listing"] })
    },
  })
}