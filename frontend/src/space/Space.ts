import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { galaxyFrag, galaxyVert, glowFrag, glowVert, planetFrag, quadVert, skyFrag } from './shaders'
import type { SpaceApi, Stop } from './types'

type V3 = [number, number, number]

// Where the camera stands and what it looks at, for each stop.
const VIEWS: Record<Stop, { p: V3; t: V3 }> = {
  menu: { p: [0, 0, 0], t: [0, 0, -50] },
  home: { p: [-6, -5, -10], t: [-12, -9, -35] },
  scam: { p: [6, 11, -58], t: [8, 7, -78] },
  investigation: { p: [8, 2, -34], t: [14, 4, -52] },
  decision: { p: [-30, 14, -70], t: [-47, 23, -100] },
}

const FLIGHT_MS = 1500
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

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
  private dirty = true
  private dead = false
  private halfOk: boolean

  private bg = new THREE.Group() // sky and stars: follows the camera, so they stay far away
  private warp!: THREE.LineSegments
  private spinners: THREE.Object3D[] = []
  private planets: THREE.Mesh[] = []
  private comet!: THREE.Group
  private cometMats: THREE.Material[] = []
  private flashAt = -1

  private pos = new THREE.Vector3()
  private quat = new THREE.Quaternion()
  private flight: null | { t0: number; p0: THREE.Vector3; q0: THREE.Quaternion; p1: THREE.Vector3; q1: THREE.Quaternion; bump: THREE.Vector3; done: () => void } = null
  private px = 0
  private py = 0
  private sx = 0
  private sy = 0
  private tmpCam = new THREE.PerspectiveCamera()
  private seed = 7
  private disposables: { dispose(): void }[] = []

  constructor(private canvas: HTMLCanvasElement, opts: { reduced: boolean }) {
    this.coarse = matchMedia('(pointer: coarse)').matches || innerWidth < 760
    this.reduced = opts.reduced
    this.dpr = Math.min(devicePixelRatio || 1, this.coarse ? 1.5 : 2)
    this.r = new THREE.WebGLRenderer({ canvas, antialias: !this.coarse, powerPreference: 'high-performance' })
    this.r.setPixelRatio(this.dpr)
    this.r.toneMapping = THREE.NeutralToneMapping
    this.halfOk = this.r.extensions.has('EXT_color_buffer_float') || this.r.extensions.has('EXT_color_buffer_half_float')
    this.scene.background = new THREE.Color('#03050b')
    this.scene.add(this.cam)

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
    canvas.addEventListener('webglcontextlost', this.onLost)
    document.addEventListener('visibilitychange', this.onVisible)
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

  private build() {
    const Q = this.coarse
      ? { stars: [2600, 500, 90, 24], band: 2200, seg: 48, tex: [512, 256], sky: [1024, 512] }
      : { stars: [8000, 1300, 200, 40], band: 5000, seg: 96, tex: [1024, 512], sky: [2048, 1024] }
    const dot = this.dotTexture()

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
      const m = new THREE.PointsMaterial({ map: dot, color, size, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false })
      m.size = size * 2.2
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
    const surface = (stops: [number, string][], scale: number, band = 0, mode = 0) => this.bake(Q.tex[0], Q.tex[1], planetFrag, {
      uC: { value: stops.map((s) => new THREE.Color(s[1])) }, uP: { value: stops.map((s) => s[0]) },
      uScale: { value: scale }, uBand: { value: band }, uMode: { value: mode },
    }).texture
    const planet = (x: number, y: number, z: number, size: number, map: THREE.Texture, atm: number, k: number, emissive?: THREE.Texture) => {
      const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.95, ...(emissive ? { emissive: new THREE.Color(0xffffff), emissiveMap: emissive } : {}) })
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, Q.seg, Q.seg), mat)
      m.position.set(x, y, z); m.rotation.set(0.3, 1, 0.25); this.scene.add(m); this.planets.push(m)
      this.disposables.push(m.geometry, mat); glow(m, size, atm, k); return m
    }
    planet(-21, -17, -32, 13, surface([[0, '#0b0f18'], [0.4, '#1c2433'], [0.55, '#3a4659'], [0.7, '#161c28'], [1, '#8a97ad']], 4.5), 0x9fc0ff, 1.6)
    planet(-10, -2.5, -40, 1.5, surface([[0, '#22252c'], [0.5, '#7d828c'], [0.6, '#44474f'], [0.8, '#c4c8d0'], [1, '#c4c8d0']], 5), 0xaab8d8, 0.7)
    const p2 = planet(19, 5, -52, 5.2, surface([[0, '#141a3a'], [0.35, '#2d3f6e'], [0.5, '#8fa6c8'], [0.65, '#3b3566'], [1, '#c9d4ea']], 1.6, 7), 0x8c9dff, 1.3)
    for (const [a, b, o] of [[6.8, 7.3, 0.5], [7.6, 9.4, 0.28], [9.7, 9.9, 0.45]]) {
      const geo = new THREE.RingGeometry(a, b, 160), mat = new THREE.MeshBasicMaterial({ color: 0xaebde0, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false })
      const ri = new THREE.Mesh(geo, mat); ri.position.copy(p2.position); ri.rotation.set(-1.32, 0.25, 0); this.scene.add(ri); this.disposables.push(geo, mat)
    }
    planet(8, 13, -78, 2.8, surface([[0, '#07070c'], [0.5, '#16141f'], [0.75, '#35303f'], [0.9, '#35303f'], [1, '#35303f']], 3), 0xff5a78, 1.1,
      surface([[0, '#000000'], [0.25, '#000000'], [0.5, '#000000'], [0.75, '#000000'], [1, '#000000']], 3, 0, 1))

    // spiral galaxy (it turns slowly)
    {
      const G = new THREE.Group(), R = 27
      const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: galaxyVert, fragmentShader: galaxyFrag })
      const geo = new THREE.PlaneGeometry(R * 2, R * 2); const disc = new THREE.Mesh(geo, mat); G.add(disc)
      const cm = new THREE.SpriteMaterial({ map: dot, color: 0xffdcae, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending })
      const core = new THREE.Sprite(cm); core.scale.set(7, 5, 1); G.add(core)
      G.position.set(-47, 23, -100); G.rotation.set(-0.78, 0.28, 0.42); this.scene.add(G)
      this.spinners.push(disc); this.disposables.push(geo, mat, cm)
    }

    // comets: a bright head with a tapered tail
    this.comet = new THREE.Group(); this.scene.add(this.comet)
    const tailTex = (() => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 8
      const g = c.getContext('2d')!, q = g.createLinearGradient(0, 0, 256, 0)
      q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.25, 'rgba(255,90,110,.85)'); q.addColorStop(1, 'rgba(255,48,80,0)')
      g.fillStyle = q; g.fillRect(0, 0, 256, 8); const t = new THREE.CanvasTexture(c); this.disposables.push(t); return t
    })()
    const streak = (from: THREE.Vector3, to: THREE.Vector3, wid: number, tint: number, parent: THREE.Object3D) => {
      const len = from.distanceTo(to), hw = wid * 1.2
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute([0, hw, 0, 0, -hw, 0, len, hw * 0.05, 0, len, -hw * 0.05, 0], 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 1, 1, 0], 2)); geo.setIndex([0, 1, 2, 1, 3, 2])
      const mat = new THREE.MeshBasicMaterial({ map: tailTex, color: tint, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
      const a = new THREE.Mesh(geo, mat), b = new THREE.Mesh(geo, mat); b.rotation.x = Math.PI / 2; a.add(b)
      a.position.copy(from); a.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), to.clone().sub(from).normalize()); parent.add(a)
      const hm = new THREE.SpriteMaterial({ map: dot, color: tint === 0xffffff ? 0xffd6dc : 0xcdd8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
      const head = new THREE.Sprite(hm); head.scale.setScalar(wid * 16); head.position.copy(from); parent.add(head)
      const core = new THREE.Mesh(new THREE.SphereGeometry(wid * 1.4, 16, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.2, 2.6) }))
      core.position.copy(from); parent.add(core)
      this.cometMats.push(mat, hm); this.disposables.push(geo, mat, hm, core.geometry, core.material as THREE.Material)
    }
    streak(new THREE.Vector3(3, 3.2, -30), new THREE.Vector3(16, 10.5, -34), 0.16, 0xffffff, this.comet)
    streak(new THREE.Vector3(0.8, 1.4, -34), new THREE.Vector3(8, 5.6, -36), 0.07, 0xcfc0ff, this.comet)

    // speed lines, shown only during a flight (they sit in front of the camera)
    const n = this.coarse ? 220 : 420, a: number[] = []
    for (let i = 0; i < n; i++) {
      const ang = this.rnd() * 6.283, rad = 3 + this.rnd() * 22, z = -8 - this.rnd() * 70, len = 2 + this.rnd() * 10
      a.push(Math.cos(ang) * rad, Math.sin(ang) * rad, z, Math.cos(ang) * rad, Math.sin(ang) * rad, z - len)
    }
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(a, 3))
    const wm = new THREE.LineBasicMaterial({ color: 0x9fb4e8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    this.warp = new THREE.LineSegments(wg, wm); this.warp.frustumCulled = false; this.warp.visible = false; this.cam.add(this.warp)
    this.disposables.push(wg, wm)
  }

  // ---------- camera ----------
  private poseOf(stop: Stop) {
    const v = VIEWS[stop]
    this.tmpCam.position.set(...v.p); this.tmpCam.lookAt(...v.t); this.tmpCam.updateMatrixWorld()
    return { p: this.tmpCam.position.clone(), q: this.tmpCam.quaternion.clone() }
  }

  private setPose(stop: Stop) {
    const { p, q } = this.poseOf(stop)
    this.pos.copy(p); this.quat.copy(q); this.applyCamera(0)
  }

  private applyCamera(roll: number) {
    const k = this.reduced ? 0 : 1
    this.sx += (this.px - this.sx) * 0.06; this.sy += (this.py - this.sy) * 0.06
    const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.sy * 0.03 * k, -this.sx * 0.05 * k, roll))
    this.cam.quaternion.copy(this.quat).multiply(look)
    this.cam.position.copy(this.pos)
  }

  goTo(stop: Stop, instant = false): Promise<void> {
    this.finish()
    const target = this.poseOf(stop)
    this.dirty = true
    if (instant || this.reduced || this.dead) { this.pos.copy(target.p); this.quat.copy(target.q); this.applyCamera(0); return Promise.resolve() }
    const dir = target.p.clone().sub(this.pos)
    const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize().multiplyScalar(Math.min(dir.length() * 0.1, 6))
    return new Promise((done) => {
      this.flight = { t0: performance.now(), p0: this.pos.clone(), q0: this.quat.clone(), p1: target.p, q1: target.q, bump: side, done }
      this.warp.visible = true
    })
  }

  /** End the current flight at its destination. */
  skip() { this.finish() }

  private finish() {
    const f = this.flight; if (!f) return
    this.flight = null; this.pos.copy(f.p1); this.quat.copy(f.q1)
    this.warp.visible = false; this.cam.fov = this.baseFov; this.cam.updateProjectionMatrix(); this.applyCamera(0); this.dirty = true
    f.done()
  }

  flash() { if (!this.reduced) this.flashAt = performance.now() }

  setReduced(on: boolean) {
    this.reduced = on
    if (on) this.finish()
    this.dirty = true
  }

  // ---------- loop ----------
  private update(now: number, dt: number) {
    const f = this.flight
    if (f) {
      const t = Math.min(1, (now - f.t0) / FLIGHT_MS), e = ease(t), s = Math.sin(Math.PI * e)
      this.pos.lerpVectors(f.p0, f.p1, e).addScaledVector(f.bump, s)
      this.quat.slerpQuaternions(f.q0, f.q1, e)
      this.cam.fov = this.baseFov + 12 * s; this.cam.updateProjectionMatrix()
      ;(this.warp.material as THREE.LineBasicMaterial).opacity = 0.55 * s
      this.warp.scale.z = 1 + 2.5 * s
      this.applyCamera(0.05 * s)
      if (t >= 1) this.finish()
    } else this.applyCamera(0)

    if (!this.reduced) {
      for (const p of this.planets) p.rotation.y += dt * 0.02
      for (const g of this.spinners) g.rotation.z -= dt * 0.02
      this.comet.position.set(Math.sin(now / 5000) * 0.8, Math.sin(now / 7000) * 0.5, 0)
    }
    if (this.flashAt >= 0) {
      const t = Math.min(1, (now - this.flashAt) / 1400), k = 1 - Math.pow(1 - t, 3)
      this.comet.position.set(-30 * (1 - k), -12 * (1 - k), 0)
      for (const m of this.cometMats) m.opacity = Math.min(1, t * 4)
      if (t >= 1) { this.flashAt = -1; for (const m of this.cometMats) m.opacity = 1 }
    }
    this.bg.position.copy(this.cam.position)
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    if (this.dead || document.hidden) return
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000); this.last = now
    const moving = !this.reduced || this.flight || this.flashAt >= 0
    if (!moving && !this.dirty) return
    this.update(now, dt)
    this.dirty = false
    if (this.composer) this.composer.render(); else this.r.render(this.scene, this.cam)
    if (!this.canvas.classList.contains('on')) this.canvas.classList.add('on')
  }

  // ---------- events ----------
  private resize = () => {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight
    this.r.setSize(w, h, false); this.composer?.setSize(w, h)
    this.cam.aspect = w / h
    this.baseFov = w / h < 1 ? 72 : 58
    this.cam.fov = this.baseFov; this.cam.updateProjectionMatrix(); this.dirty = true
  }
  private onPointer = (e: PointerEvent) => { this.px = e.clientX / innerWidth - 0.5; this.py = e.clientY / innerHeight - 0.5 }
  private onLost = (e: Event) => { e.preventDefault(); this.canvas.classList.remove('on') }
  private onVisible = () => { this.dirty = true }

  dispose() {
    this.dead = true; cancelAnimationFrame(this.raf)
    removeEventListener('resize', this.resize); removeEventListener('pointermove', this.onPointer)
    this.canvas.removeEventListener('webglcontextlost', this.onLost); document.removeEventListener('visibilitychange', this.onVisible)
    for (const d of this.disposables) d.dispose()
    this.composer?.dispose(); this.r.dispose()
    this.flight?.done()
  }
}
