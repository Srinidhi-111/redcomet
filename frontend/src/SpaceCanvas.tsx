import { useEffect, useRef } from 'react'
import type { SpaceApi } from './space/types'

type Props = { reduced: boolean; onReady: (api: SpaceApi | null) => void; onFail: () => void }

/** The 3D background. The heavy 3D code loads after the page, so the text shows up first. */
export default function SpaceCanvas({ reduced, onReady, onFail }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const api = useRef<SpaceApi | null>(null)
  const startReduced = useRef(reduced)

  useEffect(() => {
    let dead = false
    let scene: (SpaceApi & { dispose(): void }) | null = null
    import('./space/Space')
      .then(({ SpaceScene }) => {
        if (dead || !ref.current) return
        try {
          scene = new SpaceScene(ref.current, { reduced: startReduced.current })
          api.current = scene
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
