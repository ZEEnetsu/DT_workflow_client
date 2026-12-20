import { useEffect, useRef } from 'react'

/**
 * Runs `apply` when one of the values really changes: not on the first render, and not when a page comes back from
 * a background tab. React runs a page's effects again then, so a plain effect would clear what the user typed.
 */
export function useOnChange(values: readonly unknown[], apply: () => void) {
  const last = useRef(values)
  const run = useRef(apply)
  run.current = apply
  useEffect(() => {
    if (last.current.every((value, index) => Object.is(value, values[index]))) return
    last.current = values
    run.current()
  }, values)
}
