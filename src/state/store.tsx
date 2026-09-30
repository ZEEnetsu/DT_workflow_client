import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createSeedState, seedParts } from '../data/demo'
import { commitPart, sendOrder, sendRfq } from '../domain/model'
import { clearState, loadState, persistState } from '../lib/storage'
import type { AppState, DemoUser, Part, PartKind } from '../domain/types'

type Notice = { text: string; kind: 'success' | 'error' } | null

interface DemoContextValue {
  state: AppState
  notice: Notice
  dismissNotice: () => void
  savePart: (part: Part, reason: string, user: DemoUser) => boolean
  sendRfqForPart: (partId: string, user: DemoUser) => boolean
  sendOrderForPart: (partId: string, user: DemoUser) => boolean
  importDemoList: (kind: PartKind, filename: string, user: DemoUser) => void
  selectMachine: (code: string) => void
  resetDemo: () => void
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(loadState)
  const [notice, setNotice] = useState<Notice>(null)

  useEffect(() => {
    try {
      persistState(state)
    } catch {
      setNotice({ kind: 'error', text: 'Browser storage is full. Recent changes may not survive a refresh.' })
    }
  }, [state])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  const savePart = (part: Part, reason: string, user: DemoUser) => {
    try {
      setState(commitPart(state, part, user, reason))
      setNotice({ kind: 'success', text: 'Changes saved with a history entry.' })
      return true
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Could not save this row.' })
      return false
    }
  }

  const sendRfqForPart = (partId: string, user: DemoUser) => {
    try {
      const next = sendRfq(state, partId, user)
      setState(next)
      setNotice({ kind: 'success', text: `${next.emails.length - state.emails.length} RFQ emails recorded locally. No email was sent.` })
      return true
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Could not record the RFQ.' })
      return false
    }
  }

  const sendOrderForPart = (partId: string, user: DemoUser) => {
    try {
      setState(sendOrder(state, partId, user))
      setNotice({ kind: 'success', text: 'Order email recorded locally. No email was sent.' })
      return true
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Could not record the order.' })
      return false
    }
  }

  const importDemoList = (kind: PartKind, filename: string, user: DemoUser) => {
    const stamp = Date.now()
    const machineCode = state.selectedMachineCode
    const sampleRows = seedParts().filter((part) => part.kind === kind && part.machineCode === machineCode).slice(0, 3).map((part, index) => {
      const assembly = part.partNo.split('-')[1]
      const sameAssembly = state.parts.filter((existing) => existing.machineCode === machineCode && existing.partNo.startsWith(`${machineCode}-${assembly}-`))
      const last = Math.max(0, ...sameAssembly.map((existing) => Number(existing.partNo.split('-')[2]) || 0))
      return {
        ...part,
        id: `demo-import-${stamp}-${index}`,
        partNo: `${machineCode}-${assembly}-${String(last + index + 1).padStart(3, '0')}`,
        drawing: undefined,
        step: undefined,
        ppc: { route: 'Unassigned' as const },
      }
    })
    setState({
      ...state,
      importedFiles: { ...state.importedFiles, [machineCode]: { ...state.importedFiles[machineCode], [kind]: filename } },
      parts: [...state.parts, ...sampleRows],
      audit: [
        ...sampleRows.map((part) => ({
          id: crypto.randomUUID(), partId: part.id, actor: user.name, role: user.role,
          at: new Date().toISOString(), reason: `Simulated ${kind} list upload: ${filename}`,
          changes: [{ field: 'Imported row', before: '—', after: part.partNo }],
        })),
        ...state.audit,
      ],
    })
    setNotice({ kind: 'success', text: `Three sample ${kind} rows added. The workbook was not parsed.` })
  }

  const resetDemo = () => {
    clearState()
    setState(createSeedState())
    setNotice({ kind: 'success', text: 'Local data restored to its starting state.' })
  }

  const selectMachine = (code: string) => {
    if (state.selectedMachineCode !== code) setState({ ...state, selectedMachineCode: code })
  }

  return <DemoContext.Provider value={{ state, notice, dismissNotice: () => setNotice(null), savePart, sendRfqForPart, sendOrderForPart, importDemoList, selectMachine, resetDemo }}>
    {children}
  </DemoContext.Provider>
}

export function useDemo() {
  const context = useContext(DemoContext)
  if (!context) throw new Error('DemoProvider is missing.')
  return context
}
