import { useEffect, useRef, type MutableRefObject } from 'react'
import type { SpaceApi, SpaceOptions, Stop } from './space/types'

type Props = {
  reduced: boolean
  labels: MutableRefObject<SpaceOptions['labels']>
  onPick: (stop: Stop) => void
  onReady: (api: SpaceApi | null) => void
  onFail: () => void
}

/** The 3D background. The heavy 3D code loads after the page, so the text shows up first. */
export default function SpaceCanvas({ reduced, labels, onPick, onReady, onFail }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const api = useRef<SpaceApi | null>(null)
  const startReduced = useRef(reduced)
  const pick = useRef(onPick)
  pick.current = onPick

  useEffect(() => {
    let dead = false
    let scene: (SpaceApi & { dispose(): void }) | null = null
    import('./space/Space')
      .then(({ SpaceScene }) => {
        if (dead || !ref.current) return
        try {
          scene = new SpaceScene(ref.current, { reduced: startReduced.current, labels: labels.current, onPick: (s) => pick.current(s) })
          api.current = scene
          if (location.search.includes('debug')) (window as unknown as { __space: unknown }).__space = scene
          onReady(scene)
        } catch {
          onFail() // no WebGL on this device: the page still works on a plain dark background
        }
      })
      .catch(onFail)
    return () => { dead = true; api.current = null; onReady(null); scene?.dispose() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { api.current?.setReduced(reduced) }, [reduced])

  return <canvas ref={ref} className="space" aria-hidden="true" />
}
