import { useEffect } from 'react'
import { istToday } from '../../domain/days'
import { ppcNavCounts } from '../../domain/ppc-stages'
import { loadOverview } from '../../features/developer/developer-api'
import { REVISIONS_CHANGED } from '../../features/director/Revisions'
import { pendingRevisionCount } from '../../lib/revisions-api'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { useDemo } from '../../state/store'
import type { MenuCounts } from './menu'

/** What waits behind each page of the menu. Numbers the account may not read are never asked for. */
export function useMenuCounts(has: (permission: string) => boolean): MenuCounts {
  const { state } = useDemo()
  const decides = has('revisions:decide'), manages = has('devices:manage')
  const { data: revisions, refresh } = useLiveQuery(async () => decides ? pendingRevisionCount() : 0, { interval: 60_000 })
  const { data: devices } = useLiveQuery(async () => manages
    ? (await loadOverview()).devices.filter((device) => device.status === 'pending' || device.status === 'changed').length : 0)
  useEffect(() => {
    const reload = () => void refresh()
    window.addEventListener(REVISIONS_CHANGED, reload)
    return () => window.removeEventListener(REVISIONS_CHANGED, reload)
  }, [refresh])
  return {
    // Quality returns counts every active machine, the other stages the order in the header.
    ...ppcNavCounts(state, istToday()),
    drawings: state.parts.filter((part) => part.machineCode === state.selectedMachineCode && part.kind === 'MFG' && !part.drawing).length,
    revisions: revisions ?? 0,
    devices: devices ?? 0,
  }
}
