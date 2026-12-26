import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState, useRef } from "react"
import type { WorkflowListResponse, WorkflowDetailResponse, WorkflowExecutionResponse, WorkflowTasksResponse, WorkflowHistoryResponse, CreateWorkflowRequest, CreateWorkflowResponse } from "@/libs/workflowTypes"
import { useHasAccessToken } from "@/hooks/useHasAccessToken"
import { apiFetch } from "@/libs/api"

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  return apiFetch<T>(url, options) as Promise<T>
}

// List workflows
export function useWorkflows() {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkflowListResponse, Error>({
    queryKey: ["/api/v1/workflows"],
    queryFn: () => fetchJson<WorkflowListResponse>("/api/v1/workflows"),
    enabled: isAuthenticated,
  })
}

// Get workflow detail
export function useWorkflow(workflowId: string | null) {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkflowDetailResponse, Error>({
    queryKey: ["/api/v1/workflows", workflowId],
    queryFn: () => fetchJson<WorkflowDetailResponse>(`/api/v1/workflows/${workflowId}`),
    enabled: !!workflowId && isAuthenticated,
  })
}

// Get workflow tasks
export function useWorkflowTasks(workflowId: string | null) {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkflowTasksResponse, Error>({
    queryKey: ["/api/v1/workflows", workflowId, "tasks"],
    queryFn: () => fetchJson<WorkflowTasksResponse>(`/api/v1/workflows/${workflowId}/tasks`),
    enabled: !!workflowId && isAuthenticated,
  })
}

// Get workflow history
export function useWorkflowHistory(workflowId: string | null) {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkflowHistoryResponse, Error>({
    queryKey: ["/api/v1/workflows", workflowId, "history"],
    queryFn: () => fetchJson<WorkflowHistoryResponse>(`/api/v1/workflows/${workflowId}/history`),
    enabled: !!workflowId && isAuthenticated,
  })
}

export interface WorkflowProject {
  id: string
  name: string
}

interface WorkflowProjectListResponse {
  success: boolean
  data: { projects: WorkflowProject[] }
}

export function useWorkflowProjects() {
  const isAuthenticated = useHasAccessToken()
  return useQuery<WorkflowProjectListResponse, Error>({
    queryKey: ["/api/v1/projects"],
    queryFn: () => fetchJson<WorkflowProjectListResponse>("/api/v1/projects"),
    enabled: isAuthenticated,
  })
}

interface CreateWorkflowProjectResponse {
  success: boolean
  data: { project: WorkflowProject }
}

interface CsrfTokenResponse {
  success: boolean
  data: { csrfToken: string }
}

export function useCreateWorkflowProject() {
  const queryClient = useQueryClient()
  return useMutation<CreateWorkflowProjectResponse, Error, string>({
    mutationFn: async (name) => {
      const { data } = await fetchJson<CsrfTokenResponse>("/api/v1/auth/csrf-token")
      return fetchJson<CreateWorkflowProjectResponse>("/api/v1/projects", {
        method: "POST",
        headers: { "X-CSRF-Token": data.csrfToken },
        body: JSON.stringify({ name }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/projects"] })
    },
  })
}

// Create workflow
export function useCreateWorkflow() {
  const queryClient = useQueryClient()
  return useMutation<CreateWorkflowResponse, Error, CreateWorkflowRequest>({
    mutationFn: (data) => fetchJson<CreateWorkflowResponse>("/api/v1/workflows", {
      method: "POST",
      body: JSON.stringify(data),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/v1/workflows"] })
    },
  })
}

// Start workflow
export function useStartWorkflow() {
  return useMutation<WorkflowExecutionResponse, Error, string>({
    mutationFn: (workflowId) => fetchJson<WorkflowExecutionResponse>(`/api/v1/workflows/${workflowId}/start`, {
      method: "POST",
    }),
  })
}

// Cancel workflow
export function useCancelWorkflow() {
  return useMutation<WorkflowExecutionResponse, Error, string>({
    mutationFn: (workflowId) => fetchJson<WorkflowExecutionResponse>(`/api/v1/workflows/${workflowId}/cancel`, {
      method: "POST",
    }),
  })
}

// Pause workflow
export function usePauseWorkflow() {
  return useMutation<WorkflowExecutionResponse, Error, string>({
    mutationFn: (workflowId) => fetchJson<WorkflowExecutionResponse>(`/api/v1/workflows/${workflowId}/pause`, {
      method: "POST",
    }),
  })
}

// Resume workflow
export function useResumeWorkflow() {
  return useMutation<WorkflowExecutionResponse, Error, string>({
    mutationFn: (workflowId) => fetchJson<WorkflowExecutionResponse>(`/api/v1/workflows/${workflowId}/resume`, {
      method: "POST",
    }),
  })
}

/**
 * Calculate elapsed time between two timestamps.
 * This is a pure helper function - use it inside render without React hooks.
 * For running (non-completed) workflows, pass undefined for completedAt to show "calculating..."
 * Note: When executed during render, Date.now() uses the render time, not a live update.
 */
export function calculateElapsedTime(startedAt: string | undefined, completedAt: string | undefined): string {
  if (!startedAt) return "—"
  if (completedAt) {
    return `${((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000).toFixed(1)}s`
  }
  // For running workflows, this will be calculated at render time
  // To get live updates, use useElapsedTime hook instead
  const elapsed = ((Date.now() - new Date(startedAt).getTime()) / 1000).toFixed(1)
  return `${elapsed}s`
}

/**
 * Hook for elapsed time with live updates.
 * Use this when you need the duration to update in real-time (e.g., running workflows).
 */
export function useElapsedTime(startedAt: string | undefined, completedAt: string | undefined): string {
  const isInitialMount = useRef(true)
  const [elapsedTime, setElapsedTime] = useState<string>(() => {
    if (!startedAt) return "—"
    if (completedAt) {
      return `${((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000).toFixed(1)}s`
    }
    const elapsed = ((Date.now() - new Date(startedAt).getTime()) / 1000).toFixed(1)
    return `${elapsed}s`
  })
  const intervalRef = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    if (!startedAt) {
      if (!isInitialMount.current) setElapsedTime("—")
      return
    }

    if (completedAt) {
      // Use setTimeout to avoid synchronous setState in effect
      setTimeout(() => {
        setElapsedTime(`${((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000).toFixed(1)}s`)
      }, 0)
      return
    }

    const startTime = new Date(startedAt).getTime()

    const updateElapsedTime = () => {
      const now = Date.now()
      const elapsed = ((now - startTime) / 1000).toFixed(1)
      setElapsedTime(`${elapsed}s`)
    }

    // Update immediately (skip on initial mount since we already set it in initializer)
    if (!isInitialMount.current) {
      updateElapsedTime()
    }
    isInitialMount.current = false

    // Then update every second
    intervalRef.current = setInterval(updateElapsedTime, 1000)

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
  }, [startedAt, completedAt])

  return elapsedTime
}