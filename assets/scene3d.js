/* PlumePilot 3-D lake — Three.js r128 (bundled). Real geography in Web-Mercator: NASA Blue Marble ground,
 * the Natural Earth lake polygon as a shimmering water surface, and the solver field as 2×2-cell columns
 * on HydroSpectre's log scale (same rule as the original's fill-extrusion 3-D mode), plus flow particles,
 * glowing river-mouth fountains and station beacons. Glow comes from additive layers, fog and a sky dome. */
(function () {
  'use strict';
  if (!window.THREE) return;
  const T = window.THREE, D = window.HS_DATA, S = window.HSolver, C = window.HSColor, GEO = window.HSGeo;
  const G = D.grid, B = G.bounds, nx = G.nx, ny = G.ny, N = nx * ny;
  const SC = 4000, C0 = { x: GEO.MX(-81.6), y: GEO.MY(42.05) };
  const wx = lon => (GEO.MX(lon) - C0.x) / SC, wz = lat => -(GEO.MY(lat) - C0.y) / SC;
  const cellLon = i => B.lon_min + (i + .5) / nx * (B.lon_max - B.lon_min), cellLat = j => B.lat_min + (j + .5) / ny * (B.lat_max - B.lat_min);
  const BLOCK = 2, MAXH = 13;

  function glowTex(inner, outer) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, inner); g.addColorStop(.25, outer); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c);
  }
  // blocks of 2×2 water cells
  const BLOCKS = [];
  for (let bj = 0; bj < ny; bj += BLOCK) for (let bi = 0; bi < nx; bi += BLOCK) {
    const cells = []; for (let j = bj; j < Math.min(ny, bj + BLOCK); j++) for (let i = bi; i < Math.min(nx, bi + BLOCK); i++) if (S.MASK[j * nx + i]) cells.push(j * nx + i);
    if (cells.length) BLOCKS.push({ cells, x: (wx(B.lon_min + bi / nx * (B.lon_max - B.lon_min)) + wx(B.lon_min + Math.min(nx, bi + BLOCK) / nx * (B.lon_max - B.lon_min))) / 2, z: (wz(B.lat_min + bj / ny * (B.lat_max - B.lat_min)) + wz(B.lat_min + Math.min(ny, bj + BLOCK) / ny * (B.lat_max - B.lat_min))) / 2 });
  }
  const BW = Math.abs(wx(B.lon_min + BLOCK / nx * (B.lon_max - B.lon_min)) - wx(B.lon_min)), BD = Math.abs(wz(B.lat_min + BLOCK / ny * (B.lat_max - B.lat_min)) - wz(B.lat_min));
  const WATER_IDX = []; for (let k = 0; k < N; k++) if (S.MASK[k]) WATER_IDX.push(k);
  const FOG = new T.Color(0x02050c);
  const fogDecl = 'uniform vec3 uFog; uniform float uFogD; varying float vDepth;';
  const fogApply = 'float ff = 1.0 - exp(-uFogD*uFogD*vDepth*vDepth); gl_FragColor.rgb = mix(gl_FragColor.rgb, uFog, clamp(ff,0.0,1.0));';

  class PlumeScene {
    constructor(el, opts) {
      this.el = el; this.o = Object.assign({ hero: false, particles: 3000, labels: false, onPick: null }, opts);
      this.frames = null; this.t = 0; this.mode = 'conc'; this.base = null; this.ghost = null; this.showGhost = false;
      this.u = 0; this.v = 0; this.visible = true; this.running = false; this.lastInteract = -1e9; this.ftAvg = 16; this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const r = this.renderer = new T.WebGLRenderer({ antialias: !this.o.hero, powerPreference: 'high-performance' });
      this.pr = Math.min(devicePixelRatio || 1, this.o.hero ? 1.5 : 1.75); r.setPixelRatio(this.pr); r.setClearColor(0x02040b);
      r.domElement.className = 'gl-canvas'; el.appendChild(r.domElement);
      this.scene = new T.Scene(); this.clock = new T.Clock();
      this.U = { uTime: { value: 0 }, uFog: { value: FOG }, uFogD: { value: this.o.hero ? .0062 : .0052 }, uSat: { value: this.o.hero ? .62 : .42 } };
      this.world(); this.camera(); this.bind(); this.resize();
      new ResizeObserver(() => this.resize()).observe(el);
      new IntersectionObserver(es => { this.visible = es[0].isIntersecting; this.loop(); }, { threshold: .01 }).observe(el);
      document.addEventListener('visibilitychange', () => this.loop());
    }
    world() {
      const sc = this.scene, U = this.U;
      sc.add(new T.Mesh(new T.SphereGeometry(600, 32, 16), new T.ShaderMaterial({ side: T.BackSide, depthWrite: false,
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: 'varying vec3 vP; void main(){ float h = clamp(vP.y*1.7+0.06,0.0,1.0); vec3 c = mix(vec3(0.03,0.08,0.13), vec3(0.008,0.016,0.035), pow(h,0.5)); c += vec3(0.02,0.1,0.13)*exp(-pow((vP.y-0.02)*10.0,2.0)); gl_FragColor = vec4(c,1.0); }' })));
      // ground: Blue Marble crop placed by its EPSG:3857 bbox, with a dark survey grid beyond it
      const bm = D.bm, gw = (bm.x1 - bm.x0) / SC, gd = (bm.y1 - bm.y0) / SC, gx = ((bm.x0 + bm.x1) / 2 - C0.x) / SC, gz = -((bm.y0 + bm.y1) / 2 - C0.y) / SC;
      const tex = new T.TextureLoader().load('assets/img/erie_bm.webp'); tex.anisotropy = 4;
      const ground = new T.Mesh(new T.PlaneGeometry(gw, gd), new T.ShaderMaterial({ uniforms: Object.assign({ uMap: { value: tex } }, U),
        vertexShader: 'varying vec2 vUv; varying float vDepth; void main(){ vUv = uv; vec4 mv = modelViewMatrix*vec4(position,1.0); vDepth = -mv.z; gl_Position = projectionMatrix*mv; }',
        fragmentShader: `${fogDecl} uniform sampler2D uMap; uniform float uSat; varying vec2 vUv; void main(){ vec3 t = texture2D(uMap, vUv).rgb; float l = dot(t, vec3(.3,.59,.11)); vec3 c = mix(vec3(l), t, .55)*uSat; vec2 e = min(vUv, 1.0-vUv); float fade = smoothstep(0.0, 0.06, min(e.x,e.y)); gl_FragColor = vec4(mix(vec3(0.012,0.02,0.035), c, fade), 1.0); ${fogApply} }` }));
      ground.rotation.x = -Math.PI / 2; ground.position.set(gx, -.05, gz); sc.add(ground);
      const floor = new T.Mesh(new T.PlaneGeometry(1400, 1400), new T.ShaderMaterial({ uniforms: U, extensions: { derivatives: true },
        vertexShader: 'varying vec3 vW; varying float vDepth; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix*w; vDepth = -mv.z; gl_Position = projectionMatrix*mv; }',
        fragmentShader: `${fogDecl} varying vec3 vW; void main(){ vec2 g = abs(fract(vW.xz/10.0-0.5)-0.5)/fwidth(vW.xz/10.0); float line = 1.0-min(min(g.x,g.y),1.0); gl_FragColor = vec4(vec3(0.012,0.02,0.035)+vec3(0.02,0.08,0.1)*line*0.5, 1.0); ${fogApply} }` }));
      floor.rotation.x = -Math.PI / 2; floor.position.y = -.12; sc.add(floor);
      // lake: Natural Earth polygon (outer ring + islands)
      const rings = GEO.lakeRings.map(r => r.map(([mx, my]) => new T.Vector2((mx - C0.x) / SC, (my - C0.y) / SC)));
      const shape = new T.Shape(rings[0]); rings.slice(1).forEach(h => shape.holes.push(new T.Path(h)));
      const lg = new T.ShapeGeometry(shape); lg.rotateX(-Math.PI / 2);
      this.water = new T.Mesh(lg, new T.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false,
        vertexShader: 'varying vec3 vW; varying float vDepth; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix*w; vDepth = -mv.z; gl_Position = projectionMatrix*mv; }',
        fragmentShader: `${fogDecl} uniform float uTime; varying vec3 vW; void main(){ vec2 p = vW.xz*.55; float n = sin(p.x*.9+uTime*1.1)*sin(p.y*1.2-uTime*.8)+.55*sin((p.x+p.y)*2.1+uTime*1.9)+.35*sin(p.x*3.7-p.y*2.9-uTime*2.6); float gl = pow(max(0.0,n*.32+.5),10.0); vec3 c = vec3(0.025,0.11,0.2) + vec3(0.4,0.8,0.9)*gl*.45; gl_FragColor = vec4(c,.86); ${fogApply} }` }));
      this.water.position.y = .02; this.water.renderOrder = 1; sc.add(this.water);
      const coast = []; rings.forEach(r => { for (let q = 0; q < r.length; q++) { const a = r[q], b = r[(q + 1) % r.length]; coast.push(a.x, .06, -a.y, b.x, .06, -b.y); } });
      const cg = new T.BufferGeometry(); cg.setAttribute('position', new T.Float32BufferAttribute(coast, 3));
      sc.add(new T.LineSegments(cg, new T.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: .9, blending: T.AdditiveBlending, depthWrite: false })));
      // a softer, wider glow ring: the same coast as thin ribbons pushed outward is costly; use a second line slightly above with low opacity
      const cg2 = cg.clone(); const gl2 = new T.LineSegments(cg2, new T.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: .35, blending: T.AdditiveBlending, depthWrite: false })); gl2.position.y = .25; sc.add(gl2);

      // columns (instanced, custom attributes)
      const box = new T.BoxGeometry(1, 1, 1); box.translate(0, .5, 0);
      const mk = () => { const g = new T.InstancedBufferGeometry().copy(box); g.instanceCount = BLOCKS.length; const off = new Float32Array(BLOCKS.length * 2); BLOCKS.forEach((b, n) => { off[2 * n] = b.x; off[2 * n + 1] = b.z; }); g.setAttribute('aOff', new T.InstancedBufferAttribute(off, 2)); g.setAttribute('aH', new T.InstancedBufferAttribute(new Float32Array(BLOCKS.length), 1).setUsage(T.DynamicDrawUsage)); g.setAttribute('aC', new T.InstancedBufferAttribute(new Float32Array(BLOCKS.length * 3), 3).setUsage(T.DynamicDrawUsage)); return g; };
      const VS = 'attribute vec2 aOff; attribute float aH; attribute vec3 aC; uniform vec2 uWD; varying vec3 vC; varying float vY; varying float vH; varying vec3 vN; varying float vDepth; void main(){ vec3 p = position; p.x *= uWD.x; p.z *= uWD.y; p.y *= max(aH,0.0001); if (aH < 0.02) p.y -= 0.4; p.x += aOff.x; p.z += aOff.y; vC = aC; vY = position.y; vH = aH; vN = normal; vec4 mv = modelViewMatrix*vec4(p,1.0); vDepth = -mv.z; gl_Position = projectionMatrix*mv; }';
      this.colGeo = mk();
      this.cols = new T.Mesh(this.colGeo, new T.ShaderMaterial({ uniforms: Object.assign({ uWD: { value: new T.Vector2(BW * .92, BD * .92) } }, U), transparent: true,
        vertexShader: VS, fragmentShader: `${fogDecl} varying vec3 vC; varying float vY; varying float vH; varying vec3 vN; void main(){ if (vH < 0.02) discard; float side = vN.y > .5 ? 1.18 : (abs(vN.x) > .5 ? .62 : .8); vec3 c = vC*(.45+.7*vY)*side + vC*.3*pow(vY,8.0); gl_FragColor = vec4(c,.95); ${fogApply} }` }));
      this.cols.frustumCulled = false; this.cols.renderOrder = 2; sc.add(this.cols);
      this.halo = new T.Mesh(this.colGeo, new T.ShaderMaterial({ uniforms: Object.assign({ uWD: { value: new T.Vector2(BW * 1.9, BD * 1.9) } }, U), transparent: true, depthWrite: false, blending: T.AdditiveBlending,
        vertexShader: VS, fragmentShader: `${fogDecl} varying vec3 vC; varying float vY; varying float vH; void main(){ if (vH < 1.0) discard; float a = .07*clamp(vH/8.0,0.0,1.0)*(1.0-vY*.7); gl_FragColor = vec4(vC*a,1.0); ${fogApply} }` }));
      this.halo.frustumCulled = false; this.halo.renderOrder = 3; sc.add(this.halo);
      this.ghostGeo = mk();
      this.ghostMesh = new T.Mesh(this.ghostGeo, new T.ShaderMaterial({ uniforms: Object.assign({ uWD: { value: new T.Vector2(BW * .96, BD * .96) } }, U), transparent: true, depthWrite: false, blending: T.AdditiveBlending,
        vertexShader: VS, fragmentShader: `${fogDecl} varying float vH; varying vec3 vN; void main(){ if (vH < 0.02) discard; gl_FragColor = vec4(vec3(.7,.85,1.0)*(vN.y > .5 ? .2 : .07),1.0); ${fogApply} }` }));
      this.ghostMesh.frustumCulled = false; this.ghostMesh.visible = false; this.ghostMesh.renderOrder = 4; sc.add(this.ghostMesh);
      this.curH = new Float32Array(BLOCKS.length); this.tgtH = new Float32Array(BLOCKS.length); this.curC = new Float32Array(BLOCKS.length * 3); this.tgtC = new Float32Array(BLOCKS.length * 3);

      // particles
      const PM = this.o.particles; this.pMax = PM; this.pN = this.reduced ? PM >> 2 : PM;
      this.pi = new Float32Array(PM); this.pj = new Float32Array(PM); this.pa = new Float32Array(PM); this.pl = new Float32Array(PM);
      for (let q = 0; q < PM; q++) this.respawn(q, true);
      const pg = this.pg = new T.BufferGeometry(); pg.setAttribute('position', new T.BufferAttribute(new Float32Array(PM * 3), 3).setUsage(T.DynamicDrawUsage)); pg.setAttribute('aA', new T.BufferAttribute(new Float32Array(PM), 1).setUsage(T.DynamicDrawUsage)); pg.setAttribute('aT', new T.BufferAttribute(new Float32Array(PM), 1).setUsage(T.DynamicDrawUsage)); pg.setDrawRange(0, this.pN);
      const lutTex = (function () { const d = new Uint8Array(256 * 4); for (let i = 0; i < 256; i++) { d[i * 4] = C.LUT_INF[i * 3]; d[i * 4 + 1] = C.LUT_INF[i * 3 + 1]; d[i * 4 + 2] = C.LUT_INF[i * 3 + 2]; d[i * 4 + 3] = 255; } const t = new T.DataTexture(d, 256, 1, T.RGBAFormat); t.needsUpdate = true; return t; })();
      this.points = new T.Points(pg, new T.ShaderMaterial({ uniforms: Object.assign({ uMap: { value: glowTex('rgba(255,255,255,1)', 'rgba(200,240,255,.5)') }, uLut: { value: lutTex }, uPR: { value: this.pr } }, U), transparent: true, depthWrite: false, blending: T.AdditiveBlending,
        vertexShader: 'attribute float aA; attribute float aT; uniform float uPR; varying float vA; varying float vT; varying float vDepth; void main(){ vA = aA; vT = aT; vec4 mv = modelViewMatrix*vec4(position,1.0); vDepth = -mv.z; gl_PointSize = (aT > 0.0 ? 1.7 : 0.9)*uPR*(70.0/vDepth); gl_Position = projectionMatrix*mv; }',
        fragmentShader: `${fogDecl} uniform sampler2D uMap; uniform sampler2D uLut; varying float vA; varying float vT; void main(){ float a = texture2D(uMap, gl_PointCoord).a; vec3 c = vT > 0.0 ? texture2D(uLut, vec2(.18+.82*vT,.5)).rgb : vec3(.6,.85,1.0); gl_FragColor = vec4(c*a*vA*(vT > 0.0 ? .9 : .35),1.0); ${fogApply} }` }));
      this.points.frustumCulled = false; this.points.renderOrder = 5; sc.add(this.points);

      // sources + stations + labels
      this.amber = glowTex('rgba(255,240,200,1)', 'rgba(251,191,36,.55)'); this.cyanT = glowTex('rgba(230,255,255,1)', 'rgba(34,211,238,.5)'); this.violet = glowTex('rgba(255,255,255,1)', 'rgba(167,139,250,.5)'); this.rose = glowTex('rgba(255,228,230,1)', 'rgba(251,113,133,.55)');
      this.pick = []; this.srcObjs = S.PRESETS.map((s, n) => this.fountain(s.lon, s.lat, this.amber, { kind: 'source', idx: n }, s.name.split(' (')[0]));
      this.paintGroup = new T.Group(); sc.add(this.paintGroup); this.paintObjs = [];
      this.stObjs = D.stations.map((s, n) => this.beacon(s, n));
      this.labels = [];
      if (this.o.labels) {
        this.lab = document.createElement('div'); this.lab.className = 'gl-labels'; this.el.appendChild(this.lab);
        const L = (txt, cls, pos, dy) => { const d = document.createElement('div'); d.className = 'gl-label ' + cls; d.textContent = txt; this.lab.appendChild(d); this.labels.push({ el: d, pos, dy }); };
        this.stObjs.forEach(o => L(o.s.id, 'st', o.g.position, 4.4));
        this.srcObjs.forEach(o => L(o.name, 'src', o.g.position, 5));
        GEO.PLACES.forEach(([n, lon, lat]) => L(n, 'pl', new T.Vector3(wx(lon), 0, wz(lat)), .6));
      }
    }
    fountain(lon, lat, tex, pickData, name, small) {
      const g = new T.Group(); g.position.set(wx(lon), 0, wz(lat));
      const spr = new T.Sprite(new T.SpriteMaterial({ map: tex, blending: T.AdditiveBlending, depthWrite: false, transparent: true })); spr.scale.set(small ? 4 : 6, small ? 4 : 6, 1); spr.position.y = .5; g.add(spr);
      const FP = small ? 40 : 90, fp = new Float32Array(FP * 3), seeds = new Float32Array(FP * 4);
      for (let q = 0; q < FP; q++) { const a = Math.random() * 6.283, s = .3 + Math.random() * .8; seeds.set([Math.cos(a) * s, Math.sin(a) * s, 2.4 + Math.random() * 2.4, Math.random()], q * 4); }
      const fg = new T.BufferGeometry(); fg.setAttribute('position', new T.BufferAttribute(fp, 3).setUsage(T.DynamicDrawUsage));
      const pts = new T.Points(fg, new T.PointsMaterial({ map: tex, size: small ? .3 : .4, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: 0xffffff })); pts.frustumCulled = false; g.add(pts);
      if (pickData) { const p = new T.Mesh(new T.CylinderGeometry(1.6, 1.6, 5, 8), new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); p.position.y = 2.5; p.userData = pickData; g.add(p); this.pick.push(p); }
      (small ? this.paintGroup : this.scene).add(g);
      return { g, spr, fp, fg, seeds, FP, name, small, ph: Math.random() * 6, on: true };
    }
    beacon(s, n) {
      const g = new T.Group(); g.position.set(wx(s.lon), 0, wz(s.lat)); const buoy = s.kind === 'buoy';
      const mat = new T.ShaderMaterial({ uniforms: { uC: { value: new T.Color(buoy ? 0xa78bfa : 0x22d3ee) }, uA: { value: .5 } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide,
        vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 uC; uniform float uA; varying float vY; void main(){ gl_FragColor = vec4(uC*uA*pow(1.0-vY,1.5),1.0); }' });
      const pillar = new T.Mesh(new T.CylinderGeometry(.06, .16, 10, 10, 1, true), mat); pillar.position.y = 5; g.add(pillar);
      const spr = new T.Sprite(new T.SpriteMaterial({ map: buoy ? this.violet : this.cyanT, blending: T.AdditiveBlending, depthWrite: false, transparent: true })); spr.position.y = 2.6; spr.scale.set(2, 2, 1); g.add(spr);
      const ring = new T.Mesh(new T.RingGeometry(.5, .62, 40), new T.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = .1; g.add(ring);
      const p = new T.Mesh(new T.CylinderGeometry(1.2, 1.2, 6, 8), new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); p.position.y = 3; p.userData = { kind: 'station', idx: n }; g.add(p); this.pick.push(p);
      this.scene.add(g); return { g, pillar, spr, ring, s, buoy, k: s.water ? s.j * nx + s.i : -1, inside: false, pulse: 0 };
    }
    setPaint(list) { while (this.paintGroup.children.length) this.paintGroup.remove(this.paintGroup.children[0]); this.paintObjs = (list || []).map(p => this.fountain(p.lon, p.lat, this.rose, null, 'painted', true)); }
    setSources(intensity) { this.srcObjs.forEach((o, n) => { o.on = intensity[S.PRESETS[n].id] > 0; o.g.visible = o.on || n === 0; }); }
    camera() {
      this.cam = new T.PerspectiveCamera(this.o.hero ? 36 : 42, 1, .5, 2000);
      this.target = this.o.hero ? new T.Vector3(wx(-83.12), 0, wz(41.82)) : new T.Vector3(wx(-82.4), 0, wz(41.85));
      this.sph = this.o.hero ? { r: 70, th: -.5, ph: 1.04 } : { r: 96, th: -.3, ph: .92 };
      this.home = { t: this.target.clone(), sph: Object.assign({}, this.sph) }; this.fly = null; this.applyCam();
    }
    applyCam() { const { r, th, ph } = this.sph; this.cam.position.set(this.target.x + r * Math.sin(ph) * Math.sin(th), this.target.y + r * Math.cos(ph), this.target.z + r * Math.sin(ph) * Math.cos(th)); this.cam.lookAt(this.target); }
    bind() {
      const c = this.renderer.domElement;
      if (this.o.hero) { addEventListener('pointermove', e => { this.px = e.clientX / innerWidth - .5; this.py = e.clientY / innerHeight - .5; }); return; }
      let drag = null, moved = 0;
      c.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; moved = 0; c.setPointerCapture(e.pointerId); this.fly = null; this.lastInteract = performance.now(); c.classList.add('grabbing'); });
      c.addEventListener('pointermove', e => { if (!drag) { const h = this.ray(e); c.style.cursor = h ? 'pointer' : ''; c.dataset.hot = h ? 1 : ''; return; } const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved += Math.abs(dx) + Math.abs(dy); drag = { x: e.clientX, y: e.clientY }; this.sph.th -= dx * .006; this.sph.ph = Math.max(.25, Math.min(1.4, this.sph.ph - dy * .005)); this.lastInteract = performance.now(); });
      c.addEventListener('pointerup', e => { c.classList.remove('grabbing'); if (drag && moved < 6) { const h = this.ray(e); if (h) { const d = h.object.userData; this.focus(d.kind, d.idx); this.o.onPick && this.o.onPick(d.kind, d.idx); } } drag = null; });
      c.addEventListener('wheel', e => { e.preventDefault(); this.fly = null; this.sph.r = Math.max(14, Math.min(220, this.sph.r * (1 + Math.sign(e.deltaY) * .08))); this.lastInteract = performance.now(); }, { passive: false });
    }
    ray(e) { const r = this.renderer.domElement.getBoundingClientRect(), m = new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), rc = new T.Raycaster(); rc.setFromCamera(m, this.cam); return rc.intersectObjects(this.pick, false)[0]; }
    focus(kind, idx) { const o = kind === 'station' ? this.stObjs[idx] : this.srcObjs[idx]; if (o) this.flyTo(o.g.position.clone(), 30, .88); }
    flyTo(t, r, ph, th) { this.fly = { a: { t: this.target.clone(), r: this.sph.r, ph: this.sph.ph, th: this.sph.th }, b: { t, r, ph, th: th === undefined ? this.sph.th : th }, t0: performance.now(), dur: 1700 }; this.lastInteract = performance.now(); }
    overview() { this.flyTo(this.home.t.clone(), this.home.sph.r, this.home.sph.ph, this.home.sph.th); }
    resize() { const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1; this.renderer.setSize(w, h, false); this.renderer.domElement.style.width = '100%'; this.renderer.domElement.style.height = '100%'; this.cam.aspect = w / h; if (this.o.hero) { if (w > 1100) this.cam.setViewOffset(w, h, -w * .085, h * .02, w, h); else this.cam.clearViewOffset(); } this.cam.updateProjectionMatrix(); }
    setSat(v) { this.U.uSat.value = v; }

    /* ---- data ---- */
    setFrames(frames) { this.frames = frames; this.targets(); }
    setTime(t) { this.t = t; this.targets(); }   // t in frame units (fractional)
    setMode(m, base) { this.mode = m; this.base = base || null; this.targets(); }
    setGhost(frames, show) { this.ghost = frames; this.showGhost = !!show; this.ghostMesh.visible = !!(frames && show); this.targets(); }
    setFlow(u, v) { this.u = u; this.v = v; }
    fieldAt(fr, t) { if (!fr || !fr.length) return null; const a = Math.max(0, Math.min(fr.length - 1, Math.floor(t))), b = Math.min(fr.length - 1, a + 1), f = t - a; if (f <= 0 || a === b) return fr[a]; const o = new Float32Array(N), A = fr[a], Bf = fr[b]; for (let k = 0; k < N; k++) o[k] = A[k] + (Bf[k] - A[k]) * f; return o; }
    targets() {
      const f = this.fieldAt(this.frames, this.t); this.field = f; if (!f) return;
      const bf = this.mode === 'diff' && this.base ? this.fieldAt(this.base, this.t) : null;
      BLOCKS.forEach((b, n) => {
        let s = 0; for (const k of b.cells) s += f[k]; let v = s / b.cells.length;
        if (bf) { let sb = 0; for (const k of b.cells) sb += bf[k]; const d = v - sb / b.cells.length, mag = Math.min(1, Math.log10(1 + Math.abs(d)) / Math.log10(6)); this.tgtH[n] = Math.abs(d) < .01 ? 0 : mag * MAXH * .8; const li = Math.round((.5 + .5 * Math.sign(d) * mag) * 255) * 3; this.tgtC[3 * n] = C.LUT_DIV[li] / 255; this.tgtC[3 * n + 1] = C.LUT_DIV[li + 1] / 255; this.tgtC[3 * n + 2] = C.LUT_DIV[li + 2] / 255; return; }
        const t = C.concToT(v); this.tgtH[n] = t <= 0 ? 0 : t * MAXH; const li = Math.round((.18 + .82 * t) * 255) * 3; this.tgtC[3 * n] = C.LUT_INF[li] / 255; this.tgtC[3 * n + 1] = C.LUT_INF[li + 1] / 255; this.tgtC[3 * n + 2] = C.LUT_INF[li + 2] / 255;
      });
      if (this.ghost && this.showGhost) { const g = this.fieldAt(this.ghost, this.t), a = this.ghostGeo.attributes.aH; BLOCKS.forEach((b, n) => { let s = 0; for (const k of b.cells) s += g[k]; const t = C.concToT(s / b.cells.length); a.array[n] = t <= 0 ? 0 : t * MAXH; }); a.needsUpdate = true; }
    }
    respawn(q, init) { const k = WATER_IDX[(Math.random() * WATER_IDX.length) | 0]; this.pi[q] = k % nx + Math.random() - .5; this.pj[q] = ((k / nx) | 0) + Math.random() - .5; this.pl[q] = 2 + Math.random() * 3; this.pa[q] = init ? Math.random() * this.pl[q] : 0; }
    stepParticles(dt) {
      const di = this.u * 86400 / G.dx * dt, dj = this.v * 86400 / G.dy * dt, pos = this.pg.attributes.position.array, al = this.pg.attributes.aA.array, tt = this.pg.attributes.aT.array, f = this.field;
      for (let q = 0; q < this.pN; q++) {
        this.pi[q] += di; this.pj[q] += dj; this.pa[q] += dt;
        const i = Math.round(this.pi[q]), j = Math.round(this.pj[q]);
        if (i < 0 || j < 0 || i >= nx || j >= ny || !S.MASK[j * nx + i] || this.pa[q] > this.pl[q]) { this.respawn(q); continue; }
        const lon = B.lon_min + (this.pi[q] + .5) / nx * (B.lon_max - B.lon_min), lat = B.lat_min + (this.pj[q] + .5) / ny * (B.lat_max - B.lat_min);
        const t = f && this.mode !== 'diff' ? C.concToT(f[j * nx + i]) : 0;
        pos[3 * q] = wx(lon); pos[3 * q + 1] = .25 + t * MAXH * 1.02; pos[3 * q + 2] = wz(lat);
        al[q] = Math.min(1, this.pa[q] * 2, (this.pl[q] - this.pa[q]) * 2); tt[q] = t;
      }
      this.pg.attributes.position.needsUpdate = true; this.pg.attributes.aA.needsUpdate = true; this.pg.attributes.aT.needsUpdate = true;
    }
    // one clock: frames come from GSAP's ticker (falls back to setAnimationLoop if GSAP is missing)
    loop() {
      const want = this.visible && !document.hidden && !this.paused; if (want === this.running) return; this.running = want;
      if (!this._tick) this._tick = () => this.frame();
      if (want) { this.clock.getDelta(); window.gsap ? gsap.ticker.add(this._tick) : this.renderer.setAnimationLoop(this._tick); }
      else window.gsap ? gsap.ticker.remove(this._tick) : this.renderer.setAnimationLoop(null);
    }
    pause(on) { this.paused = on; this.loop(); }
    /* scroll driver: k = 0 close on the Maumee mouth, k = 1 the whole western basin (hero only) */
    setShot(k) { this.shotK = Math.max(0, Math.min(1, k)); }
    /* hand control: relative orbit / zoom from gesture deltas */
    steer(dth, dph) { this.fly = null; this.sph.th += dth; this.sph.ph = Math.max(.25, Math.min(1.4, this.sph.ph + dph)); this.lastInteract = performance.now(); }
    zoom(f) { this.fly = null; this.sph.r = Math.max(14, Math.min(220, this.sph.r * f)); this.lastInteract = performance.now(); }
    frame() {
      const dt = Math.min(.05, this.clock.getDelta()), now = performance.now(), frozen = document.body.classList.contains('rm');
      this.U.uTime.value += frozen ? 0 : dt;
      this.ftAvg = this.ftAvg * .95 + dt * 1000 * .05;
      if (this.ftAvg > 30 && now - (this.qT || 0) > 2000) { this.qT = now; if (this.pN > 500) { this.pN = Math.round(this.pN * .5); this.pg.setDrawRange(0, this.pN); } else if (this.pr > 1) { this.pr = 1; this.renderer.setPixelRatio(1); this.resize(); } else this.staticField = true; }
      if (this.fly) { const k = Math.min(1, (now - this.fly.t0) / this.fly.dur), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, a = this.fly.a, b = this.fly.b; this.target.lerpVectors(a.t, b.t, e); this.sph.r = a.r + (b.r - a.r) * e; this.sph.ph = a.ph + (b.ph - a.ph) * e; this.sph.th = a.th + (b.th - a.th) * e; if (k >= 1) this.fly = null; }
      else if (!frozen && !this.reduced && now - this.lastInteract > 5000) this.sph.th += dt * (this.o.hero ? .03 : .045);
      if (this.o.hero && this.shotK !== undefined && !this.fly) {
        // close shot over the Maumee mouth → wide shot of the basin, eased; idle orbit keeps breathing on top
        const e = this.shotK * this.shotK * (3 - 2 * this.shotK), C = this.close || (this.close = { t: new T.Vector3(wx(-83.38), 0, wz(41.74)), r: 30, ph: .78 });
        this.target.lerpVectors(C.t, this.home.t, e); this.sph.r = C.r + (this.home.sph.r - C.r) * e; this.sph.ph = C.ph + (this.home.sph.ph - C.ph) * e;
      }
      const th0 = this.sph.th, ph0 = this.sph.ph;
      if (this.o.hero && this.px !== undefined) { this.ex = (this.ex || 0) + (this.px * .22 - (this.ex || 0)) * .04; this.ey = (this.ey || 0) + (this.py * .07 - (this.ey || 0)) * .04; this.sph.th += this.ex; this.sph.ph += this.ey; }
      this.applyCam(); this.sph.th = th0; this.sph.ph = ph0;
      const k = 1 - Math.exp(-dt * 7), H = this.colGeo.attributes.aH, Cc = this.colGeo.attributes.aC, tt = this.U.uTime.value;
      for (let n = 0; n < this.curH.length; n++) { this.curH[n] += (this.tgtH[n] - this.curH[n]) * k; H.array[n] = this.curH[n] * (frozen ? 1 : 1 + .03 * Math.sin(tt * 1.6 + (n % 89) * .27)); for (let c = 0; c < 3; c++) { const q = 3 * n + c; this.curC[q] += (this.tgtC[q] - this.curC[q]) * k; Cc.array[q] = this.curC[q]; } }
      H.needsUpdate = true; Cc.needsUpdate = true;
      if (!this.staticField && !frozen) this.stepParticles(dt);
      const anim = o => { if (!o.on && !o.small) { o.spr.material.opacity = .25; } for (let q = 0; q < o.FP; q++) { const s = o.seeds, life = (tt * .55 + s[4 * q + 3]) % 1, v = s[4 * q + 2] * (o.on ? 1 : 0); o.fp[3 * q] = s[4 * q] * life * 1.5; o.fp[3 * q + 1] = v * life - 4.6 * life * life * (o.on ? 1 : 0) + .1; o.fp[3 * q + 2] = s[4 * q + 1] * life * 1.5; } o.fg.attributes.position.needsUpdate = true; const p = 1 + .12 * Math.sin(tt * 2.2 + o.ph), b = o.small ? 4 : 6; o.spr.scale.set(b * p, b * p, 1); };
      this.srcObjs.forEach(anim); this.paintObjs.forEach(anim);
      this.stObjs.forEach(o => {
        const c = this.field && o.k >= 0 ? this.field[o.k] : 0, inside = this.mode !== 'diff' && c >= 1;
        if (inside && !o.inside) o.pulse = 1; o.inside = inside; o.pulse = Math.max(0, o.pulse - dt * .5);
        o.pillar.material.uniforms.uC.value.set(inside ? 0xfbbf24 : (o.buoy ? 0xa78bfa : 0x22d3ee)); o.pillar.material.uniforms.uA.value = inside ? .9 + .2 * Math.sin(tt * 5) : .5;
        o.spr.material.map = inside ? this.amber : (o.buoy ? this.violet : this.cyanT); o.spr.scale.setScalar(2 + o.pulse * 3);
        o.ring.material.opacity = inside ? .5 + .3 * Math.sin(tt * 4) : 0; const rs = 1 + (inside ? (tt * 1.3 % 1) * 3 : 0); o.ring.scale.set(rs, rs, rs);
      });
      this.renderer.render(this.scene, this.cam);
      if (this.labels.length) { const w = this.el.clientWidth, h = this.el.clientHeight, v = new T.Vector3(); this.labels.forEach(L => { v.copy(L.pos); v.y += L.dy; v.project(this.cam); const vis = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05; L.el.style.opacity = vis ? 1 : 0; L.el.style.transform = `translate(${(v.x * .5 + .5) * w}px,${(-v.y * .5 + .5) * h}px) translate(-50%,-100%)`; }); }
    }
  }
  window.PlumeScene = PlumeScene;
})();
