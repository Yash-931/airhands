import { Canvas } from '@react-three/fiber'
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BoxGeometry, CylinderGeometry, IcosahedronGeometry, SphereGeometry, TorusGeometry, TorusKnotGeometry, type BufferGeometry, type Group } from 'three'
import { AdaptiveQuality, HandOverlay, Hologram, AirHandsProvider, Interactive, Model, Stage, VideoBackground, useGesture, useAirHandsStatus, useStage } from 'airhands/r3f'
import { installHudToggle } from './hud-toggle'

installHudToggle() // the panel is rendered by React; the handle appears when it does

/** A twelve-part assembly for the exploded view: each part is its own group, so each moves as a whole. */
const disc = (r: number, h: number) => new CylinderGeometry(r, r, h, 40).rotateX(Math.PI / 2)
const REACTOR: { geometry: BufferGeometry; color: string; position: [number, number, number]; rotZ?: number }[] = [
  { geometry: disc(0.62, 0.06), color: '#3b82f6', position: [0, 0, -0.2] },
  { geometry: new TorusGeometry(0.55, 0.045, 12, 56), color: '#22d3ee', position: [0, 0, -0.1] },
  ...Array.from({ length: 6 }, (_, k) => {
    const a = (k / 6) * Math.PI * 2
    return { geometry: new BoxGeometry(0.3, 0.1, 0.1), color: '#e879f9', position: [Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0] as [number, number, number], rotZ: a }
  }),
  { geometry: new SphereGeometry(0.14, 24, 16), color: '#fbbf24', position: [0, 0, 0.02] },
  { geometry: new TorusGeometry(0.24, 0.025, 10, 40), color: '#fbbf24', position: [0, 0, 0.06] },
  { geometry: new TorusGeometry(0.46, 0.03, 12, 48), color: '#e0f2fe', position: [0, 0, 0.14] },
  { geometry: disc(0.64, 0.03), color: '#3b82f6', position: [0, 0, 0.24] },
]

function Reactor() {
  return (
    <group>
      {REACTOR.map((p, i) => (
        <group key={i} position={p.position} rotation={[0, 0, p.rotZ ?? 0]}>
          <Hologram geometry={p.geometry} color={p.color} />
        </group>
      ))}
    </group>
  )
}

/** Reassemble every exploded object when you point (rendered inside <Stage>, where useStage works). */
function ResetOnPoint({ groups }: { groups: React.RefObject<(Group | null)[]> }) {
  const stage = useStage()
  useGesture('point:start', () => stage?.stopMotion())
  useGesture('point:start', () => groups.current.forEach((g) => g && stage?.explodedView(g)?.reset()))
  return null
}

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

/** Where each registered object lives: the three shapes, then the reactor. */
const HOMES: [number, number, number][] = [...SHAPES.map((s): [number, number, number] => [s.x, 0, 0]), [0, 1.55, 0]]

/** The whole 3D scene. Everything airhands-specific is <Stage>, <Interactive>, <HandOverlay>. */
interface TrashState {
  show: boolean
  over: boolean
}

interface SceneProps {
  video: React.RefObject<HTMLVideoElement | null>
  ar: boolean
  inertia: boolean
  models: DroppedModel[]
  trash: React.RefObject<HTMLDivElement | null>
  onTrash: (state: TrashState) => void
  onRemove: (id: number) => void
}

function Scene({ video, ar, inertia, models, trash, onTrash, onRemove }: SceneProps) {
  // Remove a dropped model: pinch it and let go over the bin.
  const holding = useRef(false)
  const over = useRef(false)
  useGesture('grab:update', (e) => {
    if (!holding.current) return
    const r = trash.current?.getBoundingClientRect()
    const x = e.position.x * window.innerWidth // hand positions are in viewport space (0..1)
    const y = e.position.y * window.innerHeight
    const inside = !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    if (inside !== over.current) {
      over.current = inside
      onTrash({ show: true, over: inside })
    }
  })

  const geometries = useMemo(() => SHAPES.map((s) => s.make()), [])
  const groups = useRef<(Group | null)[]>([])

  // Raw gesture events are one hook away: point to reset everything.
  useGesture('point:start', () => {
    groups.current.forEach((g, i) => {
      g?.position.set(...(HOMES[i] ?? [0, 0, 0]))
      g?.rotation.set(0, 0, 0)
      g?.scale.setScalar(1)
    })
  })

  return (
    <>
      <color attach="background" args={['#02050a']} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} />
      <Stage minScale={0.4} maxScale={3} depth inertia={inertia}>
        <ResetOnPoint groups={groups} />
        {/* Two fists pulled apart take it apart: `explode` on the object's gestures. */}
        <Interactive ref={(g) => void (groups.current[SHAPES.length] = g)} position={[0, 1.55, 0]} glow gestures={{ explode: true }}>
          <Reactor />
        </Interactive>
        {SHAPES.map((s, i) => (
          <Interactive key={s.color} ref={(g) => void (groups.current[i] = g)} position={[s.x, 0, 0]} glow>
            <Hologram geometry={geometries[i]!} color={s.color} />
          </Interactive>
        ))}
        {/* Dropped .glb files: <Model> loads, centers and scales them; <Interactive> makes them grabbable. */}
        {models.map((m) => (
          <Interactive
            key={m.id}
            position={[m.x, -1.5, 0]}
            glow
            gestures={{ explode: true }}
            onSelect={(i) => {
              if (i !== 'grab') return
              holding.current = true
              onTrash({ show: true, over: false })
            }}
            onRelease={(i) => {
              if (i !== 'grab') return
              const drop = over.current
              holding.current = false
              over.current = false
              onTrash({ show: false, over: false })
              if (drop) onRemove(m.id) // <Model> frees its geometry and materials when it unmounts
            }}
          >
            <Model src={m.file} look="hologram" color="#4ade80" />
          </Interactive>
        ))}
      </Stage>
      <HandOverlay depth={3} />
      <AdaptiveQuality />
      {ar && <VideoBackground video={video} />}
    </>
  )
}

function Status() {
  const { status, error } = useAirHandsStatus()
  // One element that stays mounted, so screen readers announce each change.
  return (
    <div role="status" className={status === 'error' ? 'err' : undefined}>
      {status === 'error' ? `Could not start: ${error?.message}` : status === 'starting' ? 'Loading model and requesting camera…' : status}
    </div>
  )
}

function App() {
  const video = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)
  const [ar, setAr] = useState(false)
  const [inertia, setInertia] = useState(false) // throwing physics: an SDK option, off unless asked for
  const [models, setModels] = useState<DroppedModel[]>([])
  const nextId = useRef(0)
  const trash = useRef<HTMLDivElement>(null)
  const [trashState, setTrashState] = useState<TrashState>({ show: false, over: false })

  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(glb|gltf)$/i.test(f.name))
      if (file) setModels((m) => [...m, { id: nextId.current++, file, x: (Math.random() - 0.5) * 3.2 }])
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  return (
    <AirHandsProvider video={video} enabled={started} camera={{ width: 1280, height: 720 }} view={{ fit: ar ? 'cover' : 'stretch' }}>
      <div className="canvas">
        <Canvas camera={{ position: [0, 0, 5], fov: 50 }} dpr={[1, 2]}>
          <Scene video={video} ar={ar} inertia={inertia} models={models} trash={trash} onTrash={setTrashState} onRemove={(id) => setModels((ms) => ms.filter((m) => m.id !== id))} />
        </Canvas>
      </div>
      <video ref={video} playsInline muted style={{ display: started ? 'block' : 'none', opacity: ar ? 0 : undefined }} />
      <div className="hud">
        <header className="top">
          <a className="back" href="gallery.html">airhands examples</a>
          <h1>React Three Fiber</h1>
        </header>
        <section className="panel">
          <h2>Status</h2>
          <Status />
        </section>
        <section className="panel">
          <h2>View</h2>
          <label>
            <input type="checkbox" checked={ar} onChange={(e) => setAr(e.target.checked)} /> Camera backdrop <span className="k">AR mode</span>
          </label>
          <label>
            <input type="checkbox" checked={inertia} onChange={(e) => setInertia(e.target.checked)} /> Throwing physics <span className="k">release while moving fast</span>
          </label>
        </section>
        <section className="panel help">
          Drop a <b>.glb</b> file on the page to add it. Pinch it and release over the bin to remove it.
        </section>
        <section className="panel">
          <h2>Gestures</h2>
          <ul className="vocab">
            <li><i className="g g-pinch" /><div><b>Pinch and drag</b><span>Moves. Toward the camera brings it closer.</span></div></li>
            <li><i className="g g-fist" /><div><b>Fist and drag</b><span>Rotates.</span></div></li>
            <li><i className="g g-two" /><div><b>Two fists apart</b><span>Explodes the reactor.</span></div></li>
            <li><i className="g g-point" /><div><b>Point</b><span>Resets.</span></div></li>
          </ul>
          <p className="help" style={{ margin: '14px 0 0' }}>
            <a href="./">Plain three.js version</a>
          </p>
        </section>
      </div>
      <div ref={trash} id="trash" hidden={!trashState.show} className={trashState.over ? 'over' : ''}>
        Release to remove
      </div>
      {!started && (
        <div className="center">
          <div className="intro">
            <i className="g g-pinch mark" />
            <h2>React Three Fiber</h2>
            <p>The playground as components: AirHandsProvider, Interactive and Model.</p>
            <div className="actions">
              <button className="primary" onClick={() => setStarted(true)}>Start camera</button>
            </div>
            <div id="status">Loads a 10 MB hand-tracking model on first start. Video never leaves this browser.</div>
          </div>
        </div>
      )}
    </AirHandsProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
