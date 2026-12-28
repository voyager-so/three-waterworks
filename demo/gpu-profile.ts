import { GPUTimer, HalfFloatType, InspectorBase, RenderTarget, type Camera, type Scene, type WebGPURenderer } from 'three/webgpu'

export interface ProfileOptions {
  frames?: number
  warmup?: number
}

type Timing = ReturnType<GPUTimer['end']>
type Ticket = { name: string, result: Timing }
type Frame = () => void

function limits({ frames = 30, warmup = 8 }: ProfileOptions) {
  if (!Number.isSafeInteger(frames) || frames < 1 || !Number.isSafeInteger(warmup) || warmup < 0) {
    throw RangeError('Invalid GPU sample count')
  }
  return { frames, warmup }
}

function summarize(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  return {
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    p50: sorted[Math.ceil(.5 * values.length) - 1],
    p95: sorted[Math.ceil(.95 * values.length) - 1],
    zeros: values.filter(n => n === 0).length,
    samples: values,
  }
}

// The public inspector callbacks enclose each renderer.compute or render
// pass. A compute list shares one pass, e.g. both axes of one inverse FFT.
class Timings extends InspectorBase {
  private stack: { name: string, timer: GPUTimer }[] = []
  readonly tickets: Ticket[] = []
  start(name: string) {
    const timer = new GPUTimer(this.getRenderer())
    timer.begin()
    this.stack.push({ name, timer })
  }
  stop() {
    const item = this.stack.pop()
    if (!item) throw Error('Unbalanced GPU timer callbacks')
    this.tickets.push({ name: item.name, result: item.timer.end() })
  }
  close() {
    while (this.stack.length) this.stop()
  }
  override beginCompute(_id: string, nodes: Parameters<InspectorBase['beginCompute']>[1]) {
    const list = Array.isArray(nodes) ? nodes : [nodes]
    const ocean = list.length === 18 && [5,11,17].every(i => list[i].name === 'Resolve ocean displacement and normal')
    const group = ocean ? 'Three ocean bands (18 dispatches)' : list.map(n => n.name || 'unnamed').join(' + ')
    this.start('compute / ' + group)
  }
  override finishCompute() { this.stop() }
  override beginRender() { this.start('render / level ' + this.stack.length) }
  override finishRender() { this.stop() }
}

function capture(renderer: WebGPURenderer, frame: Frame) {
  const saved = renderer.inspector
  const inspector = new Timings()
  renderer.inspector = inspector
  try {
    inspector.start('frame')
    frame()
  } finally {
    try { inspector.close() } finally {
      renderer.inspector = saved
      inspector.dispose()
    }
  }
  return inspector.tickets
}

function adapter(renderer: WebGPURenderer) {
  const info = (renderer.backend as unknown as { device?: GPUDevice }).device?.adapterInfo
  if (!info) return undefined
  const { vendor, architecture, description } = info
  const software = info.isFallbackAdapter || /swiftshader|lavapipe|llvmpipe/i.test(architecture + ' ' + description)
  return { vendor, architecture, description, software }
}

function check(renderer: WebGPURenderer) {
  if (!renderer.frameAutoUpdate) throw Error('GPU profile needs three.js frame auto-update')
  if (typeof document !== 'undefined' && document.hidden) throw Error('Keep this tab visible')
}

// r188 resolves its query pool during animation-frame updates. Abort a
// hidden-tab measurement instead of waiting indefinitely for its next RAF.
async function collect(tickets: Ticket[]) {
  const data = read(tickets)
  if (typeof document === 'undefined') return data
  let hide!: () => void
  const hidden = new Promise<never>((_, reject) => {
    hide = () => { if (document.hidden) reject(Error('GPU profile tab hidden')) }
    document.addEventListener('visibilitychange', hide)
  })
  try { return await Promise.race([data, hidden]) } finally {
    document.removeEventListener('visibilitychange', hide)
  }
}

async function read(tickets: Ticket[]) {
  const frame = new Map<string, { ms: number, count: number }>()
  for (const { name, result } of tickets) {
    const stamp = await result
    if (!stamp || stamp.start == null || stamp.end == null || !Number.isFinite(stamp.delta) || stamp.delta < 0) {
      throw Error('Missing GPU timestamps for ' + name)
    }
    const row = frame.get(name) ?? { ms: 0, count: 0 }
    row.ms += stamp.delta
    row.count++
    frame.set(name, row)
  }
  return frame
}

/** GPU timings for the actual manual-mode frame. The outer timing spans
 * first-to-last timestamped passes, including gaps. Render levels overlap.
 * Results are milliseconds. Keep the browser tab visible. */
export async function profileGPU(renderer: WebGPURenderer, frame: Frame, options: ProfileOptions = {}) {
  const { frames, warmup } = limits(options)
  if (!renderer.hasFeature('timestamp-query')) return { supported: false as const }
  const width = renderer.domElement.width, height = renderer.domElement.height
  const samples = new Map<string, { ms: number[], calls: number[] }>()
  for (let i = -warmup; i < frames; i++) {
    check(renderer)
    const timings = await collect(capture(renderer, frame))
    if (i < 0) continue
    if (renderer.domElement.width !== width || renderer.domElement.height !== height) {
      throw Error('Canvas resized during GPU profile')
    }
    for (const [name, { ms, count }] of timings) {
      const bucket = samples.get(name) ?? { ms: [], calls: [] }
      bucket.ms.push(ms)
      bucket.calls.push(count)
      samples.set(name, bucket)
    }
  }
  const timings = Object.fromEntries(Array.from(samples, ([name, bucket]) =>
    [name, { ...summarize(bucket.ms), calls: bucket.calls }]))
  return { supported: true as const, adapter: adapter(renderer), frames, warmup, width, height, timings }
}

/** Isolate draw work with paired, frozen-scene replays. No simulation,
 * probe sampling or FFT dispatch takes place during these comparisons. */
export async function profileOceanLayers(renderer: WebGPURenderer, scene: Scene, camera: Camera,
  options: ProfileOptions = {}) {
  const { frames, warmup } = limits(options)
  if (!renderer.hasFeature('timestamp-query')) return { supported: false as const }
  const sky = scene.getObjectByName('Marine atmosphere')
  const ocean = scene.getObjectByName('Spectral ocean')
  if (!sky || !ocean) throw Error('Expected a prepared spectral scene')
  const names = new Set(['Crest spindrift', 'Crest droplets', 'Bow spray', 'Bow mist', 'Breaking bow shoulder'])
  const particles = scene.children.filter(obj => names.has(obj.name))
  const children = scene.children.slice()
  const visible = children.map(obj => obj.visible)
  const cameraPose = camera.matrixWorld.clone(), projection = camera.projectionMatrix.clone()
  const cases = ['full', 'noParticles', 'noSky', 'surfaceOnly', 'skyOnly', 'empty'] as const
  type Variant = typeof cases[number]
  const samples = new Map<Variant, number[]>(cases.map(key => [key, []]))
  if (renderer.getRenderTarget()) throw Error('Expected the default canvas target')
  const width = renderer.domElement.width, height = renderer.domElement.height
  // Match the lab's linear 16-bit scene target. Avoid the subsequent
  // colour-conversion draw and the gap between its queue submissions.
  const target = new RenderTarget(width, height, { type: HalfFloatType, samples: renderer.samples })
  function replay(mode: Variant) {
    try {
      for (const obj of children) {
        if ((mode === 'noParticles' && particles.includes(obj)) ||
            (mode === 'noSky' && obj === sky) ||
            (mode === 'surfaceOnly' && obj !== ocean) ||
            (mode === 'skyOnly' && obj !== sky) || mode === 'empty') obj.visible = false
      }
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
    } finally {
      renderer.setRenderTarget(null)
      children.forEach((obj, i) => obj.visible = visible[i])
    }
  }
  try {
    for (let i = -warmup; i < frames; i++) {
      // Rotate the order to reduce consistent bias from pipeline state.
      for (let j = 0; j < cases.length; j++) {
        check(renderer)
        if (width !== renderer.domElement.width || height !== renderer.domElement.height ||
            !camera.matrixWorld.equals(cameraPose) || !camera.projectionMatrix.equals(projection) ||
            scene.children.length !== children.length ||
            children.some((obj, k) => scene.children[k] !== obj || obj.visible !== visible[k])) {
          throw Error('Scene changed during layer profile')
        }
        const mode = cases[(j + i + warmup) % cases.length]
        const timer = new GPUTimer(renderer)
        timer.begin()
        let result: Timing
        try { replay(mode) } finally { result = timer.end() }
        const values = await collect([{ name: mode, result }])
        if (i >= 0) samples.get(mode)!.push(values.get(mode)!.ms)
      }
    }
  } finally {
    target.dispose()
  }
  const delta = (a: Variant, b: Variant) =>
    summarize(samples.get(a)!.map((v, i) => v - samples.get(b)![i]))
  return {
    supported: true as const, adapter: adapter(renderer), frames, warmup, width, height,
    variants: Object.fromEntries(Array.from(samples, ([name, values]) => [name, summarize(values)])),
    deltas: {
      particles: delta('full', 'noParticles'),
      atmosphere: delta('full', 'noSky'),
      waterAndReflectedSky: delta('surfaceOnly', 'empty'),
    },
  }
}
