import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { deviceHello, requestApproval, type DeviceState } from './device-identity'

export type DeviceCheck =
  | { status: 'checking' }
  | { status: 'ready'; device: DeviceState }
  /** The browser couldn't make a proof (no secure context, storage blocked) or the server was unreachable. */
  | { status: 'failed'; error: string }

interface DeviceContextValue {
  check: DeviceCheck
  /** Asks the server again, e.g. while waiting for approval. */
  recheck: () => Promise<void>
  request: (name: string, note: string) => Promise<void>
}

// Without a provider (screen tests) the lock reads as off, so pages render as before.
const fallback: DeviceContextValue = { check: { status: 'ready', device: { state: 'approved', mode: 'off' } }, recheck: async () => {}, request: async () => {} }
const Context = createContext<DeviceContextValue>(fallback)

/** Checks this browser once on load: is it an approved device, and is the lock on? */
export function DeviceProvider({ children }: { children: ReactNode }) {
  const [check, setCheck] = useState<DeviceCheck>({ status: 'checking' })
  const recheck = useCallback(async () => {
    try {
      setCheck({ status: 'ready', device: await deviceHello() })
    } catch (error) {
      setCheck((current) => current.status === 'ready' ? current : { status: 'failed', error: error instanceof Error ? error.message : 'Could not check this device.' })
    }
  }, [])
  useEffect(() => { void recheck() }, [recheck])
  const request = useCallback(async (name: string, note: string) => {
    setCheck({ status: 'ready', device: await requestApproval(name, note) })
  }, [])
  return <Context.Provider value={{ check, recheck, request }}>{children}</Context.Provider>
}

export const useDevice = () => useContext(Context)

/** The lock mode once known. */
export const deviceMode = (check: DeviceCheck) => check.status === 'ready' ? check.device.mode : undefined
