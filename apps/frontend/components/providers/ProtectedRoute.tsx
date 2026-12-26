"use client"

import { useEffect, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/components/providers/AuthProvider"

export default function ProtectedRoute({ children }: { children: ReactNode }) {
  const router = useRouter()
  const { initialized, authenticated } = useAuth()

  useEffect(() => {
    if (initialized && !authenticated) router.replace("/login")
  }, [initialized, authenticated, router])

  if (!initialized) {
    return <div className="flex min-h-screen items-center justify-center text-muted-foreground">Restoring session...</div>
  }
  if (!authenticated) return null
  return <>{children}</>
}
