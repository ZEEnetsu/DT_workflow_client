import { useEffect } from 'react'
import { FilePenLine } from 'lucide-react'
import { NavLink } from 'react-router'
import { pendingRevisionCount } from '../../lib/revisions-api'
import { useLiveQuery } from '../../shared/hooks/useLiveQuery'
import { tw } from '../../shared/styles/classes'
import { REVISIONS_CHANGED } from './Revisions'

/** The Director's sidebar entry with the number of drawing revisions waiting. */
export function RevisionsNavLink() {
  const { data, refresh } = useLiveQuery(pendingRevisionCount, { interval: 60_000 })
  useEffect(() => {
    const reload = () => void refresh()
    window.addEventListener(REVISIONS_CHANGED, reload)
    return () => window.removeEventListener(REVISIONS_CHANGED, reload)
  }, [refresh])
  return <NavLink to="/director/revisions" title="Revisions" className={({ isActive }) => tw(`nav-link ${isActive ? 'active' : ''}`)}>
    <FilePenLine size={17} /><span>Revisions</span>
    {!!data && <span className={tw('nav-count nav-count-alert')} aria-label={`${data} waiting`}>{data}</span>}
  </NavLink>
}
