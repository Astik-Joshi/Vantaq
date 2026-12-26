"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { getAccessToken, restoreSession } from "@/libs/api"
import { usePathname } from "next/navigation"

type AuthContextValue = {
  initialized: boolean
  authenticated: boolean
}

const AuthContext = createContext<AuthContextValue>({
  initialized: false,
  authenticated: false,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialized, setInitialized] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const pathname = usePathname()

  useEffect(() => {
    let active = true
    const sync = () => setAuthenticated(!!getAccessToken())

    const restore = async () => {
      if (pathname === "/login" || pathname === "/register") {
        sync()
        setInitialized(true)
        return
      }
      await restoreSession()
      if (active) {
        sync()
        setInitialized(true)
      }
    }

    window.addEventListener("vantaq-auth-change", sync)
    window.addEventListener("storage", sync)
    void restore()

    return () => {
      active = false
      window.removeEventListener("vantaq-auth-change", sync)
      window.removeEventListener("storage", sync)
    }
  }, [pathname])

  return (
    <AuthContext.Provider value={{ initialized, authenticated }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
