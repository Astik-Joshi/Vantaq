import { useSyncExternalStore } from "react"

function subscribe(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {}
  window.addEventListener("storage", onStoreChange)
  window.addEventListener("vantaq-auth-change", onStoreChange)
  return () => {
    window.removeEventListener("storage", onStoreChange)
    window.removeEventListener("vantaq-auth-change", onStoreChange)
  }
}

function getSnapshot() {
  if (typeof window === "undefined") return false
  try {
    return !!window.localStorage.getItem("accessToken")
  } catch {
    return false
  }
}

export function useHasAccessToken() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
