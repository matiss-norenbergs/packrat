import { useEffect, useState } from "react"
import { readStorage, writeStorage } from "@/lib/safeStorage"

// Persists a simple open/collapsed boolean (a right-side panel, an
// expand-all toggle, etc.) to localStorage under `key`, so it survives page
// reloads. Read once at mount; every change is written straight back. The default
// may be a function, evaluated once at mount and only when nothing is stored.
export function usePersistedOpen(
  key: string,
  defaultValue: boolean | (() => boolean),
): [boolean, React.Dispatch<React.SetStateAction<boolean>>] {
  const [value, setValue] = useState(() => {
    const raw = readStorage(key)
    return raw === null ? (typeof defaultValue === "function" ? defaultValue() : defaultValue) : raw === "true"
  })

  useEffect(() => {
    writeStorage(key, String(value))
  }, [key, value])

  return [value, setValue]
}
