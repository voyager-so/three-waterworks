import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Component, StrictMode, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Color, Vector3, WebGPURenderer } from 'three/webgpu'
import { createOceanSky } from 'three-waterworks'
import { Bluewater, Coast, Float, Ocean, River, WaterLightingProvider, createWaterRenderer, useWater, type WaterKind } from 'three-waterworks/react'

const lighting = { sun: { direction: new Vector3(-.12, .19, -1), color: new Color(0xffdaaa), intensity: 4 } }
const floatOptions = { mass: 145 }
const beach = (_x: number, z: number) => .18 * (z - 4)
const oceanOptions = { volumetricSky: true, windRipples: true }
const buoy = <Float position={[0, .04, 1]} options={floatOptions}>
  <mesh><cylinderGeometry args={[.47, .56, .58, 24]} /><meshStandardMaterial color="#ef591c" /></mesh>
  <mesh position={[0, .28, 0]}><cylinderGeometry args={[.23, .46, .28, 24]} /><meshStandardMaterial color="#fff2db" /></mesh>
  <mesh position={[0, .52, 0]}><cylinderGeometry args={[.12, .22, .4, 24]} /><meshStandardMaterial color="#ef591c" /></mesh>
  <mesh position={[0, .76, 0]}><sphereGeometry args={[.1]} /><meshBasicMaterial color="#ffffbd" /></mesh>
</Float>
const riverGrid = { width: 48, height: 96, dx: .25 }
const riverOptics = { reflections: false, transmission: false, upstreamExtension: 46, downstreamExtension: 14 }
const bankRocks = [
  [-5.7,.1,1.5,1.25], [-6.3,.15,-2,1.65], [-5.85,.02,-4.2,1], [-6.35,.02,-8,1.52],
  [5.8,.06,3,1.1], [5.9,.16,-.8,1.55], [6.2,.07,-4,1.27], [6.1,.04,-8.7,1.45],
  [-6.1,.04,-15,1.2], [6.25,.04,-16,1.3],
] as const
const camera = { position: [2.8, 2, 7] as [number, number, number], fov: 49, far: 1500 }
const aim = ({ camera }: { camera: { lookAt(x: number, y: number, z: number): void } }) => camera.lookAt(-3, .35, -5)

class WaterError extends Component<{children: ReactNode}, {message?: string}> {
  state: {message?: string} = {}
  static getDerivedStateFromError(error: Error) { return { message: error.message } }
  render() { return this.state.message ? <p role="alert">{this.state.message}</p> : this.props.children }
}

function Status({change}: {change: (status: string) => void}) {
  const kind = useWater()?.kind
  useEffect(() => { if (kind) change(kind + ' ready') }, [change, kind])
  return null
}

function Sky() {
  const scene = useThree(state => state.scene)
  const sky = useRef<ReturnType<typeof createOceanSky> | null>(null)
  useLayoutEffect(() => {
    const atmosphere = createOceanSky(scene, { style: 'day', lighting })
    sky.current = atmosphere
    return () => { sky.current = null; atmosphere.dispose() }
  }, [scene])
  useFrame(({ gl, clock }) => {
    if (gl instanceof WebGPURenderer) sky.current?.update(gl, clock.elapsedTime)
  }, -1)
  return null
}

function App() {
  const [kind, setKind] = useState<WaterKind>('ocean')
  const [show, setShow] = useState(true)
  const [status, setStatus] = useState('Starting WebGPU')
  const progress = <Status change={setStatus} />
  return <main>
    <header>
      <label>Water <select value={kind} onChange={e => { setStatus('Loading water'); setKind(e.target.value as WaterKind) }}>
        <option value="ocean">Coastal ocean</option>
        <option value="bluewater">Open ocean</option>
        <option value="coast">Beach</option>
        <option value="river">River</option>
      </select></label>
      <button onClick={() => { setShow(!show); setStatus(show ? 'Water unloaded' : 'Loading water') }}>
        {show ? 'Unload water' : 'Load water'}
      </button>
      <output>{status}</output>
    </header>
    <WaterError><Canvas gl={createWaterRenderer} camera={camera} onCreated={aim} dpr={1}>
      <color attach="background" args={['#728e9c']} />
      <hemisphereLight args={[0xf3faff, 0x496978, 2.3]} />
      <directionalLight position={[-1.2, 1.9, -10]} color={0xffecd3} intensity={2.8} />
      <WaterLightingProvider lighting={lighting}>
        {show && (kind === 'river' || kind === 'coast') && <Sky />}
        {show && (kind === 'ocean' ? <Ocean look="tropical" quality="high" options={oceanOptions}>
          {buoy}
          {progress}
        </Ocean> : kind === 'bluewater' ? <Bluewater look="tropical" quality="medium">{buoy}{progress}</Bluewater>
          : kind === 'coast' ? <Coast terrain={beach} quality="high">
            <mesh rotation={[-Math.PI / 2 - Math.atan(.18), 0, 0]} position={[0, 0, 4]}>
              <planeGeometry args={[120, 120]} /><meshStandardMaterial color="#dfbd8c" />
            </mesh>
            {progress}
          </Coast>
          : <River simulation={riverGrid} options={riverOptics}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.42, 0]}>
              <planeGeometry args={[200, 200]} /><meshStandardMaterial color="#656e4c" />
            </mesh>
            <fog attach="fog" args={['#efcabb', 8, 40]} />
            {bankRocks.map(([x, y, z, scale]) =>
              <mesh key={z} position={[x, y, z]} rotation={[.19, z, .26]} scale={[scale, scale * .48, scale * .88]}>
                <dodecahedronGeometry args={[1, 0]} /><meshStandardMaterial color={x < 0 ? '#687575' : '#938f77'} />
              </mesh>
            )}
            {progress}
          </River>)}
      </WaterLightingProvider>
    </Canvas></WaterError>
  </main>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
