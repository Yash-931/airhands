import { Canvas } from '@react-three/fiber'
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { IcosahedronGeometry, TorusGeometry, TorusKnotGeometry, type Group } from 'three'
import { HandOverlay, Hologram, HolokitProvider, Interactive, Model, Stage, VideoBackground, useGesture, useHolokitStatus } from 'holokit/r3f'

interface DroppedModel {
  id: number
  file: File
  x: number
}

const SHAPES = [
  { color: '#22d3ee', x: -2.4, make: () => new TorusKnotGeometry(0.7, 0.23, 200, 28) },
  { color: '#e879f9', x: 0, make: () => new IcosahedronGeometry(0.95, 1) },
  { color: '#fbbf24', x: 2.4, make: () => new TorusGeometry(0.75, 0.28, 24, 64) },
]

/** The whole 3D scene. Everything holokit-specific is <Stage>, <Interactive>, <HandOverlay>. */
function Scene({ video, ar, models }: { video: React.RefObject<HTMLVideoElement | null>; ar: boolean; models: DroppedModel[] }) {
  const geometries = useMemo(() => SHAPES.map((s) => s.make()), [])
  const groups = useRef<(Group | null)[]>([])

  // Raw gesture events are one hook away: point to reset everything.
  useGesture('point:start', () => {
    groups.current.forEach((g, i) => {
      g?.position.set(SHAPES[i]!.x, 0, 0)
      g?.rotation.set(0, 0, 0)
      g?.scale.setScalar(1)
    })
  })

  return (
    <>
      <color attach="background" args={['#02050a']} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} />
      <Stage minScale={0.4} maxScale={3}>
        {SHAPES.map((s, i) => (
          <Interactive key={s.color} ref={(g) => void (groups.current[i] = g)} position={[s.x, 0, 0]} glow>
            <Hologram geometry={geometries[i]!} color={s.color} />
          </Interactive>
        ))}
        {/* Dropped .glb files: <Model> loads, centers and scales them; <Interactive> makes them grabbable. */}
        {models.map((m) => (
          <Interactive key={m.id} position={[m.x, 1.3, 0]} glow>
            <Model src={m.file} look="hologram" color="#4ade80" />
          </Interactive>
        ))}
      </Stage>
      <HandOverlay depth={3} />
      {ar && <VideoBackground video={video} />}
    </>
  )
}

function Status() {
  const { status, error } = useHolokitStatus()
  if (status === 'error') return <div className="err">Could not start: {error?.message}</div>
  return <div>{status === 'starting' ? 'Loading model and requesting camera…' : status}</div>
}

function App() {
  const video = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)
  const [ar, setAr] = useState(false)
  const [models, setModels] = useState<DroppedModel[]>([])

  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(glb|gltf)$/i.test(f.name))
      if (file) setModels((m) => [...m, { id: m.length, file, x: (Math.random() - 0.5) * 3.2 }])
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  return (
    <HolokitProvider video={video} enabled={started} camera={{ width: 1280, height: 720 }} view={{ fit: ar ? 'cover' : 'stretch' }}>
      <div className="canvas">
        <Canvas camera={{ position: [0, 0, 5], fov: 50 }} dpr={[1, 2]}>
          <Scene video={video} ar={ar} models={models} />
        </Canvas>
      </div>
      <video ref={video} playsInline muted style={{ display: started ? 'block' : 'none', opacity: ar ? 0 : undefined }} />
      <div className="hud">
        <h1>
          HOLOKIT<small>react-three-fiber bindings</small>
        </h1>
        <div className="panel">
          <Status />
        </div>
        <div className="panel">
          <label style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={ar} onChange={(e) => setAr(e.target.checked)} /> AR background (camera as backdrop)
          </label>
        </div>
        <div className="panel">
          Drop a <b>.glb</b> file on the page to add it.
        </div>
        <div className="panel">
          <b>pinch</b> drag move · <b>fist</b> drag rotate · <b>two-hand pinch</b> scale/roll · <b>point</b> reset
          <br />
          <a href="/">plain three.js version →</a>
        </div>
      </div>
      {!started && (
        <div className="center">
          <button onClick={() => setStarted(true)}>Start camera</button>
          <div style={{ color: '#64748b' }}>Loads the MediaPipe model (~10 MB). Your video never leaves this browser.</div>
        </div>
      )}
    </HolokitProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
