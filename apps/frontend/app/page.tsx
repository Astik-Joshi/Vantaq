"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { Layers } from "lucide-react"
import { useAuth } from "@/components/providers/AuthProvider"

export default function Home() {
  const router = useRouter()
  const { initialized, authenticated } = useAuth()

  useEffect(() => {
    if (!initialized) return
    router.replace(authenticated ? "/dashboard" : "/login")
  }, [initialized, authenticated, router])

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-4">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <Layers className="h-5 w-5" />
        </div>
        <span className="text-base font-bold tracking-tight text-foreground">Vantaq</span>
        <p className="text-sm text-muted-foreground">Loading workspace...</p>
      </div>
    </div>
  )
}
