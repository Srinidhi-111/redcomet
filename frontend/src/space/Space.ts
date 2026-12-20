import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { cloudFrag, galaxyFrag, galaxyVert, glowFrag, glowVert, planetFrag, puffFrag, quadVert, skyFrag } from './shaders'
import type { SpaceApi, SpaceOptions, Stop } from './types'

type V3 = [number, number, number]
type Place = Exclude<Stop, 'menu'>

// Where the camera stands and what it looks at, for each stop.
const VIEWS: Record<Stop, { p: V3; t: V3 }> = {
  menu: { p: [0, 0, 0], t: [0, 0, -50] },
  home: { p: [-6, -5, -10], t: [-12, -9, -35] },
  patterns: { p: [-30, 14, -70], t: [-47, 23, -100] },
  scam: { p: [6, 11, -58], t: [8, 7, -78] },
  investigation: { p: [40, -9, -62], t: [52, -14, -95] },
  decision: { p: [8, 2, -34], t: [14, 4, -52] },
}

// What you can click in the open sky: where its label floats, and a click area around the object.
const ANCHORS: Record<Place, { label: V3; hit: V3; r: number }> = {
  home: { label: [-14, -8, -32], hit: [-21, -17, -32], r: 13 },
  patterns: { label: [-47, 10, -100], hit: [-47, 23, -100], r: 22 },
  scam: { label: [-3, 12.5, -78], hit: [8, 13, -78], r: 5 },
  investigation: { label: [62, -22, -95], hit: [52, -14, -95], r: 26 },
  decision: { label: [19, -4.5, -52], hit: [19, 5, -52], r: 11 },
}

const FLIGHT_MS = 3400
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10) // starts and ends very gently
const PLACES = Object.keys(ANCHORS) as Place[]

type Meteor = { mesh: THREE.Mesh; head: THREE.Sprite; mat: THREE.MeshBasicMaterial; hm: THREE.SpriteMaterial; at: number; life: number; x: number; y: number; vx: number; vy: number }

export class SpaceScene implements SpaceApi {
  private r: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(58, 1, 0.1, 1500)
  private composer: EffectComposer | null = null
  private coarse: boolean
  private reduced: boolean
  private dpr: number
  private baseFov = 58
  private raf = 0
  private last = 0
  private lastDraw = 0
  private dead = false
  private halfOk: boolean
  private current: Stop = 'menu'
  private hover: Place | null = null

  private bg = new THREE.Group() // sky and stars: follows the camera, so they stay far away
  private spinners: THREE.Object3D[] = []
  private planets: THREE.Mesh[] = []
  private clouds: THREE.Mesh[] = []
  private belt: { mesh: THREE.InstancedMesh; spin: Float32Array; base: THREE.Matrix4[]; pos: THREE.Vector3[]; sc: THREE.Vector3[]; rot: THREE.Euler[] } | null = null
  private comet!: THREE.Group

  private meteorLayer = new THREE.Group() // sits in front of the camera
  private meteors: Meteor[] = []
  private tails!: { red: THREE.CanvasTexture; blue: THREE.CanvasTexture }
  private shakeAt = -1

  private pos = new THREE.Vector3()
  private quat = new THREE.Quaternion()
  private flight: null | { t0: number; p0: THREE.Vector3; q0: THREE.Quaternion; p1: THREE.Vector3; q1: THREE.Quaternion; done: () => void } = null
  private px = 0
  private py = 0
  private sx = 0
  private sy = 0
  private tmpCam = new THREE.PerspectiveCamera()
  private ray = new THREE.Raycaster()
  private seed = 7
  private disposables: { dispose(): void }[] = []

  constructor(private canvas: HTMLCanvasElement, private opts: SpaceOptions) {
    this.coarse = matchMedia('(pointer: coarse)').matches || innerWidth < 760
    this.reduced = opts.reduced
    this.dpr = Math.min(devicePixelRatio || 1, this.coarse ? 1.5 : 2)
    this.r = new THREE.WebGLRenderer({ canvas, antialias: !this.coarse, powerPreference: 'high-performance' })
    this.r.setPixelRatio(this.dpr)
    this.r.toneMapping = THREE.NeutralToneMapping
    this.halfOk = this.r.extensions.has('EXT_color_buffer_float') || this.r.extensions.has('EXT_color_buffer_half_float')
    this.scene.background = new THREE.Color('#03050b')
    this.scene.add(this.cam)
    this.cam.add(this.meteorLayer)

    this.build()
    this.resize()
    this.setPose('menu')
    if (!this.coarse) {
      this.composer = new EffectComposer(this.r)
      this.composer.setPixelRatio(this.dpr)
      this.composer.addPass(new RenderPass(this.scene, this.cam))
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.5, 0.72))
      this.composer.addPass(new OutputPass())
      this.resize()
    }

    addEventListener('resize', this.resize)
    addEventListener('pointermove', this.onPointer)
    canvas.addEventListener('click', this.onClick)
    canvas.addEventListener('webglcontextlost', this.onLost)
    this.raf = requestAnimationFrame(this.loop)
  }

  // ---------- building the scene ----------
  private rnd() { return (this.seed = (this.seed * 16807) % 2147483647) / 2147483647 }

  /** Draw a shader once into a texture (on the graphics card). */
  private bake(w: number, h: number, frag: string, uniforms: Record<string, THREE.IUniform> = {}) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: this.halfOk ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
    })
    const mat = new THREE.ShaderMaterial({ vertexShader: quadVert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat)
    const s = new THREE.Scene(); s.add(quad)
    this.r.setRenderTarget(rt)
    this.r.render(s, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1))
    this.r.setRenderTarget(null)
    quad.geometry.dispose(); mat.dispose()
    this.disposables.push(rt)
    return rt
  }

  private dotTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64
    const g = c.getContext('2d')!, q = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    q.addColorStop(0, '#fff'); q.addColorStop(0.3, 'rgba(255,255,255,.8)'); q.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = q; g.fillRect(0, 0, 64, 64)
    const t = new THREE.CanvasTexture(c); this.disposables.push(t); return t
  }

  private tailTexture(stops: [number, string][]) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 8
    const g = c.getContext('2d')!, q = g.createLinearGradient(0, 0, 256, 0)
    for (const [at, col] of stops) q.addColorStop(at, col)
    g.fillStyle = q; g.fillRect(0, 0, 256, 8)
    const t = new THREE.CanvasTexture(c); this.disposables.push(t); return t
  }

  private build() {
    const Q = this.coarse
      ? { stars: [2600, 500, 90, 24], band: 2200, seg: 48, tex: [512, 256], sky: [1024, 512], rocks: 90, puffs: 10, puff: 256 }
      : { stars: [8000, 1300, 200, 40], band: 5000, seg: 96, tex: [1024, 512], sky: [2048, 1024], rocks: 240, puffs: 18, puff: 512 }
    const dot = this.dotTexture()
    this.tails = {
      red: this.tailTexture([[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,120,90,.9)'], [1, 'rgba(255,40,60,0)']]),
      blue: this.tailTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(170,200,255,.8)'], [1, 'rgba(120,160,255,0)']]),
    }

    // light
    this.scene.add(new THREE.AmbientLight(0x40507a, 0.22))
    const sun = new THREE.DirectionalLight(0xdbe6ff, 3.4); sun.position.set(9, 4, -3); this.scene.add(sun)
    const sunDir = sun.position.clone().normalize()

    // sky (the nebula band)
    const skyRT = this.bake(Q.sky[0], Q.sky[1], skyFrag)
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 32), new THREE.MeshBasicMaterial({ map: skyRT.texture, side: THREE.BackSide, depthWrite: false, fog: false }))
    sky.rotation.y = Math.PI / 2; sky.renderOrder = -10; sky.frustumCulled = false
    this.disposables.push(sky.geometry, sky.material as THREE.Material)
    this.bg.add(sky); this.scene.add(this.bg)

    // stars on a far shell
    const dir = () => { let x, y, z, l; do { x = this.rnd() * 2 - 1; y = this.rnd() * 2 - 1; z = this.rnd() * 2 - 1; l = x * x + y * y + z * z } while (l > 1 || l < 0.01); const k = 1 / Math.sqrt(l); return [x * k, y * k, z * k] as V3 }
    const stars = (n: number, size: number, color: number, op: number, pick?: (d: V3) => boolean) => {
      const a: number[] = []
      while (a.length < n * 3) { const d = dir(); if (pick && !pick(d)) continue; const R = 500 + this.rnd() * 150; a.push(d[0] * R, d[1] * R, d[2] * R) }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3))
      const m = new THREE.PointsMaterial({ map: dot, color, size: size * 2.2, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false })
      const p = new THREE.Points(g, m); p.frustumCulled = false; this.bg.add(p); this.disposables.push(g, m)
    }
    const bandN = new THREE.Vector3(-0.45, 0.89, 0.08).normalize()
    stars(Q.stars[0], 0.7, 0xaebbe0, 0.7); stars(Q.stars[1], 1.2, 0xe6edff, 0.9); stars(Q.stars[2], 1.8, 0xffd2a0, 0.9); stars(Q.stars[3], 3.4, 0xbfd4ff, 1)
    stars(Q.band, 0.65, 0x9fb2e8, 0.6, (d) => this.rnd() < Math.exp(-Math.pow(bandN.x * d[0] + bandN.y * d[1] + bandN.z * d[2], 2) / 0.03))

    // planets
    const glow = (m: THREE.Mesh, rad: number, color: number, k: number) => {
      const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: glowVert, fragmentShader: glowFrag,
        uniforms: { c: { value: new THREE.Color(color) }, k: { value: k }, L: { value: sunDir } } })
      const a = new THREE.Mesh(new THREE.SphereGeometry(rad * 1.05, Q.seg, Q.seg), mat)
      a.position.copy(m.position); this.scene.add(a); this.disposables.push(a.geometry, mat)
    }
    const surface = (stops: [number, string][], scale: number, o: { band?: number; mode?: number; polar?: number } = {}) => this.bake(Q.tex[0], Q.tex[1], planetFrag, {
      uC: { value: stops.map((s) => new THREE.Color(s[1])) }, uP: { value: stops.map((s) => s[0]) },
      uScale: { value: scale }, uBand: { value: o.band ?? 0 }, uMode: { value: o.mode ?? 0 }, uPolar: { value: o.polar ?? 0 },
    }).texture
    const planet = (x: number, y: number, z: number, size: number, map: THREE.Texture, atm: number, k: number, emissive?: THREE.Texture) => {
      const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.95, ...(emissive ? { emissive: new THREE.Color(0xc4401f), emissiveIntensity: 0.55, emissiveMap: emissive } : {}) })
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, Q.seg, Q.seg), mat)
      m.position.set(x, y, z); m.rotation.set(0.3, 1, 0.25); this.scene.add(m); this.planets.push(m)
      this.disposables.push(m.geometry, mat); glow(m, size, atm, k); return m
    }
    // Home: an ocean world with continents, polar caps and a turning cloud layer
    const home = planet(-21, -17, -32, 13, surface([[0, '#06152f'], [0.46, '#0d4378'], [0.5, '#2a7aa5'], [0.54, '#6f8c5b'], [1, '#a9a58a']], 2.0, { polar: 1 }), 0x6fa8ff, 1.4)
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, alphaMap: this.bake(Q.tex[0], Q.tex[1], cloudFrag).texture, transparent: true, opacity: 0.85, depthWrite: false, roughness: 1 })
    const cloud = new THREE.Mesh(new THREE.SphereGeometry(13.2, Q.seg, Q.seg), cloudMat)
    cloud.position.copy(home.position); cloud.rotation.copy(home.rotation); this.scene.add(cloud); this.clouds.push(cloud); this.disposables.push(cloud.geometry, cloudMat)
    // a cratered moon
    planet(-10, -2.5, -40, 1.5, surface([[0, '#2b2d33'], [0.5, '#7d828c'], [0.7, '#9a9ea6'], [0.9, '#b9bdc4'], [1, '#c9ccd2']], 3, { mode: 3 }), 0xaab8d8, 0.5)
    // Decision: a banded gas giant with rings
    const giant = planet(19, 5, -52, 5.2, surface([[0, '#3a4170'], [0.3, '#5f72ad'], [0.5, '#a9bbdc'], [0.72, '#7872b0'], [1, '#d6def0']], 1, { mode: 2, band: 5 }), 0x8c9dff, 1.2)
    for (const [a, b, o] of [[6.8, 7.3, 0.5], [7.6, 9.4, 0.28], [9.7, 9.9, 0.45]]) {
      const geo = new THREE.RingGeometry(a, b, 160), mat = new THREE.MeshBasicMaterial({ color: 0xaebde0, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false })
      const ri = new THREE.Mesh(geo, mat); ri.position.copy(giant.position); ri.rotation.set(-1.32, 0.25, 0); this.scene.add(ri); this.disposables.push(geo, mat)
    }
    // The Scam: a dark world with glowing red cracks
    planet(8, 13, -78, 2.8, surface([[0, '#07070c'], [0.5, '#16141f'], [0.75, '#35303f'], [0.9, '#35303f'], [1, '#35303f']], 3), 0xb84a34, 0.45,
      surface([[0, '#000000'], [0.25, '#000000'], [0.5, '#000000'], [0.75, '#000000'], [1, '#000000']], 3, { mode: 1 }))

    // Patterns: a spiral galaxy (it turns slowly)
    {
      const G = new THREE.Group(), R = 27
      const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: galaxyVert, fragmentShader: galaxyFrag })
      const geo = new THREE.PlaneGeometry(R * 2, R * 2); const disc = new THREE.Mesh(geo, mat); G.add(disc)
      const cm = new THREE.SpriteMaterial({ map: dot, color: 0xffdcae, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending })
      const core = new THREE.Sprite(cm); core.scale.set(7, 5, 1); G.add(core)
      G.position.set(-47, 23, -100); G.rotation.set(-0.78, 0.28, 0.42); this.scene.add(G)
      this.spinners.push(disc); this.disposables.push(geo, mat, cm)
    }

    // Investigation: a nebula you can fly into, made of soft cloud puffs
    {
      const C = new THREE.Vector3(...ANCHORS.investigation.hit)
      const puffs = [0, 1, 2].map((i) => this.bake(Q.puff, Q.puff, puffFrag, { uSeed: { value: i * 7.3 + 1.1 } }).texture)
      const tints = [0x2fb6d6, 0x7a5cf0, 0xe0508f, 0x4b7be8]
      for (let i = 0; i < Q.puffs; i++) {
        const m = new THREE.SpriteMaterial({ map: puffs[i % 3], color: tints[i % 4], transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending, rotation: this.rnd() * 6.28 })
        const s = new THREE.Sprite(m); const k = 18 + this.rnd() * 18
        s.scale.set(k, k * (0.65 + this.rnd() * 0.3), 1)
        s.position.set(C.x + (this.rnd() - 0.5) * 44, C.y + (this.rnd() - 0.5) * 20, C.z + (this.rnd() - 0.5) * 18)
        this.scene.add(s); this.disposables.push(m)
      }
      const a: number[] = []
      for (let i = 0; i < 260; i++) a.push(C.x + (this.rnd() - 0.5) * 50, C.y + (this.rnd() - 0.5) * 24, C.z + (this.rnd() - 0.5) * 20)
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3))
      const m = new THREE.PointsMaterial({ map: dot, color: 0xdbe6ff, size: 3, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false })
      this.scene.add(new THREE.Points(g, m)); this.disposables.push(g, m)
    }

    // an asteroid belt drifting across the middle distance
    {
      const geo = new THREE.IcosahedronGeometry(1, 1)
      const p = geo.attributes.position
      for (let i = 0; i < p.count; i++) { // the same bump for the same corner, so the rock has no cracks
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.22 * Math.sin(x * 5.1 + y * 3.7) * Math.cos(z * 4.3 + x * 2.1)
        p.setXYZ(i, x * k, y * k, z * k)
      }
      geo.computeVertexNormals()
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true })
      const mesh = new THREE.InstancedMesh(geo, mat, Q.rocks)
      const base: THREE.Matrix4[] = [], pos: THREE.Vector3[] = [], sc: THREE.Vector3[] = [], rot: THREE.Euler[] = [], spin = new Float32Array(Q.rocks * 3)
      const col = new THREE.Color()
      for (let i = 0; i < Q.rocks; i++) {
        const t = this.rnd() * 2 - 1
        pos.push(new THREE.Vector3(t * 46 + (this.rnd() - 0.5) * 8, -5 + t * 6 + 3 * (1 - t * t) + (this.rnd() - 0.5) * 6, -46 - t * 12 + (this.rnd() - 0.5) * 8))
        const a = 0.2 + Math.pow(this.rnd(), 2.5) * 0.9
        sc.push(new THREE.Vector3(a, a * (0.6 + this.rnd() * 0.4), a * (0.7 + this.rnd() * 0.3)))
        rot.push(new THREE.Euler(this.rnd() * 6, this.rnd() * 6, this.rnd() * 6))
        spin.set([(this.rnd() - 0.5) * 0.6, (this.rnd() - 0.5) * 0.6, (this.rnd() - 0.5) * 0.6], i * 3)
        base.push(new THREE.Matrix4())
        const g = 0.35 + this.rnd() * 0.3; mesh.setColorAt(i, col.setRGB(g * 1.05, g, g * 0.9))
      }
      mesh.frustumCulled = false; this.scene.add(mesh); this.disposables.push(geo, mat)
      this.belt = { mesh, spin, base, pos, sc, rot }
      this.updateBelt(0)
    }

    // a comet: a bright head with a tapered tail
    this.comet = new THREE.Group(); this.scene.add(this.comet)
    const streak = (from: THREE.Vector3, to: THREE.Vector3, wid: number, tint: number) => {
      const len = from.distanceTo(to)
      const geo = this.tailGeometry(len, wid * 1.2)
      const mat = new THREE.MeshBasicMaterial({ map: this.tails.red, color: tint, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      const a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat); b.rotation.x = Math.PI / 2; a.add(b)
      a.position.copy(from); a.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), to.clone().sub(from).normalize()); this.comet.add(a)
      const hm = new THREE.SpriteMaterial({ map: dot, color: tint === 0xffffff ? 0xffd6dc : 0xcdd8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
      const head = new THREE.Sprite(hm); head.scale.setScalar(wid * 16); head.position.copy(from); this.comet.add(head)
      const core = new THREE.Mesh(new THREE.SphereGeometry(wid * 1.4, 16, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.2, 2.6) }))
      core.position.copy(from); this.comet.add(core)
      this.disposables.push(geo, mat, hm, core.geometry, core.material as THREE.Material)
    }
    streak(new THREE.Vector3(3, 3.2, -30), new THREE.Vector3(16, 10.5, -34), 0.16, 0xffffff)
    streak(new THREE.Vector3(0.8, 1.4, -34), new THREE.Vector3(8, 5.6, -36), 0.07, 0xcfc0ff)
  }

  /** A flat tapered strip: wide at the head (x = 0), a point at the tail (x = len). */
  private tailGeometry(len: number, hw: number) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, hw, 0, 0, -hw, 0, len, hw * 0.05, 0, len, -hw * 0.05, 0], 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 1, 1, 0], 2)); geo.setIndex([0, 1, 2, 1, 3, 2])
    return geo
  }

  private updateBelt(dt: number) {
    const b = this.belt; if (!b) return
    const m = new THREE.Matrix4(), q = new THREE.Quaternion()
    for (let i = 0; i < b.pos.length; i++) {
      const e = b.rot[i]; e.x += b.spin[i * 3] * dt; e.y += b.spin[i * 3 + 1] * dt; e.z += b.spin[i * 3 + 2] * dt
      m.compose(b.pos[i], q.setFromEuler(e), b.sc[i]); b.mesh.setMatrixAt(i, m)
    }
    b.mesh.instanceMatrix.needsUpdate = true
  }

  // ---------- camera ----------
  private poseOf(stop: Stop) {
    const v = VIEWS[stop]
    this.tmpCam.position.set(...v.p); this.tmpCam.lookAt(...v.t); this.tmpCam.updateMatrixWorld()
    return { p: this.tmpCam.position.clone(), q: this.tmpCam.quaternion.clone() }
  }

  private setPose(stop: Stop) {
    const { p, q } = this.poseOf(stop)
    this.pos.copy(p); this.quat.copy(q); this.applyCamera()
  }

  private applyCamera() {
    const k = this.reduced ? 0 : 1
    this.sx += (this.px - this.sx) * 0.06; this.sy += (this.py - this.sy) * 0.06
    let hx = 0, hy = 0
    if (this.shakeAt > 0) { // a small, quick shake that dies away
      const t = (performance.now() - this.shakeAt) / 1000
      if (t >= 0 && t < 1.4) {
        const a = Math.pow(1 - t / 1.4, 2) * 0.011
        hx = (Math.sin(t * 61) + Math.sin(t * 37 + 1)) * 0.5 * a; hy = (Math.sin(t * 53 + 2) + Math.sin(t * 29)) * 0.5 * a
      } else if (t >= 1.4) this.shakeAt = -1
    }
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.sy * 0.03 * k + hx, -this.sx * 0.05 * k + hy, 0))
    this.cam.quaternion.copy(this.quat).multiply(look)
    this.cam.position.copy(this.pos)
  }

  goTo(stop: Stop, instant = false): Promise<void> {
    this.finish()
    const target = this.poseOf(stop)
    this.current = stop; this.setHover(null)
    if (instant || this.dead) { this.pos.copy(target.p); this.quat.copy(target.q); this.applyCamera(); return Promise.resolve() }
    if (this.reduced) return this.fade(target) // calm mode: no flight, a soft fade to the next view
    return new Promise((done) => {
      this.flight = { t0: performance.now(), p0: this.pos.clone(), q0: this.quat.clone(), p1: target.p, q1: target.q, done }
    })
  }

  /** Calm mode: fade out, jump to the new view, fade back in. */
  private fade(target: { p: THREE.Vector3; q: THREE.Quaternion }) {
    return new Promise<void>((done) => {
      this.canvas.classList.add('dim')
      setTimeout(() => {
        this.pos.copy(target.p); this.quat.copy(target.q); this.applyCamera()
        this.canvas.classList.remove('dim')
        setTimeout(done, 500)
      }, 450)
    })
  }

  skip() { this.finish() }

  private finish() {
    const f = this.flight; if (!f) return
    this.flight = null; this.pos.copy(f.p1); this.quat.copy(f.q1); this.applyCamera()
    f.done()
  }

  setReduced(on: boolean) {
    this.reduced = on
    if (on) { this.finish(); this.clearMeteors() }
  }

  // ---------- payments: shooting stars and meteors ----------
  react(kind: 'safe' | 'risky'): Promise<void> {
    if (this.reduced || this.dead) return Promise.resolve()
    const risky = kind === 'risky', now = performance.now(), n = risky ? 11 : 4
    for (let i = 0; i < n; i++) {
      const ang = ((risky ? 58 + this.rnd() * 14 : 20 + this.rnd() * 12) * Math.PI) / 180
      const vx = -Math.cos(ang), vy = -Math.sin(ang)
      const speed = risky ? 55 + this.rnd() * 25 : 42 + this.rnd() * 16
      const len = risky ? 9 + this.rnd() * 8 : 6 + this.rnd() * 4, wid = risky ? 0.38 + this.rnd() * 0.25 : 0.09 + this.rnd() * 0.07
      const dist = risky ? 80 : 90
      const geo = this.tailGeometry(len, wid)
      const mat = new THREE.MeshBasicMaterial({ map: risky ? this.tails.red : this.tails.blue, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(-vx, -vy, 0))
      const hm = new THREE.SpriteMaterial({ map: this.dotTex(), color: risky ? 0xff9078 : 0xe6f0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      const head = new THREE.Sprite(hm); head.scale.setScalar(wid * (risky ? 5 : 13))
      const z = -35 - this.rnd() * 15
      mesh.position.z = z; head.position.z = z
      this.meteorLayer.add(mesh, head)
      const x0 = risky ? -12 + this.rnd() * 52 : 10 + this.rnd() * 40, y0 = risky ? 26 + this.rnd() * 6 : 6 + this.rnd() * 16
      this.meteors.push({ mesh, head, mat, hm, at: now + i * (risky ? 130 : 420) + this.rnd() * 80, life: dist / speed, x: x0, y: y0, vx: vx * speed, vy: vy * speed })
    }
    if (risky) this.shakeAt = now + 350
    return new Promise((done) => setTimeout(done, risky ? 2000 : 1200))
  }

  private dotTexCache: THREE.Texture | null = null
  private dotTex() { return (this.dotTexCache ??= this.dotTexture()) }

  private updateMeteors(now: number) {
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i], t = (now - m.at) / 1000
      if (t < 0) continue
      if (t > m.life) { this.dropMeteor(i); continue }
      const fade = Math.min(1, t / 0.12, (m.life - t) / 0.3)
      m.mesh.position.x = m.head.position.x = m.x + m.vx * t
      m.mesh.position.y = m.head.position.y = m.y + m.vy * t
      m.mat.opacity = fade; m.hm.opacity = fade
    }
  }

  private dropMeteor(i: number) {
    const m = this.meteors[i]
    this.meteorLayer.remove(m.mesh, m.head); m.mesh.geometry.dispose(); m.mat.dispose(); m.hm.dispose()
    this.meteors.splice(i, 1)
  }

  private clearMeteors() { while (this.meteors.length) this.dropMeteor(this.meteors.length - 1); this.shakeAt = -1 }

  // ---------- labels and clicks ----------
  private interactive() { return this.current === 'menu' && !this.flight }

  private placeLabels() {
    const on = this.interactive(), w = this.canvas.clientWidth, h = this.canvas.clientHeight, v = new THREE.Vector3()
    this.cam.updateMatrixWorld()
    for (const s of PLACES) {
      const el = this.opts.labels[s]; if (!el) continue
      if (!on) { el.style.opacity = '0'; el.style.pointerEvents = 'none'; continue }
      v.set(...ANCHORS[s].label).project(this.cam)
      el.style.transform = `translate3d(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px, 0) translate(-50%, -50%)`
      el.style.opacity = '1'; el.style.pointerEvents = 'auto'
    }
  }

  private updateHover(e: { clientX: number; clientY: number; target: EventTarget | null }) {
    if (!this.interactive() || e.target !== this.canvas) { this.setHover(null); return }
    const rect = this.canvas.getBoundingClientRect()
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.cam)
    let best: Place | null = null, bd = Infinity
    const sph = new THREE.Sphere(), hit = new THREE.Vector3()
    for (const s of PLACES) {
      sph.set(new THREE.Vector3(...ANCHORS[s].hit), ANCHORS[s].r)
      if (this.ray.ray.intersectSphere(sph, hit)) { const d = hit.distanceTo(this.ray.ray.origin); if (d < bd) { bd = d; best = s } }
    }
    this.setHover(best)
  }

  private setHover(s: Place | null) {
    if (s === this.hover) return
    this.hover = s; this.canvas.style.cursor = s ? 'pointer' : ''
    for (const p of PLACES) this.opts.labels[p]?.classList.toggle('hot', p === s)
  }

  private onClick = (e: MouseEvent) => {
    this.updateHover(e) // a tap on a phone has no earlier pointer move
    if (this.hover && this.interactive()) this.opts.onPick(this.hover)
  }

  // ---------- loop ----------
  private update(now: number, dt: number) {
    const f = this.flight
    if (f) {
      const t = Math.min(1, (now - f.t0) / FLIGHT_MS), e = ease(t)
      this.pos.lerpVectors(f.p0, f.p1, e)
      this.quat.slerpQuaternions(f.q0, f.q1, e)
      this.applyCamera()
      if (t >= 1) this.finish()
    } else this.applyCamera()

    // planets, clouds, the galaxy and the rocks keep turning; calm mode turns them much more slowly
    const calm = this.reduced ? 0.3 : 1
    for (const p of this.planets) p.rotation.y += dt * 0.06 * calm
    for (const c of this.clouds) c.rotation.y += dt * 0.09 * calm
    for (const g of this.spinners) g.rotation.z -= dt * 0.07 * calm
    this.updateBelt(dt * calm)
    if (!this.reduced) this.comet.position.set(Math.sin(now / 5000) * 0.8, Math.sin(now / 7000) * 0.5, 0)
    this.updateMeteors(now)
    this.bg.position.copy(this.cam.position)
    this.placeLabels()
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    if (this.dead || document.hidden) return
    // calm mode draws about 30 times a second instead of 60, which is gentler and saves battery
    if (this.reduced && !this.flight && now - this.lastDraw < 33) return
    this.lastDraw = now
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000); this.last = now
    this.update(now, dt)
    if (this.composer) this.composer.render(); else this.r.render(this.scene, this.cam)
    if (!this.canvas.classList.contains('on')) this.canvas.classList.add('on')
  }

  // ---------- events ----------
  private resize = () => {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight
    this.r.setSize(w, h, false); this.composer?.setSize(w, h)
    this.cam.aspect = w / h
    this.baseFov = w / h < 1 ? 72 : 58
    this.cam.fov = this.baseFov; this.cam.updateProjectionMatrix()
  }
  private onPointer = (e: PointerEvent) => {
    this.px = e.clientX / innerWidth - 0.5; this.py = e.clientY / innerHeight - 0.5
    this.updateHover(e)
  }
  private onLost = (e: Event) => { e.preventDefault(); this.canvas.classList.remove('on') }

  dispose() {
    this.dead = true; cancelAnimationFrame(this.raf); this.clearMeteors()
    removeEventListener('resize', this.resize); removeEventListener('pointermove', this.onPointer)
    this.canvas.removeEventListener('click', this.onClick); this.canvas.removeEventListener('webglcontextlost', this.onLost)
    for (const d of this.disposables) d.dispose()
    this.composer?.dispose(); this.r.dispose()
    this.flight?.done()
  }
}
