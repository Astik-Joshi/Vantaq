"use client"

const BASE_URL = process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BASE_URL || ""

export type ApiEnvelope<T> = {
  success: boolean
  data?: T
  accessToken?: string
  error?: string
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

export class SessionExpiredError extends ApiError {
  constructor() {
    super("Your session has expired. Please log in again.", 401)
    this.name = "SessionExpiredError"
  }
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage.getItem("accessToken")
  } catch {
    return null
  }
}

export function setAccessToken(token: string | null) {
  if (typeof window === "undefined") return
  try {
    if (token) {
      window.localStorage.setItem("accessToken", token)
      window.localStorage.setItem("vantaq_has_session", "1")
    } else {
      window.localStorage.removeItem("accessToken")
    }
  } catch {
    // The auth state remains in memory through the in-page event below.
  }
  window.dispatchEvent(new Event("vantaq-auth-change"))
}

function clearSessionHint() {
  if (typeof window === "undefined") return
  try {
    window.localStorage.removeItem("vantaq_has_session")
  } catch {
    // Ignore storage errors
  }
}

function hasSessionHint(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem("vantaq_has_session") === "1"
  } catch {
    return false
  }
}

let refreshPromise: Promise<string | null> | null = null

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise

  refreshPromise = (async () => {
    try {
      const response = await fetch(`${BASE_URL}/api/v1/auth/refresh-token`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
      if (!response.ok) {
        clearSessionHint()
        setAccessToken(null)
        return null
      }
      const envelope = await response.json() as ApiEnvelope<{ accessToken: string }>
      const token = envelope.accessToken || envelope.data?.accessToken
      if (!token) {
        clearSessionHint()
        setAccessToken(null)
        return null
      }
      setAccessToken(token)
      return token
    } catch {
      clearSessionHint()
      setAccessToken(null)
      return null
    } finally {
      refreshPromise = null
    }
  })()

  return refreshPromise
}

function isTokenExpired(token: string): boolean {
  try {
    const parts = token.split(".")
    if (parts.length !== 3) return true
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number }
    if (!payload.exp) return false
    return payload.exp * 1000 <= Date.now() + 5000
  } catch {
    return true
  }
}

export async function restoreSession(): Promise<boolean> {
  const token = getAccessToken()
  if (token && !isTokenExpired(token)) return true
  if (token && isTokenExpired(token)) {
    return (await refreshAccessToken()) !== null
  }
  if (!hasSessionHint()) return false
  return (await refreshAccessToken()) !== null
}

async function readError(response: Response): Promise<string> {
  const payload = await response.json().catch(() => null) as { error?: string } | null
  return payload?.error || `Request failed: ${response.status}`
}

export async function apiFetch<T>(url: string, options: RequestInit = {}, retryAuth = true): Promise<ApiEnvelope<T>> {
  let token = getAccessToken()
  const headers = new Headers(options.headers)
  headers.set("Content-Type", headers.get("Content-Type") || "application/json")
  if (token) headers.set("Authorization", `Bearer ${token}`)

  const protectedCsrfPath = url.startsWith("/api/v1/projects")
  if (options.method && ["POST", "PATCH", "DELETE", "PUT"].includes(options.method.toUpperCase()) && protectedCsrfPath) {
    const csrfResponse = await fetch(`${BASE_URL}/api/v1/auth/csrf-token`, { credentials: "include" })
    if (csrfResponse.ok) {
      const csrfEnvelope = await csrfResponse.json() as ApiEnvelope<{ csrfToken: string }>
      const csrfToken = csrfEnvelope.data?.csrfToken
      if (csrfToken) headers.set("X-CSRF-Token", csrfToken)
    }
  }

  let response = await fetch(`${BASE_URL}${url}`, {
    ...options,
    headers,
    credentials: "include",
  })

  if (response.status === 401 && retryAuth && !url.includes("/auth/login") && !url.includes("/auth/register") && !url.includes("/auth/refresh-token")) {
    token = await refreshAccessToken()
    if (!token) throw new SessionExpiredError()

    const retryHeaders = new Headers(options.headers)
    retryHeaders.set("Content-Type", retryHeaders.get("Content-Type") || "application/json")
    retryHeaders.set("Authorization", `Bearer ${token}`)
    if (protectedCsrfPath && options.method && ["POST", "PATCH", "DELETE", "PUT"].includes(options.method.toUpperCase())) {
      const csrfResponse = await fetch(`${BASE_URL}/api/v1/auth/csrf-token`, { credentials: "include" })
      if (csrfResponse.ok) {
        const csrfEnvelope = await csrfResponse.json() as ApiEnvelope<{ csrfToken: string }>
        const csrfToken = csrfEnvelope.data?.csrfToken
        if (csrfToken) retryHeaders.set("X-CSRF-Token", csrfToken)
      }
    }

    response = await fetch(`${BASE_URL}${url}`, {
      ...options,
      headers: retryHeaders,
      credentials: "include",
    })
  }

  if (!response.ok) throw new ApiError(await readError(response), response.status)

  return response.status === 204 ? { success: true } : await response.json() as ApiEnvelope<T>
}

export async function logoutSession(): Promise<void> {
  try {
    await apiFetch("/api/v1/auth/logout", { method: "POST", body: "{}" })
  } finally {
    clearSessionHint()
    setAccessToken(null)
  }
}
