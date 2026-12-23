import { type RefObject, useEffect, useRef } from 'react'

/** Whether the component is still on screen, for what comes back after the person may have gone elsewhere. */
export function useMounted(): Readonly<RefObject<boolean>> {
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return mounted
}
