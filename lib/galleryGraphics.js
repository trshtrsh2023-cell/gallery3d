// جرافيكس المعرض: إضاءة سبوت واقعية للوحات التي بها صور فقط، ظلال، انعكاس خفيف للأرضية، وجودة تلقائية حسب الجهاز.
// (لا يغيّر شكل المعرض: يتعامل مع المواد والإضاءة والمُصيّر فقط)

const QUALITY = {
  high: { pool: 6, shadowN: 4, map: 1024, pr: 2, refl: true, dust: true },
  med: { pool: 4, shadowN: 2, map: 512, pr: 1.5, refl: false, dust: false },
  low: { pool: 3, shadowN: 0, map: 512, pr: 1, refl: false, dust: false }
};

export function detectQuality() {
  try {
    const u = new URLSearchParams(window.location.search).get('q');
    if (u === 'low' || u === 'med' || u === 'high') return u;
    const s = window.localStorage.getItem('gq');
    if (s === 'low' || s === 'med' || s === 'high') return s;
  } catch (e) { /* تجاهل */ }
  const touch = (navigator.maxTouchPoints || 0) > 0 || window.innerWidth < 800;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  if (!touch) return (cores >= 6 && mem >= 4) ? 'high' : 'med';
  return cores >= 6 ? 'med' : 'low';
}

export function createGraphics(THREE, renderer, scene, camera, quality, LT) {
  let Q = quality;
  let cfg = QUALITY[Q];
  const light = LT || { ambient: 1, lamps: 1, led: 1 };

  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pr));
  if (cfg.shadowN > 0) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  scene.fog = new THREE.FogExp2(0x050506, 0.006);
  scene.background = new THREE.Color(0x050505);

  const gfx = { quality: Q, ceilY: 5, shadows: cfg.shadowN > 0 };

  // ---------- مصابيح السبوت (تُعاد توزيعها على أقرب اللوحات التي بها صور) ----------
  const targets = [];
  const slots = [];
  const fixMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4, metalness: 0.5 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff1d0 });
  for (let i = 0; i < cfg.pool; i++) {
    const sp = new THREE.SpotLight(0xffd9a0, 0, 18, 0.5, 0.55, 1.6);
    if (i < cfg.shadowN) {
      sp.castShadow = true;
      sp.shadow.mapSize.set(cfg.map, cfg.map);
      sp.shadow.bias = -0.0005;
      sp.shadow.normalBias = 0.02;
      sp.shadow.radius = 4;
      sp.shadow.camera.near = 0.5;
      sp.shadow.camera.far = 16;
    }
    scene.add(sp);
    scene.add(sp.target);
    const fix = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.22, 12), fixMat);
    const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.07, 12), bulbMat);
    bulb.rotation.x = Math.PI / 2;
    bulb.position.y = -0.115;
    fix.add(body, bulb);
    fix.visible = false;
    scene.add(fix);
    slots.push({ light: sp, fix, cur: -1, want: -1, k: 0 });
  }

  // لوحة بها صورة تستحق إضاءة (الفارغة لا تُسجَّل)
  gfx.addTarget = (center, rotY) => {
    targets.push({ p: center.clone(), n: new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY)) });
  };

  function place(slot, t) {
    const pos = t.p.clone().addScaledVector(t.n, 1.8);
    pos.y = Math.max(t.p.y + 1.2, gfx.ceilY - 0.15);
    slot.light.position.copy(pos);
    slot.light.target.position.copy(t.p);
    slot.light.target.updateMatrixWorld();
    slot.fix.position.copy(pos);
    slot.fix.position.y += 0.08;
    slot.fix.lookAt(t.p);
    slot.fix.rotateX(Math.PI / 2);
  }

  let pickT = 0;
  const _dir = new THREE.Vector3();
  const _to = new THREE.Vector3();
  function pickTargets() {
    if (!targets.length) return;
    camera.getWorldDirection(_dir);
    const scored = targets.map((t, i) => {
      _to.copy(t.p).sub(camera.position);
      const d = _to.length();
      _to.normalize();
      const front = _dir.dot(_to);
      return { i, s: d + (front < 0 ? 8 : 0) - front * 3 };
    }).sort((a, b) => a.s - b.s).slice(0, slots.length).map((o) => o.i);
    const set = new Set(scored);
    const free = [];
    slots.forEach((sl) => {
      if (sl.cur >= 0 && set.has(sl.cur)) { sl.want = sl.cur; set.delete(sl.cur); }
      else if (sl.want >= 0 && set.has(sl.want)) { set.delete(sl.want); }
      else free.push(sl);
    });
    const rest = Array.from(set);
    free.forEach((sl, idx) => { sl.want = idx < rest.length ? rest[idx] : -1; });
  }

  // ---------- انعكاس خفيف للأرضية (للجودة العالية فقط) ----------
  let rt = null, vcam = null, floorMesh = null;
  const texMat = new THREE.Matrix4();
  let reflOn = false;
  let reflFrame = 0;
  const reflAmt = { value: 0.06 };
  if (cfg.refl) {
    rt = new THREE.WebGLRenderTarget(512, 512, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    vcam = new THREE.PerspectiveCamera();
    reflOn = true;
  }
  gfx.patchFloor = (mat, mesh) => {
    floorMesh = mesh;
    if (!rt) return;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tRefl = { value: rt.texture };
      shader.uniforms.texMat = { value: texMat };
      shader.uniforms.reflAmt = reflAmt;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vRUv;\nuniform mat4 texMat;')
        .replace('#include <fog_vertex>', '#include <fog_vertex>\nvRUv = texMat * modelMatrix * vec4( transformed, 1.0 );');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vRUv;\nuniform sampler2D tRefl;\nuniform float reflAmt;')
        .replace('#include <tonemapping_fragment>',
          'vec3 rc = texture2DProj( tRefl, vRUv ).rgb;\n' +
          'float fres = 0.25 + 0.75 * pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 3.0 );\n' +
          'gl_FragColor.rgb = mix( gl_FragColor.rgb, rc, reflAmt * fres );\n#include <tonemapping_fragment>');
    };
    mat.customProgramCacheKey = () => 'galleryFloorRefl';
  };

  const _cp = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3(), _q = new THREE.Quaternion();
  function renderReflection() {
    camera.updateMatrixWorld();
    camera.getWorldPosition(_cp);
    camera.getWorldQuaternion(_q);
    _look.set(0, 0, -1).applyQuaternion(_q).add(_cp);
    _up.set(0, 1, 0).applyQuaternion(_q);
    vcam.position.set(_cp.x, -_cp.y, _cp.z);
    vcam.up.set(_up.x, -_up.y, _up.z);
    vcam.lookAt(_look.x, -_look.y, _look.z);
    vcam.projectionMatrix.copy(camera.projectionMatrix);
    vcam.updateMatrixWorld();
    vcam.matrixWorldInverse.copy(vcam.matrixWorld).invert();
    texMat.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    texMat.multiply(vcam.projectionMatrix);
    texMat.multiply(vcam.matrixWorldInverse);
    if (floorMesh) floorMesh.visible = false;
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, vcam);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = auto;
    if (floorMesh) floorMesh.visible = true;
  }

  // ---------- غبار ضوئي خفيف ----------
  if (cfg.dust) {
    const n = 260, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 40;
      pos[i * 3 + 1] = 0.4 + Math.random() * 3.6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 40;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dust = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff0d0, size: 0.025, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    dust.frustumCulled = false;
    scene.add(dust);
    gfx.dust = dust;
  }

  // ---------- تحديث كل إطار + تخفيض الجودة تلقائياً عند البطء ----------
  let acc = 0, cnt = 0, degrades = 0;
  gfx.degrade = () => {
    degrades++;
    if (reflOn) { reflOn = false; reflAmt.value = 0; if (gfx.dust) gfx.dust.visible = false; return; }
    if (renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = false;
      slots.forEach((s) => { s.light.castShadow = false; });
      scene.traverse((o) => { if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); } });
      gfx.shadows = false;
      return;
    }
    renderer.setPixelRatio(1);
    renderer.setSize(window.innerWidth, window.innerHeight);
  };

  gfx.update = (dt) => {
    acc += dt; cnt++;
    if (cnt >= 150) {
      if (degrades < 3 && acc / cnt > 0.036) gfx.degrade();
      acc = 0; cnt = 0;
    }
    pickT -= dt;
    if (pickT <= 0) { pickT = 0.25; pickTargets(); }
    slots.forEach((sl) => {
      if (sl.want !== sl.cur) {
        sl.k -= dt * 3;
        if (sl.k <= 0) { sl.k = 0; sl.cur = sl.want; if (sl.cur >= 0) place(sl, targets[sl.cur]); sl.fix.visible = sl.cur >= 0; }
      } else if (sl.cur >= 0) {
        sl.k = Math.min(1, sl.k + dt * 3);
      }
      sl.light.intensity = 9 * sl.k * light.lamps;
    });
  };

  gfx.render = () => {
    if (reflOn && rt && (reflFrame++ % 2 === 0)) renderReflection();
    renderer.render(scene, camera);
  };

  gfx.resize = () => {
    if (rt) { const s = Math.min(768, Math.round(window.innerWidth * 0.5)); rt.setSize(s, Math.round(s * window.innerHeight / window.innerWidth)); }
  };
  gfx.resize();

  gfx.dispose = () => { if (rt) rt.dispose(); };

  // تفعيل الظل/الاستقبال على كل مجسم داخل مجموعة
  gfx.shade = (obj, cast = true, receive = true) => {
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; } });
  };

  return gfx;
}
