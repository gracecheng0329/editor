'use client'

import { useCallback, useEffect, useRef } from 'react'

/** Each read replaces the previous read; unmount also cancels its result. */
export const useLatestRequest = () => {
   const current = useRef<AbortController | null>(null)

   const startRequest = useCallback(() => {
      current.current?.abort()
      const controller = new AbortController()
      current.current = controller
      return controller.signal
   }, [])

   useEffect(() => () => current.current?.abort(), [])

   return startRequest
}
