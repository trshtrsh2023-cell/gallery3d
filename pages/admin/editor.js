import { useEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import {
  DEFAULT_FRAMES, FRAME_STYLE, FRAME_LIMITS, ROOM_WALLS,
  normalizeFrames, assignPhotosToFrames, prepareDisplayTexture, fitImage, makeEmptyFrameTexture
} from '../../lib/galleryLayout';
import { OBJECT_KINDS, MAX_OBJECTS, TEXT_FONTS, FONTS_CSS_HREF, DEFAULT_LIGHTING, normalizeLighting, normalizeObjects, buildDefaultObjects, createObjectMesh, applyObjectTransform, objectBox } from '../../lib/galleryObjects';

let uidCounter = 1;
const newUid = (prefix = 'f') => prefix + (uidCounter++);
const newObjUid = () => 'o' + Date.now().toString(36) + (uidCounter++);
const KC = { frame: 'f', wall: 'w', obj: 'o' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = (v) => Math.round(v * 1000) / 1000;
const RAD2DEG = 180 / Math.PI;

function createEngine(THREE, host, cb) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14110e);
  const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 400);
  camera.rotation.order = 'YXZ';
  camera.position.set(0, 2.4, 13.5);
  let yaw = 0;
  let pitch = -0.12;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.appendChild(renderer.domElement);
  const dom = renderer.domElement;
  dom.style.display = 'block';
  dom.tabIndex = 0;
  dom.style.outline = 'none';

  const ambL = new THREE.AmbientLight(0xfff5ea, 0.6);
  const hemL = new THREE.HemisphereLight(0xfff1de, 0x3a2a1c, 0.3);
  const sun = new THREE.DirectionalLight(0xfff0dd, 0.25);
  scene.add(ambL, hemL);
  sun.position.set(6, 12, 8);
  scene.add(sun);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.75 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const grid = new THREE.GridHelper(90, 90, 0x8a7448, 0x3a3025);
  grid.position.y = 0.012;
  scene.add(grid);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe3ddd3, roughness: 0.85 });
  const wallNodes = new Map();

  function createWallMesh(uid) {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), wallMat.clone());
    mesh.userData.wallUid = uid;
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
      new THREE.LineBasicMaterial({ color: 0xffc94d })
    );
    group.add(mesh, outline);
    outline.visible = false;
    return { uid, group, mesh, outline };
  }

  function syncWalls(list, keys) {
    const alive = new Set();
    list.forEach((w) => {
      alive.add(w.uid);
      let nd = wallNodes.get(w.uid);
      if (!nd) { nd = createWallMesh(w.uid); wallNodes.set(w.uid, nd); scene.add(nd.group); }
      nd.group.position.set(w.x, w.y, w.z);
      nd.group.rotation.y = w.r || 0;
      nd.mesh.scale.set(w.width, w.height, w.depth);
      nd.outline.scale.set(w.width, w.height, w.depth);
      nd.outline.visible = keys.has('w:' + w.uid);
    });
    wallNodes.forEach((nd, uid) => {
      if (alive.has(uid)) return;
      scene.remove(nd.group);
      wallNodes.delete(uid);
    });
  }

  const loader = new THREE.TextureLoader();
  const texCache = new Map();
  function loadPhoto(url, done) {
    let e = texCache.get(url);
    if (e) { if (e.map) done(e); else if (!e.failed) e.waiters.push(done); return; }
    e = { map: null, aspect: 1.5, waiters: [done], failed: false };
    texCache.set(url, e);
    loader.load(url, (t) => {
      const r = prepareDisplayTexture(THREE, t, 512);
      e.map = r.map; e.aspect = r.aspect;
      e.waiters.splice(0).forEach((fn) => fn(e));
    }, undefined, () => { e.failed = true; e.waiters.length = 0; });
  }

  const nodes = new Map();
  const D = FRAME_STYLE;

  function makeLabelTexture(n) {
    const c = document.createElement('canvas');
    c.width = 160; c.height = 80;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(15,12,9,.88)';
    const rr = 18;
    ctx.beginPath();
    ctx.moveTo(rr, 4); ctx.lineTo(160 - rr, 4); ctx.quadraticCurveTo(156, 4, 156, rr);
    ctx.lineTo(156, 80 - rr); ctx.quadraticCurveTo(156, 76, 160 - rr, 76);
    ctx.lineTo(rr, 76); ctx.quadraticCurveTo(4, 76, 4, 80 - rr);
    ctx.lineTo(4, rr); ctx.quadraticCurveTo(4, 4, rr, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(245,158,11,.9)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#f5d98c';
    ctx.font = '700 44px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 80, 42);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function createNode(uid) {
    const group = new THREE.Group();
    const img = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x222222 }));
    img.position.z = D.IMAGE_OFFSET;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, D.DEPTH), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.45 }));
    img.userData.uid = uid;
    frame.userData.uid = uid;
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 0.14)),
      new THREE.LineBasicMaterial({ color: 0xffc94d })
    );
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 0.08), 0.9, 0xffc94d, 0.26, 0.16);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeLabelTexture(0), depthTest: true }));
    label.scale.set(0.5, 0.25, 1);
    group.add(frame, img, outline, arrow, label);
    outline.visible = false;
    arrow.visible = false;
    return { uid, group, img, frame, outline, arrow, label, mode: null, photoUrl: null, emptyN: null, emptyTex: null, labelN: null, aspect: 1.5, s: 1 };
  }

  function layoutNode(nd) {
    let w, h;
    if (nd.photoUrl) {
      const f = fitImage(nd.aspect, nd.s);
      w = f.w; h = f.h;
    } else {
      w = D.EMPTY_W * nd.s; h = D.EMPTY_H * nd.s;
    }
    nd.img.scale.set(w, h, 1);
    nd.frame.scale.set(w + D.PAD * nd.s, h + D.PAD * nd.s, 1);
    nd.outline.scale.set(w + D.PAD * nd.s + 0.1, h + D.PAD * nd.s + 0.1, 1);
    nd.label.position.set(0, (h + D.PAD * nd.s) / 2 + 0.22, 0.12);
  }

  function sync(list, keys) {
    const alive = new Set();
    list.forEach((f) => {
      alive.add(f.uid);
      let nd = nodes.get(f.uid);
      if (!nd) { nd = createNode(f.uid); nodes.set(f.uid, nd); scene.add(nd.group); }
      nd.group.position.set(f.x, f.y, f.z);
      nd.group.rotation.y = f.r;
      nd.s = f.s;

      if (f.photoUrl) {
        if (nd.mode !== 'photo' || nd.photoUrl !== f.photoUrl) {
          nd.mode = 'photo';
          nd.photoUrl = f.photoUrl;
          nd.aspect = 1.5;
          nd.img.material = new THREE.MeshBasicMaterial({ color: 0x2a2a2a });
          const url = f.photoUrl;
          loadPhoto(url, (e) => {
            if (nd.photoUrl !== url || !e.map) return;
            nd.img.material = new THREE.MeshBasicMaterial({ map: e.map });
            nd.aspect = e.aspect;
            layoutNode(nd);
          });
        }
      } else if (nd.mode !== 'empty' || nd.emptyN !== f.n) {
        nd.mode = 'empty';
        nd.photoUrl = null;
        if (nd.emptyTex) nd.emptyTex.dispose();
        nd.emptyTex = makeEmptyFrameTexture(THREE, f.n);
        nd.emptyN = f.n;
        nd.img.material = new THREE.MeshBasicMaterial({ map: nd.emptyTex });
      }

      if (nd.labelN !== f.n) {
        if (nd.label.material.map) nd.label.material.map.dispose();
        nd.label.material.map = makeLabelTexture(f.n);
        nd.label.material.needsUpdate = true;
        nd.labelN = f.n;
      }
      layoutNode(nd);
      const on = keys.has('f:' + f.uid);
      nd.outline.visible = on;
      nd.arrow.visible = on;
    });
    nodes.forEach((nd, uid) => {
      if (alive.has(uid)) return;
      scene.remove(nd.group);
      if (nd.emptyTex) nd.emptyTex.dispose();
      if (nd.label.material.map) nd.label.material.map.dispose();
      nodes.delete(uid);
    });
  }

  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function castFromEvent(ev) {
    const rect = dom.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray;
  }
  function framePickables() {
    const out = [];
    nodes.forEach((nd) => out.push(nd.frame, nd.img));
    return out;
  }
  function wallMeshList() {
    const out = [];
    wallNodes.forEach((nd) => out.push(nd.mesh));
    return out;
  }

  // ----- المجسمات: مزهريات / نباتات / نصوص -----
  const objNodes = new Map();
  const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  function syncObjects(list, keys) {
    const alive = new Set();
    list.forEach((o) => {
      alive.add(o.uid);
      const sig = o.kind + '|' + (o.kind === 'text' ? [o.text, o.color, o.font, o.stroke, o.strokeColor, o.shadow].join('|') : '');
      let nd = objNodes.get(o.uid);
      if (nd && nd.sig !== sig) { scene.remove(nd.group); scene.remove(nd.outline); objNodes.delete(o.uid); nd = null; }
      if (!nd) {
        const group = createObjectMesh(THREE, o);
        const outline = new THREE.LineSegments(outlineGeo, new THREE.LineBasicMaterial({ color: 0xffc94d }));
        scene.add(group, outline);
        nd = { group, outline, sig };
        objNodes.set(o.uid, nd);
      }
      applyObjectTransform(nd.group, o);
      let bx = objectBox(o);
      if (o.kind === 'text') {
        const ts = nd.group.children[0] && nd.group.children[0].userData.textSize;
        if (ts) bx = { w: ts.w * o.s, h: ts.h * o.s, d: 0.3 * o.s };
      }
      nd.outline.scale.set(bx.w + 0.1, bx.h + 0.1, bx.d + 0.1);
      nd.outline.position.set(o.x, o.kind === 'text' ? o.y : o.y + bx.h / 2, o.z);
      nd.outline.rotation.y = o.r || 0;
      nd.outline.visible = keys.has('o:' + o.uid);
    });
    objNodes.forEach((nd, uid) => {
      if (alive.has(uid)) return;
      scene.remove(nd.group); scene.remove(nd.outline);
      objNodes.delete(uid);
    });
  }
  function objPickables() {
    const out = [];
    objNodes.forEach((nd) => nd.group.traverse((m) => { if (m.isMesh) out.push(m); }));
    return out;
  }
  function pickHit(h) {
    if (!h) return null;
    if (h.object.userData.uid) return { type: 'frame', uid: h.object.userData.uid };
    if (h.object.userData.objUid) return { type: 'obj', uid: h.object.userData.objUid };
    if (h.object.userData.wallUid) return { type: 'wall', uid: h.object.userData.wallUid };
    return null;
  }

  function placementFromHit(h) {
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    if (Math.abs(n.y) > 0.5) return null;
    const axis = Math.abs(n.x) > Math.abs(n.z) ? 'x' : 'z';
    return { x: h.point.x, y: h.point.y, z: h.point.z, r: Math.atan2(n.x, n.z), axis };
  }
  function wallPlacement(rayObj) {
    const meshes = wallMeshList();
    if (!meshes.length) return null;
    const hits = rayObj.intersectObjects(meshes, false);
    for (const h of hits) {
      const p = placementFromHit(h);
      if (p) return p;
    }
    return null;
  }

  let looking = false;
  let dragging = null;
  let lastX = 0;
  let lastY = 0;
  const keys = new Set();
  let speed = 5;

  function onContext(e) { e.preventDefault(); }
  function onDown(e) {
    dom.focus();
    if (e.button === 2 || e.button === 1) {
      looking = true; lastX = e.clientX; lastY = e.clientY; e.preventDefault();
      return;
    }
    if (e.button === 0) {
      const hits = castFromEvent(e).intersectObjects([...framePickables(), ...wallMeshList(), ...objPickables()], false);
      const hit = pickHit(hits[0]);
      if (hit && (e.ctrlKey || e.metaKey || e.shiftKey)) { cb.toggleMulti(hit); return; }
      if (hit) {
        cb.pick(hit.type, hit.uid);
        dragging = { type: hit.type, uid: hit.uid, started: false, sx: e.clientX, sy: e.clientY };
      } else {
        cb.clear();
      }
    }
  }
  function onMove(e) {
    if (looking) {
      yaw -= (e.clientX - lastX) * 0.0035;
      pitch -= (e.clientY - lastY) * 0.0035;
      pitch = clamp(pitch, -1.5, 1.5);
      lastX = e.clientX; lastY = e.clientY;
      return;
    }
    if (dragging) {
      if (!dragging.started) {
        if (Math.hypot(e.clientX - dragging.sx, e.clientY - dragging.sy) < 5) return;
        dragging.started = true;
        cb.beginGesture();
        if (dragging.type === 'wall' || dragging.type === 'obj') {
          const nd0 = dragging.type === 'wall' ? wallNodes.get(dragging.uid) : objNodes.get(dragging.uid);
          const p0 = new THREE.Vector3();
          const ok0 = castFromEvent(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p0);
          dragging.off = (ok0 && nd0) ? { x: nd0.group.position.x - p0.x, z: nd0.group.position.z - p0.z } : { x: 0, z: 0 };
        }
      }
      if (dragging.type === 'frame') {
        const p = wallPlacement(castFromEvent(e));
        if (!p) return;
        const step = cb.snapStep();
        let { x, y, z } = p;
        if (step) {
          y = Math.round(y / step) * step;
          if (p.axis === 'x') z = Math.round(z / step) * step; else x = Math.round(x / step) * step;
        }
        cb.moveFrame(dragging.uid, { x: r3(x), y: r3(clamp(y, FRAME_LIMITS.Y_MIN, FRAME_LIMITS.Y_MAX)), z: r3(z), r: r3(p.r) });
      } else if (dragging.type === 'wall' || dragging.type === 'obj') {
        const tp = new THREE.Vector3();
        const okp = castFromEvent(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), tp);
        if (okp && dragging.off) {
          const step = cb.snapStep();
          let nx = tp.x + dragging.off.x;
          let nz = tp.z + dragging.off.z;
          if (step) {
            nx = Math.round(nx / step) * step;
            nz = Math.round(nz / step) * step;
          }
          if (dragging.type === 'wall') cb.moveWall(dragging.uid, { x: r3(nx), z: r3(nz) });
          else cb.moveObj(dragging.uid, { x: r3(nx), z: r3(nz) });
        }
      }
    }
  }
  function onUp(e) {
    if (e.button === 0) dragging = null;
    if (e.button === 2 || e.button === 1) looking = false;
  }
  function onWheel(e) {
    e.preventDefault();
    speed = clamp(speed * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.5, 40);
    cb.speed(speed);
  }
  function isTyping(e) {
    const t = e.target;
    return t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName);
  }
  function onKeyDown(e) {
    if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    keys.add(e.code);
  }
  function onKeyUp(e) { keys.delete(e.code); }
  function onBlur() { keys.clear(); looking = false; dragging = null; }


  // ====================== التحكم باللمس (الهواتف والأجهزة اللوحية) ======================
  // عصا تحكم يسار الشاشة للحركة، سحب بإصبع على المشهد للنظر، لمسة لتحديد إطار/جدار،
  // وسحب الإطار/الجدار المحدد لنقله. أزرار ▲▼ للارتفاع و ⚡ لضبط السرعة.
  const isTouchDevice = (typeof window !== 'undefined') && (('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0);
  const joy = { on: false, x: 0, y: 0, id: null };
  let vUp = false;
  let vDown = false;
  let tl = null; // اللمسة الحالية على المشهد
  const touchEls = [];
  dom.style.touchAction = 'none';

  function mk(tag, css, txt) {
    const el = document.createElement(tag);
    el.style.cssText = css;
    if (txt) el.textContent = txt;
    host.appendChild(el);
    touchEls.push(el);
    return el;
  }

  function hitAt(cx, cy) {
    const hits = castFromEvent({ clientX: cx, clientY: cy }).intersectObjects([...framePickables(), ...wallMeshList(), ...objPickables()], false);
    return pickHit(hits[0]);
  }

  function onTouchStartScene(e) {
    if (tl) return;
    const t = e.changedTouches[0];
    e.preventDefault();
    const hit = hitAt(t.clientX, t.clientY);
    const alreadySelected = !!(hit && cb.isSelected(hit.type, hit.uid));
    tl = { id: t.identifier, sx: t.clientX, sy: t.clientY, lx: t.clientX, ly: t.clientY, moved: false, hit, mode: alreadySelected ? 'drag' : 'look' };
    if (hit && cb.multiMode()) {
      cb.toggleMulti(hit);
      tl.mode = 'none';
    } else if (hit && !alreadySelected) {
      cb.pick(hit.type, hit.uid);
    }
    if (tl.mode === 'drag') dragging = { type: hit.type, uid: hit.uid, started: false, sx: t.clientX, sy: t.clientY };
  }
  function onTouchMoveScene(e) {
    if (!tl) return;
    for (const t of e.changedTouches) {
      if (t.identifier !== tl.id) continue;
      e.preventDefault();
      if (!tl.moved && Math.hypot(t.clientX - tl.sx, t.clientY - tl.sy) > 8) tl.moved = true;
      if (!tl.moved) return;
      if (tl.mode === 'drag') {
        onMove({ clientX: t.clientX, clientY: t.clientY });
      } else if (tl.mode === 'look') {
        yaw -= (t.clientX - tl.lx) * 0.005;
        pitch -= (t.clientY - tl.ly) * 0.005;
        pitch = clamp(pitch, -1.5, 1.5);
      }
      tl.lx = t.clientX; tl.ly = t.clientY;
    }
  }
  function onTouchEndScene(e) {
    if (!tl) return;
    for (const t of e.changedTouches) {
      if (t.identifier !== tl.id) continue;
      // لمسة قصيرة على فراغ = إلغاء التحديد
      if (!tl.moved && !tl.hit && !cb.multiMode()) cb.clear();
      dragging = null;
      tl = null;
    }
  }

  if (isTouchDevice) {
    dom.addEventListener('touchstart', onTouchStartScene, { passive: false });
    dom.addEventListener('touchmove', onTouchMoveScene, { passive: false });
    dom.addEventListener('touchend', onTouchEndScene, { passive: false });
    dom.addEventListener('touchcancel', onTouchEndScene, { passive: false });

    // عصا الحركة (يسار الشاشة)
    const base = mk('div', 'position:absolute;left:18px;bottom:18px;width:116px;height:116px;border-radius:50%;background:rgba(15,23,42,.55);border:1.5px solid rgba(255,255,255,.35);touch-action:none;z-index:30;');
    const knob = mk('div', 'position:absolute;left:34px;top:34px;width:48px;height:48px;border-radius:50%;background:rgba(56,189,248,.9);pointer-events:none;');
    host.removeChild(knob); touchEls.splice(touchEls.indexOf(knob), 1); base.appendChild(knob);
    const setJoy = (cx, cy, r) => {
      const dx = cx - r.left - r.width / 2;
      const dy = cy - r.top - r.height / 2;
      const max = r.width / 2 - 10;
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / max);
      joy.x = (dx / d) * k;
      joy.y = (dy / d) * k;
      knob.style.transform = 'translate(' + (joy.x * max) + 'px,' + (joy.y * max) + 'px)';
    };
    const joyEnd = () => { joy.on = false; joy.x = 0; joy.y = 0; joy.id = null; knob.style.transform = 'translate(0,0)'; };
    base.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); const t = e.changedTouches[0]; joy.on = true; joy.id = t.identifier; setJoy(t.clientX, t.clientY, base.getBoundingClientRect()); }, { passive: false });
    base.addEventListener('touchmove', (e) => { e.preventDefault(); e.stopPropagation(); for (const t of e.changedTouches) if (t.identifier === joy.id) setJoy(t.clientX, t.clientY, base.getBoundingClientRect()); }, { passive: false });
    base.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); joyEnd(); }, { passive: false });
    base.addEventListener('touchcancel', joyEnd, { passive: false });

    // أزرار الارتفاع والسرعة (يمين الشاشة)
    const btnCss = 'position:absolute;right:16px;width:52px;height:52px;border-radius:14px;background:rgba(15,23,42,.6);border:1.5px solid rgba(255,255,255,.35);color:#e2e8f0;font-size:20px;display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none;-webkit-user-select:none;z-index:30;';
    const hold = (el, on, off) => {
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); on(); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); off(); }, { passive: false });
      el.addEventListener('touchcancel', off, { passive: false });
    };
    const up = mk('div', btnCss + 'bottom:150px;', '▲');
    const down = mk('div', btnCss + 'bottom:88px;', '▼');
    hold(up, () => { vUp = true; }, () => { vUp = false; });
    hold(down, () => { vDown = true; }, () => { vDown = false; });
    const fast = mk('div', btnCss + 'bottom:26px;right:16px;width:52px;font-size:13px;', 'سرعة');
    fast.addEventListener('touchstart', (e) => {
      e.preventDefault(); e.stopPropagation();
      speed = speed >= 12 ? 3 : speed * 2;
      cb.speed(speed);
    }, { passive: false });
  }
  // ====================================================================================

  dom.addEventListener('contextmenu', onContext);
  dom.addEventListener('mousedown', onDown);
  dom.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  function resize() {
    const w = host.clientWidth || 800;
    const h = host.clientHeight || 600;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(host);

  const clock = new THREE.Clock();
  let raf = 0;
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const mv = new THREE.Vector3();
  function animate() {
    raf = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.1);
    camera.rotation.set(pitch, yaw, 0);
    fwd.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    mv.set(0, 0, 0);
    if (keys.has('KeyW')) mv.add(fwd);
    if (keys.has('KeyS')) mv.sub(fwd);
    if (keys.has('KeyD')) mv.add(right);
    if (keys.has('KeyA')) mv.sub(right);
    if (keys.has('KeyE') || keys.has('Space')) mv.y += 1;
    if (keys.has('KeyQ') || keys.has('KeyC')) mv.y -= 1;
    if (joy.on) { mv.addScaledVector(fwd, -joy.y); mv.addScaledVector(right, joy.x); }
    if (vUp) mv.y += 1;
    if (vDown) mv.y -= 1;
    if (mv.lengthSq() > 0) {
      const mag = Math.min(1, mv.length());
      mv.normalize().multiplyScalar(mag * speed * dt * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3 : 1));
      camera.position.add(mv);
      camera.position.y = Math.max(0.2, camera.position.y);
    }
    renderer.render(scene, camera);
  }
  animate();

  return {
    sync,
    syncWalls,
    syncObjects,
    setAmbient(k) { ambL.intensity = 0.6 * k; hemL.intensity = 0.3 * k; sun.intensity = 0.25 * k; },
    focusObject(o) {
      camera.position.set(o.x + Math.sin(o.r || 0) * 4, Math.max(1.2, o.y + 0.5), o.z + Math.cos(o.r || 0) * 4);
      yaw = o.r || 0;
      pitch = 0;
    },
    frontGround() {
      const d = 3.5;
      return { x: r3(camera.position.x - Math.sin(yaw) * d), z: r3(camera.position.z - Math.cos(yaw) * d), r: r3(yaw) };
    },
    setSpeed(v) { speed = v; },
    focusFrame(f) {
      const d = 3.4 * Math.max(1, f.s);
      camera.position.set(f.x + Math.sin(f.r) * d, Math.max(0.6, f.y + 0.15), f.z + Math.cos(f.r) * d);
      yaw = f.r;
      pitch = 0;
    },
    focusWall(w) {
      const d = 5.0;
      const nx = Math.sin(w.r || 0);
      const nz = Math.cos(w.r || 0);
      camera.position.set(w.x + nx * d, w.y + 0.5, w.z + nz * d);
      yaw = (w.r || 0) + Math.PI;
      pitch = 0;
    },
    frontPlacement() {
      const meshes = wallMeshList();
      if (meshes.length > 0) {
        ray.set(camera.position.clone(), fwd.clone().normalize());
        const hits = ray.intersectObjects(meshes, false);
        for (const h of hits) {
          const p = placementFromHit(h);
          if (p) return { x: r3(p.x), y: r3(clamp(p.y, FRAME_LIMITS.Y_MIN, FRAME_LIMITS.Y_MAX)), z: r3(p.z), r: r3(p.r) };
        }
      }
      const hx = -Math.sin(yaw);
      const hz = -Math.cos(yaw);
      return { x: r3(camera.position.x + hx * 4), y: 1.6, z: r3(camera.position.z + hz * 4), r: r3(yaw) };
    },
    snapToWall(f) {
      const nx = Math.sin(f.r);
      const nz = Math.cos(f.r);
      const origin = new THREE.Vector3(f.x + nx * 0.3, f.y, f.z + nz * 0.3);
      let best = null;
      const meshes = wallMeshList();
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dz]) => {
        ray.set(origin, new THREE.Vector3(dx, 0, dz));
        const hits = ray.intersectObjects(meshes, false);
        for (const h of hits) {
          const p = placementFromHit(h);
          if (p) { if (!best || h.distance < best.d) best = { d: h.distance, p }; break; }
        }
      });
      if (!best) return null;
      return { x: r3(best.p.x), y: f.y, z: r3(best.p.z), r: r3(best.p.r) };
    },
    dispose() {
      cancelAnimationFrame(raf);
      dom.removeEventListener('contextmenu', onContext);
      dom.removeEventListener('mousedown', onDown);
      dom.removeEventListener('touchstart', onTouchStartScene);
      dom.removeEventListener('touchmove', onTouchMoveScene);
      dom.removeEventListener('touchend', onTouchEndScene);
      dom.removeEventListener('touchcancel', onTouchEndScene);
      touchEls.forEach((el) => { if (el.parentNode) el.parentNode.removeChild(el); });
      dom.removeEventListener('wheel', onWheel);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (ro) ro.disconnect();
      renderer.dispose();
      if (dom.parentNode) dom.parentNode.removeChild(dom);
    }
  };
}

function NumField({ label, value, onChange, step = 0.05, digits = 2, suffix }) {
  const fmt = (v) => String(Math.round(v * 10 ** digits) / 10 ** digits);
  const [txt, setTxt] = useState(fmt(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setTxt(fmt(value)); }, [value, focus]);
  return (
    <label className="nf">
      <span>{label}</span>
      <div className="nfbox">
        <input
          dir="ltr"
          inputMode="decimal"
          value={txt}
          onFocus={() => setFocus(true)}
          onBlur={() => { setFocus(false); setTxt(fmt(value)); }}
          onChange={(e) => {
            setTxt(e.target.value);
            const n = parseFloat(e.target.value);
            if (Number.isFinite(n)) onChange(n);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); onChange(value + step); }
            if (e.key === 'ArrowDown') { e.preventDefault(); onChange(value - step); }
          }}
        />
        {suffix && <em>{suffix}</em>}
      </div>
    </label>
  );
}


// العناصر المرتبطة بجدار (لوحات/مجسمات): القريبة من وجهَيه ضمن حدوده.
// عند نقل/تدوير الجدار تُنقل وتُدار معه (إذا كان خيار «تحريك الجدار مع محتوياته» مفعّلاً).
function isNearWall(item, w, margin) {
  const co = Math.cos(w.r || 0), so = Math.sin(w.r || 0);
  const px = item.x - w.x, pz = item.z - w.z;
  const lx = px * co - pz * so;
  const lz = px * so + pz * co;
  return Math.abs(lx) <= w.width / 2 + margin && Math.abs(lz) <= w.depth / 2 + margin && Math.abs(item.y - w.y) <= w.height / 2 + 0.5;
}
function carryWithWall(items, oldW, newW, margin, shiftY) {
  const dr = (newW.r || 0) - (oldW.r || 0);
  if (!dr && newW.x === oldW.x && newW.y === oldW.y && newW.z === oldW.z) return items;
  const co = Math.cos(oldW.r || 0), so = Math.sin(oldW.r || 0);
  const cn = Math.cos(newW.r || 0), sn = Math.sin(newW.r || 0);
  return items.map((f) => {
    if (!isNearWall(f, oldW, margin)) return f;
    const px = f.x - oldW.x, pz = f.z - oldW.z;
    const lx = px * co - pz * so;
    const lz = px * so + pz * co;
    return {
      ...f,
      x: r3(newW.x + lx * cn + lz * sn),
      z: r3(newW.z - lx * sn + lz * cn),
      y: shiftY(f) ? r3(f.y + (newW.y - oldW.y)) : f.y,
      r: r3((f.r || 0) + dr)
    };
  });
}

export default function GalleryEditor() {
  const router = useRouter();
  const hostRef = useRef(null);
  const engineRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [threeReady, setThreeReady] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [frames, setFrames] = useState([]);
  const [walls, setWalls] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [photoOf, setPhotoOf] = useState({});
  const [sel, setSel] = useState(null);
  const [selWall, setSelWall] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [snap, setSnap] = useState(false);
  const [speed, setSpeed] = useState(5);
  const [help, setHelp] = useState(true);
  const [nDraft, setNDraft] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [objects, setObjects] = useState([]);
  const [selObj, setSelObj] = useState(null);
  const [extra, setExtra] = useState([]);          // عناصر إضافية محددة (تحديد متعدد) بصيغة 'f:uid' / 'w:uid' / 'o:uid'
  const [lighting, setLighting] = useState(DEFAULT_LIGHTING);
  const [carry, setCarry] = useState(true);        // تحريك الجدار مع لوحاته ومجسماته
  const [multiMode, setMultiMode] = useState(false);

  const undoRef = useRef([]);
  const redoRef = useRef([]);
  const lastUndo = useRef({ key: null, t: 0 });
  const live = useRef({});
  const primaryKey = sel ? 'f:' + sel : selWall ? 'w:' + selWall : selObj ? 'o:' + selObj : null;
  const selKeys = new Set([...(primaryKey ? [primaryKey] : []), ...extra]);
  const selKeysStr = [...selKeys].sort().join(',');
  live.current = { frames, walls, objects, photoOf, sel, selWall, selObj, snap, photos, selKeys, carry, multiMode, primaryKey };
  const cbRef = useRef({});

  const selFrame = frames.find((f) => f.uid === sel) || null;
  const selWallObj = walls.find((w) => w.uid === selWall) || null;
  const selObjObj = objects.find((o) => o.uid === selObj) || null;
  const photoById = {};
  photos.forEach((p) => { photoById[String(p.id)] = p; });
  const placedIds = new Set(Object.values(photoOf));
  const unplaced = photos.filter((p) => !placedIds.has(String(p.id)));
  const filled = frames.filter((f) => photoOf[f.uid]).length;

  const showToast = useCallback((msg, kind = 'ok') => {
    setToast({ msg, kind });
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const me = await fetch('/api/admin/me').catch(() => null);
      if (!me || !me.ok) { router.replace('/admin/login'); return; }
      const [lay, ph] = await Promise.all([
        fetch('/api/layout').then((r) => r.json()).catch(() => null),
        fetch('/api/admin/photos').then((r) => (r.ok ? r.json() : [])).catch(() => [])
      ]);
      if (cancelled) return;
      
      const baseFrames = normalizeFrames(lay && lay.frames);
      const listFrames = (baseFrames.length ? baseFrames : DEFAULT_FRAMES).map((f) => ({ ...f, uid: newUid('f'), origN: f.n }));
      
      const baseWalls = (lay && lay.walls) ? lay.walls : ROOM_WALLS.map((w, i) => ({
        uid: 'w' + (i + 1),
        width: w[0], height: w[1], depth: w[2],
        x: w[3], y: w[4], z: w[5],
        r: w[6] || 0
      }));
      const listWalls = baseWalls.map((w) => ({ ...w, uid: w.uid || newUid('w') }));

      const phArr = Array.isArray(ph) ? ph : [];
      const { byFrame } = assignPhotosToFrames(phArr, listFrames, (p) => p.slot_index);
      const po = {};
      listFrames.forEach((f) => { const p = byFrame.get(f.n); if (p) po[f.uid] = String(p.id); });

      setFrames(listFrames);
      setWalls(listWalls);
      setObjects(normalizeObjects(lay && lay.objects) || buildDefaultObjects(listWalls));
      setLighting(normalizeLighting(lay && lay.lighting) || DEFAULT_LIGHTING);
      setPhotos(phArr);
      setPhotoOf(po);
      setIsDefault(!!(lay && lay.isDefault));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [router]);

  useEffect(() => {
    if (window.THREE) { setThreeReady(true); return; }
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    s.async = true;
    s.onload = () => setThreeReady(true);
    document.body.appendChild(s);
  }, []);

  useEffect(() => {
    if (!threeReady || loading || !hostRef.current) return undefined;
    const eng = createEngine(window.THREE, hostRef.current, {
      pick: (t, u) => cbRef.current.pick(t, u),
      toggleMulti: (h) => cbRef.current.toggleMulti(h),
      clear: () => cbRef.current.clear(),
      isSelected: (t, u) => live.current.selKeys.has(KC[t] + ':' + u),
      multiMode: () => !!live.current.multiMode,
      beginGesture: () => cbRef.current.beginGesture(),
      moveFrame: (uid, p) => cbRef.current.moveFrame(uid, p),
      moveWall: (uid, p) => cbRef.current.moveWall(uid, p),
      moveObj: (uid, p) => cbRef.current.moveObj(uid, p),
      speed: (v) => setSpeed(Math.round(v * 10) / 10),
      snapStep: () => (live.current.snap ? 0.25 : 0),
      getSelected: () => null
    });
    engineRef.current = eng;
    setEngineReady(true);
    return () => { eng.dispose(); engineRef.current = null; setEngineReady(false); };
  }, [threeReady, loading]);

  useEffect(() => {
    if (!engineReady || !engineRef.current) return;
    engineRef.current.sync(
      frames.map((f) => ({ ...f, photoUrl: photoOf[f.uid] && photoById[photoOf[f.uid]] ? photoById[photoOf[f.uid]].image_url : null })),
      live.current.selKeys
    );
    engineRef.current.syncWalls(walls, live.current.selKeys);
    engineRef.current.syncObjects(objects, live.current.selKeys);
    if (engineRef.current.setAmbient) engineRef.current.setAmbient(lighting.ambient);
  }, [engineReady, lighting, frames, walls, objects, photoOf, photos, selKeysStr]);

  useEffect(() => { setNDraft(selFrame ? String(selFrame.n) : ''); }, [sel, selFrame]);

  useEffect(() => {
    const h = (e) => { if (live.current.dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);
  live.current.dirty = dirty;

  const snapshot = () => JSON.stringify({ frames: live.current.frames, walls: live.current.walls, objects: live.current.objects, photoOf: live.current.photoOf });
  const pushUndo = useCallback((key) => {
    const now = Date.now();
    if (key && lastUndo.current.key === key && now - lastUndo.current.t < 900) { lastUndo.current.t = now; return; }
    lastUndo.current = { key: key || null, t: now };
    undoRef.current.push(snapshot());
    if (undoRef.current.length > 60) undoRef.current.shift();
    redoRef.current = [];
  }, []);
  const applySnapshot = (str) => {
    const o = JSON.parse(str);
    setFrames(o.frames);
    setWalls(o.walls || []);
    setObjects(o.objects || []);
    setPhotoOf(o.photoOf);
    setDirty(true);
    if (live.current.sel && !o.frames.some((f) => f.uid === live.current.sel)) setSel(null);
    if (live.current.selWall && !(o.walls || []).some((w) => w.uid === live.current.selWall)) setSelWall(null);
    if (live.current.selObj && !(o.objects || []).some((x) => x.uid === live.current.selObj)) setSelObj(null);
    setExtra([]);
  };
  const undo = () => {
    const s = undoRef.current.pop();
    if (!s) { showToast('لا يوجد ما يُتراجع عنه', 'warn'); return; }
    redoRef.current.push(snapshot());
    lastUndo.current = { key: null, t: 0 };
    applySnapshot(s);
  };
  const redo = () => {
    const s = redoRef.current.pop();
    if (!s) return;
    undoRef.current.push(snapshot());
    applySnapshot(s);
  };

  const updateFrame = (uid, patch, key) => {
    pushUndo(key || ('u:' + uid + ':' + Object.keys(patch).join(',')));
    setFrames((fs) => fs.map((f) => (f.uid === uid ? { ...f, ...patch } : f)));
    setDirty(true);
  };

  const applyWallPatch = (uid, patch) => {
    const L = live.current;
    const oldW = L.walls.find((w) => w.uid === uid);
    if (!oldW) return;
    const newW = { ...oldW, ...patch };
    if (L.carry) {
      const nf = carryWithWall(L.frames, oldW, newW, 0.5, () => true);
      if (nf !== L.frames) { L.frames = nf; setFrames(nf); }
      const no = carryWithWall(L.objects, oldW, newW, 0.9, (o) => o.kind === 'text');
      if (no !== L.objects) { L.objects = no; setObjects(no); }
    }
    L.walls = L.walls.map((w) => (w.uid === uid ? newW : w));
    setWalls(L.walls);
    setDirty(true);
  };

  // ---- التحديد المتعدد وتحريك مجموعة عناصر معاً ----
  const setPrimary = (t, u) => { setSel(t === 'frame' ? u : null); setSelWall(t === 'wall' ? u : null); setSelObj(t === 'obj' ? u : null); };
  const clearSel = () => { setSel(null); setSelWall(null); setSelObj(null); setExtra([]); };
  const pickItem = (t, u) => {
    const k = KC[t] + ':' + u;
    const cur = live.current.selKeys;
    if (cur.has(k) && cur.size > 1) setExtra([...cur].filter((x) => x !== k));
    else setExtra([]);
    setPrimary(t, u);
  };
  const toggleMulti = (h) => {
    const k = KC[h.type] + ':' + h.uid;
    const cur = live.current.selKeys;
    if (!cur.size) { setPrimary(h.type, h.uid); return; }
    if (cur.has(k)) {
      const rest = [...cur].filter((x) => x !== k);
      if (k === live.current.primaryKey) {
        const nk = rest[0];
        if (nk) { const tt = nk[0] === 'f' ? 'frame' : nk[0] === 'w' ? 'wall' : 'obj'; setPrimary(tt, nk.slice(2)); setExtra(rest.slice(1)); } else clearSel();
      } else setExtra(rest);
    } else setExtra([...extra, k]);
  };
  const carriedKeysOf = (w) => {
    const out = [];
    live.current.frames.forEach((f) => { if (isNearWall(f, w, 0.5)) out.push('f:' + f.uid); });
    live.current.objects.forEach((o) => { if (isNearWall(o, w, 0.9)) out.push('o:' + o.uid); });
    return out;
  };
  const moveItem = (type, uid, patch) => {
    const L = live.current;
    const pk = KC[type] + ':' + uid;
    const arr = type === 'frame' ? L.frames : type === 'wall' ? L.walls : L.objects;
    const old = arr.find((x) => x.uid === uid);
    if (!old) return;
    const keys = new Set(L.selKeys.has(pk) ? L.selKeys : [pk]);
    if (keys.size === 1) {
      if (type === 'wall') { applyWallPatch(uid, patch); return; }
      if (type === 'frame') { L.frames = L.frames.map((f) => (f.uid === uid ? { ...f, ...patch } : f)); setFrames(L.frames); }
      else { L.objects = L.objects.map((o) => (o.uid === uid ? { ...o, ...patch } : o)); setObjects(L.objects); }
      setDirty(true);
      return;
    }
    const dx = (patch.x ?? old.x) - old.x, dy = (patch.y ?? old.y) - old.y, dz = (patch.z ?? old.z) - old.z;
    const M = new Set(keys);
    if (L.carry) keys.forEach((k) => { if (k[0] === 'w') { const w = L.walls.find((x) => x.uid === k.slice(2)); if (w) carriedKeysOf(w).forEach((ck) => M.add(ck)); } });
    const mv = (list, c, floorKeep) => list.map((it) => {
      const k = c + ':' + it.uid;
      if (!M.has(k)) return it;
      if (k === pk) return { ...it, ...patch };
      return { ...it, x: r3(it.x + dx), z: r3(it.z + dz), y: floorKeep && floorKeep(it) ? it.y : r3(it.y + dy) };
    });
    L.frames = mv(L.frames, 'f'); L.walls = mv(L.walls, 'w'); L.objects = mv(L.objects, 'o', (o) => o.kind !== 'text');
    setFrames(L.frames); setWalls(L.walls); setObjects(L.objects);
    setDirty(true);
  };

  const updateObj = (uid, patch, key) => {
    pushUndo(key || ('ob:' + uid + ':' + Object.keys(patch).join(',')));
    setObjects((os) => os.map((o) => (o.uid === uid ? { ...o, ...patch } : o)));
    setDirty(true);
  };
  const addObject = (kind) => {
    if (live.current.objects.length >= MAX_OBJECTS) { showToast('وصلت للحد الأقصى من المجسمات', 'warn'); return; }
    if (!engineRef.current) return;
    pushUndo();
    let o;
    if (kind === 'text') {
      const p = engineRef.current.frontPlacement();
      o = { uid: newObjUid(), kind, x: r3(p.x + Math.sin(p.r) * 0.18), y: r3(Math.max(1.4, p.y + 0.9)), z: r3(p.z + Math.cos(p.r) * 0.18), r: p.r, s: 1, text: 'مرحباً بكم في المعرض', color: '#f59e0b', font: 'cairo', stroke: 0, strokeColor: '#1d1a14', shadow: false };
    } else {
      const g = engineRef.current.frontGround();
      o = { uid: newObjUid(), kind, x: g.x, y: 0, z: g.z, r: g.r, s: 1 };
    }
    setObjects((os) => [...os, o]);
    setExtra([]); setPrimary('obj', o.uid);
    setDirty(true);
    showToast('أُضيف: ' + OBJECT_KINDS[kind]);
  };
  const duplicateObj = () => {
    if (!selObjObj) return;
    if (live.current.objects.length >= MAX_OBJECTS) { showToast('وصلت للحد الأقصى من المجسمات', 'warn'); return; }
    pushUndo();
    const o = { ...selObjObj, uid: newObjUid(), x: r3(selObjObj.x + 0.8), z: r3(selObjObj.z + 0.8) };
    setObjects((os) => [...os, o]);
    setExtra([]); setPrimary('obj', o.uid);
    setDirty(true);
  };
  const deleteObj = () => {
    if (!selObjObj) return;
    pushUndo();
    setObjects((os) => os.filter((o) => o.uid !== selObjObj.uid));
    setSelObj(null);
    setDirty(true);
  };
  const deleteSelectedMany = () => {
    const keys = live.current.selKeys;
    if (!keys.size) return;
    if (!window.confirm('حذف العناصر المحددة (' + keys.size + ')؟')) return;
    pushUndo();
    const delF = new Set(), delW = new Set(), delO = new Set();
    keys.forEach((k) => { const u = k.slice(2); if (k[0] === 'f') delF.add(u); else if (k[0] === 'w') delW.add(u); else delO.add(u); });
    if (delF.size === live.current.frames.length) { showToast('لا يمكن حذف كل الإطارات', 'warn'); return; }
    setFrames((fs) => fs.filter((f) => !delF.has(f.uid)));
    setPhotoOf((m) => { const c = { ...m }; delF.forEach((u) => delete c[u]); return c; });
    setWalls((ws) => ws.filter((w) => !delW.has(w.uid)));
    setObjects((os) => os.filter((o) => !delO.has(o.uid)));
    clearSel();
    setDirty(true);
  };

  const updateWall = (uid, patch, key) => {
    pushUndo(key || ('w:' + uid + ':' + Object.keys(patch).join(',')));
    applyWallPatch(uid, patch);
  };

  const addWall = () => {
    if (walls.length >= 20) { showToast('وصلت للحد الأقصى من الجدران', 'warn'); return; }
    pushUndo();
    const newW = { uid: newUid('w'), width: 6, height: 3.5, depth: 0.3, x: 0, y: 1.75, z: 0, r: 0 };
    setWalls((ws) => [...ws, newW]);
    setSelWall(newW.uid);
    setSel(null); setSelObj(null); setExtra([]);
    setDirty(true);
    showToast('تمت إضافة جدار جديد');
  };

  const deleteSelWall = () => {
    if (!selWallObj) return;
    if (!window.confirm('حذف هذا الجدار نهائياً؟')) return;
    pushUndo();
    setWalls((ws) => ws.filter((w) => w.uid !== selWallObj.uid));
    setSelWall(null);
    setDirty(true);
    showToast('تم حذف الجدار');
  };

  const nextFreeN = () => {
    const used = new Set(live.current.frames.map((f) => f.n));
    let n = 1;
    while (used.has(n)) n++;
    return n;
  };
  
  const addFrame = (place, extra) => {
    if (live.current.frames.length >= FRAME_LIMITS.MAX_FRAMES) { showToast('وصلت للحد الأقصى من الإطارات (' + FRAME_LIMITS.MAX_FRAMES + ')', 'warn'); return; }
    pushUndo();
    const f = { uid: newUid('f'), n: nextFreeN(), x: 0, y: 1.6, z: 0, r: 0, s: 1, ...place, ...(extra || {}) };
    setFrames((fs) => [...fs, f].sort((a, b) => a.n - b.n));
    setSel(f.uid);
    setSelWall(null); setSelObj(null); setExtra([]);
    setDirty(true);
    showToast('أُضيف الإطار رقم ' + f.n);
  };
  const addAtCamera = () => {
    if (!engineRef.current) return;
    addFrame(engineRef.current.frontPlacement());
  };
  const duplicateSel = () => {
    if (!selFrame) return;
    const tx = Math.cos(selFrame.r);
    const tz = -Math.sin(selFrame.r);
    const off = FRAME_STYLE.MAX_W * selFrame.s + 0.4;
    addFrame({ x: r3(selFrame.x + tx * off), y: selFrame.y, z: r3(selFrame.z + tz * off), r: selFrame.r, s: selFrame.s });
  };
  const deleteSel = () => {
    if (!selFrame) return;
    const hadPhoto = photoOf[selFrame.uid];
    if (!window.confirm('حذف الإطار رقم ' + selFrame.n + '؟' + (hadPhoto ? '\nالصورة التي فيه ستبقى محفوظة لكنها ستنتقل تلقائياً لأول إطار شاغر.' : ''))) return;
    pushUndo();
    setFrames((fs) => fs.filter((f) => f.uid !== selFrame.uid));
    setPhotoOf((m) => { const c = { ...m }; delete c[selFrame.uid]; return c; });
    setSel(null);
    setDirty(true);
  };
  const assignPhoto = (uid, pid) => {
    pushUndo();
    setPhotoOf((m) => {
      const c = { ...m };
      if (pid) Object.keys(c).forEach((k) => { if (c[k] === pid) delete c[k]; });
      if (pid) c[uid] = pid; else delete c[uid];
      return c;
    });
    setDirty(true);
  };
  const snapSelToWall = () => {
    if (!selFrame || !engineRef.current) return;
    const p = engineRef.current.snapToWall(selFrame);
    if (!p) { showToast('لم أجد جداراً قريباً', 'warn'); return; }
    updateFrame(selFrame.uid, p);
    showToast('أُلصق الإطار بأقرب جدار');
  };
  const focusFrame = (f) => {
    setPrimary('frame', f.uid); setExtra([]);
    if (engineRef.current) engineRef.current.focusFrame(f);
  };
  const focusWall = (w) => {
    setPrimary('wall', w.uid); setExtra([]);
    if (engineRef.current) engineRef.current.focusWall(w);
  };
  const applyN = (txt) => {
    setNDraft(txt);
    if (!selFrame) return;
    const n = Math.round(Number(txt));
    if (!txt || !Number.isInteger(n) || n < 1 || n > 999) return;
    if (frames.some((f) => f.uid !== selFrame.uid && f.n === n)) return;
    if (n === selFrame.n) return;
    updateFrame(selFrame.uid, { n }, 'n:' + selFrame.uid);
    setFrames((fs) => [...fs].sort((a, b) => a.n - b.n));
  };
  const nError = selFrame && nDraft !== '' && (() => {
    const n = Math.round(Number(nDraft));
    if (!Number.isInteger(n) || n < 1 || n > 999) return 'رقم من 1 إلى 999';
    if (frames.some((f) => f.uid !== selFrame.uid && f.n === n)) return 'هذا الرقم مستخدم لإطار آخر';
    return null;
  })();

  const save = async () => {
    if (saving) return;
    if (!frames.length) { showToast('لا يمكن حفظ تخطيط بلا إطارات', 'err'); return; }
    setSaving(true);
    try {
      const payloadFrames = frames.map((f) => ({ o: f.origN ?? null, n: f.n, x: r3(f.x), y: r3(f.y), z: r3(f.z), r: r3(f.r), s: r3(f.s) }));
      const payloadObjects = objects.map((o) => ({ uid: o.uid, kind: o.kind, x: r3(o.x), y: r3(o.y), z: r3(o.z), r: r3(o.r || 0), s: r3(o.s || 1), ...(o.kind === 'text' ? { text: o.text, color: o.color, font: o.font, stroke: o.stroke, strokeColor: o.strokeColor, shadow: !!o.shadow } : {}) }));
      const payloadWalls = walls.map((w) => ({ uid: w.uid, width: r3(w.width), height: r3(w.height), depth: r3(w.depth), x: r3(w.x), y: r3(w.y), z: r3(w.z), r: r3(w.r || 0) }));
      
      const uidByPhoto = {};
      Object.keys(photoOf).forEach((uid) => { uidByPhoto[photoOf[uid]] = uid; });
      const photoSlots = {};
      photos.forEach((p) => {
        const uid = uidByPhoto[String(p.id)];
        const fr = uid ? frames.find((f) => f.uid === uid) : null;
        photoSlots[p.id] = fr ? fr.n : null;
      });
      const res = await fetch('/api/layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frames: payloadFrames, walls: payloadWalls, objects: payloadObjects, lighting, photoSlots })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(data.error || 'فشل الحفظ', 'err'); setSaving(false); return; }
      setDirty(false);
      setIsDefault(false);
      setFrames((fs) => fs.map((f) => ({ ...f, origN: f.n })));
      if (data.objectsSaved === false) showToast('حُفظ التخطيط، لكن المجسمات لم تُحفظ — نفّذ ملف supabase_update_v11.sql أولاً', 'warn');
      else showToast('تم حفظ التخطيط والجدران والمجسمات بنجاح');
    } catch (e) {
      showToast('تعذّر الاتصال بالخادم', 'err');
    }
    setSaving(false);
  };

  const resetDefault = () => {
    if (!window.confirm('استعادة التخطيط الافتراضي؟ لن يُحفظ إلا بعد ضغط "حفظ".')) return;
    pushUndo();
    const listFrames = DEFAULT_FRAMES.map((f) => ({ ...f, uid: newUid('f'), origN: f.n }));
    const listWalls = ROOM_WALLS.map((w, i) => ({
      uid: 'w' + (i + 1), width: w[0], height: w[1], depth: w[2], x: w[3], y: w[4], z: w[5], r: w[6] || 0
    }));
    const { byFrame } = assignPhotosToFrames(photos, listFrames, (p) => p.slot_index);
    const po = {};
    listFrames.forEach((f) => { const p = byFrame.get(f.n); if (p) po[f.uid] = String(p.id); });
    setFrames(listFrames);
    setWalls(listWalls);
    setObjects(buildDefaultObjects(listWalls));
    setPhotoOf(po);
    clearSel();
    setDirty(true);
  };

  cbRef.current = {
    beginGesture: () => pushUndo(),
    moveFrame: (uid, p) => moveItem('frame', uid, p),
    moveWall: (uid, p) => moveItem('wall', uid, p),
    moveObj: (uid, p) => moveItem('obj', uid, p),
    pick: pickItem,
    toggleMulti,
    clear: clearSel
  };

  useEffect(() => {
    const onKey = (e) => {
      const typing = e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); save(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      
      if (e.code === 'Delete' && live.current.selKeys.size > 1) { deleteSelectedMany(); return; }
      if (e.code === 'Escape') { clearSel(); return; }
      if (selObjObj) {
        if (e.code === 'Delete') deleteObj();
        return;
      }
      if (selFrame) {
        const stepMove = e.shiftKey ? 0.25 : 0.05;
        if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
          e.preventDefault();
          const d = (e.code === 'ArrowRight' ? 1 : -1) * stepMove;
          updateFrame(selFrame.uid, { x: r3(selFrame.x + Math.cos(selFrame.r) * d), z: r3(selFrame.z - Math.sin(selFrame.r) * d) }, 'nudge');
        } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          const d = (e.code === 'ArrowUp' ? 1 : -1) * stepMove;
          updateFrame(selFrame.uid, { y: r3(clamp(selFrame.y + d, FRAME_LIMITS.Y_MIN, FRAME_LIMITS.Y_MAX)) }, 'nudge');
        } else if (e.code === 'Delete') {
          deleteSel();
        } else if (e.code === 'Escape') {
          setSel(null);
        }
      } else if (selWallObj) {
        if (e.code === 'Delete') {
          deleteSelWall();
        } else if (e.code === 'Escape') {
          setSelWall(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  async function handleLogout() {
    await fetch('/api/admin/logout', { method: 'POST' });
    router.push('/');
  }

  const deg = selFrame ? ((selFrame.r * RAD2DEG) % 360 + 360) % 360 : 0;
  const wallDeg = selWallObj ? (((selWallObj.r || 0) * RAD2DEG) % 360 + 360) % 360 : 0;

  if (loading) {
    return <div className="ed-loading" dir="rtl"><style dangerouslySetInnerHTML={{ __html: CSS }} />جاري تحميل المحرر…</div>;
  }

  return (
    <div className="ed" dir="rtl">
      <Head>
        <title>محرر الصالة والجدران — لوحة الإدارة</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="stylesheet" href={FONTS_CSS_HREF} />
      </Head>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      <aside className="panel">
        <div className="brand">
          <div className="logo">▣</div>
          <div>
            <h1>محرر الصالة</h1>
            <p>الإطارات والجدران ثلاثية الأبعاد</p>
          </div>
        </div>

        <div className="stats">
          <div><b>{walls.length}</b><span>جدران</span></div>
          <div><b>{frames.length}</b><span>إطار</span></div>
          <div><b>{filled}</b><span>ممتلئ</span></div>
        </div>
        {unplaced.length > 0 && (
          <div className="note warn">{unplaced.length} صورة بلا إطار — أضف إطارات أو بدّل صوراً.</div>
        )}
        {isDefault && <div className="note">التخطيط الحالي افتراضي ولم يُحفظ بعد في قاعدة البيانات.</div>}

        <section>
          <div className="lightbox" style={{ margin: '8px 0', padding: '10px', border: '1px solid rgba(255,255,255,.12)', borderRadius: '10px' }}>
            <b style={{ fontSize: '13px' }}>💡 التحكم بالإضاءة</b>
            {[['ambient', 'الإضاءة العامة', 0.2, 2], ['lamps', 'لمبات السقف', 0, 2], ['led', 'توهّج LED حول الإطارات', 0, 2]].map(([k, label, mn, mx]) => (
              <label key={k} className="nf" style={{ display: 'block', marginTop: '8px' }}>
                <span>{label} ({Math.round((lighting[k] || 0) * 100)}%)</span>
                <input type="range" min={mn} max={mx} step="0.05" value={lighting[k]} onChange={(e) => { setLighting((l) => ({ ...l, [k]: parseFloat(e.target.value) })); setDirty(true); }} style={{ width: '100%' }} />
              </label>
            ))}
            <button className="btn" style={{ marginTop: '8px' }} onClick={() => { setLighting(DEFAULT_LIGHTING); setDirty(true); }}>إعادة الإضاءة الافتراضية</button>
            <small style={{ display: 'block', opacity: 0.65, marginTop: '6px' }}>الإضاءة العامة تظهر فوراً هنا؛ لمبات السقف وLED تظهر في المعرض العام بعد الحفظ.</small>
          </div>
          <label className="check"><input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} /> تحريك الجدار مع لوحاته ومجسماته</label>
          <div className="row" style={{ marginTop: 0 }}>
            <button className={'btn' + (multiMode ? ' on' : '')} onClick={() => setMultiMode((v) => !v)}>☑ تحديد متعدد{multiMode ? ' (مفعّل)' : ''}</button>
            {selKeys.size > 1 && <button className="btn" onClick={clearSel}>إلغاء ({selKeys.size})</button>}
            {selKeys.size > 1 && <button className="btn danger" onClick={deleteSelectedMany}>حذف المحدد</button>}
          </div>
          <p className="hint">Ctrl + نقر على عناصر متعددة (جدران / لوحات / مجسمات) لتحديدها وتحريكها معاً. وعلى الهاتف فعّل «تحديد متعدد» ثم المس العناصر.</p>
        </section>

        <section>
          <h3>الجدران <small>(اضغط لتعديل الجدار)</small></h3>
          <div className="chips">
            {walls.map((w, idx) => (
              <button key={w.uid} className={'chip' + (w.uid === selWall ? ' on' : '')} onClick={() => focusWall(w)} title={`جدار ${idx + 1}`}>
                ج{idx + 1}
              </button>
            ))}
          </div>
          <button className="btn wide" style={{ marginTop: '10px' }} onClick={addWall}>+ إضافة جدار جديد</button>
        </section>

        <section>
          <h3>الإطارات <small>(اضغط للانتقال)</small></h3>
          <div className="chips">
            {frames.map((f) => (
              <button key={f.uid} className={'chip' + (f.uid === sel ? ' on' : '') + (photoOf[f.uid] ? ' full' : '')} onClick={() => focusFrame(f)} title={photoOf[f.uid] ? 'ممتلئ' : 'فارغ'}>
                {f.n}
              </button>
            ))}
          </div>
          <div className="legend"><i className="dot full" /> ممتلئ <i className="dot" /> فارغ</div>
        </section>

        <section>
          <h3>إضافة إطار</h3>
          <button className="btn wide" onClick={addAtCamera}>+ إطار جديد حيث أنظر</button>
        </section>

        <section>
          <h3>المجسمات والنصوص <small>({objects.length})</small></h3>
          <div className="chips">
            {objects.map((o, i) => (
              <button key={o.uid} className={'chip' + (selKeys.has('o:' + o.uid) ? ' on' : '')} onClick={() => { setPrimary('obj', o.uid); setExtra([]); if (engineRef.current) engineRef.current.focusObject(o); }} title={OBJECT_KINDS[o.kind]}>
                {o.kind === 'text' ? 'نص' : o.kind === 'plant' ? '🌿' : o.kind === 'tree' ? '🌳' : o.kind === 'hanging' ? '🪴' : '🏺'}{i + 1}
              </button>
            ))}
          </div>
          <div className="row">
            <button className="btn" onClick={() => addObject('vase')}>+ مزهرية</button>
            <button className="btn" onClick={() => addObject('plant')}>+ نبتة</button>
            <button className="btn" onClick={() => addObject('tree')}>+ شجرة</button>
            <button className="btn" onClick={() => addObject('hanging')}>+ نبتة متدلية</button>
            <button className="btn" onClick={() => addObject('text')}>+ نص عربي</button>
          </div>
        </section>

        {selObjObj ? (
          <section className="sel">
            <h3>{OBJECT_KINDS[selObjObj.kind]} <span className="selnum">محدد</span></h3>
            {selObjObj.kind === 'text' && (
              <>
                <label className="nf">
                  <span>النص (عربي)</span>
                  <div className="nfbox"><input dir="rtl" maxLength={80} value={selObjObj.text || ''} onChange={(e) => updateObj(selObjObj.uid, { text: e.target.value }, 'txt:' + selObjObj.uid)} /></div>
                </label>
                <label className="nf">
                  <span>الخط</span>
                  <select value={selObjObj.font || 'system'} onChange={(e) => updateObj(selObjObj.uid, { font: e.target.value }, 'fnt:' + selObjObj.uid)} style={{ fontFamily: (TEXT_FONTS[selObjObj.font || 'system'] || {}).family }}>
                    {Object.entries(TEXT_FONTS).map(([k, f]) => <option key={k} value={k} style={{ fontFamily: f.family }}>{f.label}</option>)}
                  </select>
                </label>
                <label className="nf">
                  <span>تأطير / حدّ للحروف ({selObjObj.stroke || 0})</span>
                  <input type="range" min="0" max="8" step="0.5" value={selObjObj.stroke || 0} onChange={(e) => updateObj(selObjObj.uid, { stroke: parseFloat(e.target.value) }, 'stk:' + selObjObj.uid)} />
                </label>
                {(selObjObj.stroke || 0) > 0 && (
                  <label className="nf">
                    <span>لون الحد</span>
                    <input type="color" value={selObjObj.strokeColor || '#1d1a14'} onChange={(e) => updateObj(selObjObj.uid, { strokeColor: e.target.value }, 'stc:' + selObjObj.uid)} style={{ height: '36px', padding: '2px' }} />
                  </label>
                )}
                <label className="check"><input type="checkbox" checked={!!selObjObj.shadow} onChange={(e) => updateObj(selObjObj.uid, { shadow: e.target.checked }, 'shd:' + selObjObj.uid)} /> ظل خلف النص</label>
                <label className="nf">
                  <span>اللون</span>
                  <input type="color" value={selObjObj.color || '#f59e0b'} onChange={(e) => updateObj(selObjObj.uid, { color: e.target.value }, 'col:' + selObjObj.uid)} style={{ height: '36px', padding: '2px' }} />
                </label>
              </>
            )}
            <div className="grid3">
              <NumField label="X" value={selObjObj.x} onChange={(v) => updateObj(selObjObj.uid, { x: r3(clamp(v, -60, 60)) }, 'ox')} />
              <NumField label="الارتفاع Y" value={selObjObj.y} onChange={(v) => updateObj(selObjObj.uid, { y: r3(clamp(v, 0, 30)) }, 'oy')} />
              <NumField label="Z" value={selObjObj.z} onChange={(v) => updateObj(selObjObj.uid, { z: r3(clamp(v, -60, 60)) }, 'oz')} />
            </div>
            <div className="grid2">
              <NumField label="الدوران" suffix="°" digits={1} step={5} value={(((selObjObj.r || 0) * RAD2DEG) % 360 + 360) % 360} onChange={(v) => updateObj(selObjObj.uid, { r: r3((v * Math.PI) / 180) }, 'orot')} />
              <NumField label="الحجم ×" digits={2} step={0.1} value={selObjObj.s} onChange={(v) => updateObj(selObjObj.uid, { s: r3(clamp(v, 0.2, 8)) }, 'oscale')} />
            </div>
            <input className="range" type="range" min="0.2" max="4" step="0.05" value={Math.min(4, selObjObj.s)} onChange={(e) => updateObj(selObjObj.uid, { s: r3(parseFloat(e.target.value)) }, 'oscale')} />
            <div className="row">
              <button className="btn" onClick={() => updateObj(selObjObj.uid, { r: r3((selObjObj.r || 0) - Math.PI / 2) })}>↺ 90°</button>
              <button className="btn" onClick={() => updateObj(selObjObj.uid, { r: r3((selObjObj.r || 0) + Math.PI / 2) })}>↻ 90°</button>
              <button className="btn" onClick={duplicateObj}>نسخ</button>
              <button className="btn danger" onClick={deleteObj}>حذف</button>
            </div>
          </section>
        ) : null}

        {selWallObj ? (
          <section className="sel">
            <h3>الجدار المحدد <span className="selnum">جدار</span></h3>

            <div className="grid3">
              <NumField label="موقع X" value={selWallObj.x} onChange={(v) => updateWall(selWallObj.uid, { x: r3(v) })} />
              <NumField label="الارتفاع Y" value={selWallObj.y} onChange={(v) => updateWall(selWallObj.uid, { y: r3(v) })} />
              <NumField label="موقع Z" value={selWallObj.z} onChange={(v) => updateWall(selWallObj.uid, { z: r3(v) })} />
            </div>

            <div className="grid3">
              <NumField label="العرض" value={selWallObj.width} step={0.2} onChange={(v) => updateWall(selWallObj.uid, { width: r3(Math.max(0.5, v)) })} />
              <NumField label="الارتفاع" value={selWallObj.height} step={0.2} onChange={(v) => updateWall(selWallObj.uid, { height: r3(Math.max(0.5, v)) })} />
              <NumField label="السمك" value={selWallObj.depth} step={0.05} onChange={(v) => updateWall(selWallObj.uid, { depth: r3(Math.max(0.1, v)) })} />
            </div>

            <div className="grid2">
              <NumField label="الدوران" suffix="°" digits={1} step={5} value={wallDeg} onChange={(v) => updateWall(selWallObj.uid, { r: r3((v * Math.PI) / 180) })} />
            </div>

            <div className="row">
              <button className="btn" onClick={() => updateWall(selWallObj.uid, { r: r3((selWallObj.r || 0) - Math.PI / 2) })}>↺ 90°</button>
              <button className="btn" onClick={() => updateWall(selWallObj.uid, { r: r3((selWallObj.r || 0) + Math.PI / 2) })}>↻ 90°</button>
              <button className="btn danger" onClick={deleteSelWall}>حذف الجدار</button>
            </div>
          </section>
        ) : null}

        {selFrame ? (
          <section className="sel">
            <h3>الإطار المحدد <span className="selnum">{selFrame.n}</span></h3>

            <label className="nf">
              <span>رقم الإطار</span>
              <div className="nfbox">
                <input dir="ltr" inputMode="numeric" value={nDraft} onChange={(e) => applyN(e.target.value)} onBlur={() => setNDraft(String(selFrame.n))} />
              </div>
              {nError && <small className="err">{nError}</small>}
            </label>

            <label className="nf">
              <span>الصورة داخل الإطار</span>
              <select value={photoOf[selFrame.uid] || ''} onChange={(e) => assignPhoto(selFrame.uid, e.target.value || null)}>
                <option value="">— فارغ —</option>
                {photos.map((p) => (
                  <option key={p.id} value={String(p.id)}>{p.title || 'بدون عنوان'}{placedIds.has(String(p.id)) && photoOf[selFrame.uid] !== String(p.id) ? ' (في إطار آخر)' : ''}</option>
                ))}
              </select>
            </label>

            <div className="grid3">
              <NumField label="X" value={selFrame.x} onChange={(v) => updateFrame(selFrame.uid, { x: r3(clamp(v, -FRAME_LIMITS.POS, FRAME_LIMITS.POS)) }, 'x')} />
              <NumField label="الارتفاع Y" value={selFrame.y} onChange={(v) => updateFrame(selFrame.uid, { y: r3(clamp(v, FRAME_LIMITS.Y_MIN, FRAME_LIMITS.Y_MAX)) }, 'y')} />
              <NumField label="Z" value={selFrame.z} onChange={(v) => updateFrame(selFrame.uid, { z: r3(clamp(v, -FRAME_LIMITS.POS, FRAME_LIMITS.POS)) }, 'z')} />
            </div>

            <div className="grid2">
              <NumField label="الدوران" suffix="°" digits={1} step={5} value={deg} onChange={(v) => updateFrame(selFrame.uid, { r: r3((v * Math.PI) / 180) }, 'rot')} />
              <NumField label="الحجم ×" digits={2} step={0.05} value={selFrame.s} onChange={(v) => updateFrame(selFrame.uid, { s: r3(clamp(v, FRAME_LIMITS.S_MIN, FRAME_LIMITS.S_MAX)) }, 'scale')} />
            </div>
            <input
              className="range"
              type="range"
              min={FRAME_LIMITS.S_MIN}
              max={2.5}
              step="0.05"
              value={selFrame.s}
              onChange={(e) => updateFrame(selFrame.uid, { s: r3(parseFloat(e.target.value)) }, 'scale')}
            />

            <div className="row">
              <button className="btn" onClick={() => updateFrame(selFrame.uid, { r: r3(selFrame.r - Math.PI / 2) })}>↺ 90°</button>
              <button className="btn" onClick={() => updateFrame(selFrame.uid, { r: r3(selFrame.r + Math.PI / 2) })}>↻ 90°</button>
              <button className="btn" onClick={snapSelToWall}>إلصاق بالجدار</button>
            </div>
            <div className="row">
              <button className="btn" onClick={duplicateSel}>نسخ</button>
              <button className="btn danger" onClick={deleteSel}>حذف الإطار</button>
            </div>
          </section>
        ) : !selWallObj && !selObjObj ? (
          <section>
            <p className="hint">اضغط على أي جدار أو إطار أو مجسم في الصالة لتحديده وتعديله أو سحبه مباشرة بالماوس.</p>
          </section>
        ) : null}

        <section>
          <label className="check"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> محاذاة للشبكة عند السحب (٢٥ سم)</label>
          <button className="btn wide ghost" onClick={resetDefault}>استعادة التخطيط الافتراضي</button>
        </section>
      </aside>

      <main className="stage">
        <div ref={hostRef} className="canvasHost" />

        <div className="topbar">
          <button className={'btn save' + (dirty ? ' pulse' : '')} onClick={save} disabled={saving}>
            {saving ? 'جاري الحفظ…' : dirty ? 'حفظ التخطيط ●' : 'حفظ التخطيط'}
          </button>
          <button className="btn" onClick={undo} title="Ctrl+Z">↶ تراجع</button>
          <button className="btn" onClick={redo} title="Ctrl+Shift+Z">↷ إعادة</button>
          <span className="spacer" />
          <a className="btn ghost" href="/" target="_blank" rel="noreferrer">عرض المعرض ↗</a>
          <a className="btn ghost" href="/admin/dashboard">← لوحة الإدارة</a>
          <button className="btn ghost" onClick={handleLogout}>خروج</button>
        </div>

        <div className="hud">سرعة الطيران: <b>{speed}</b> م/ث <span className="hudDesk">· عجلة الماوس لتغييرها</span><span className="hudTouch"> · عصا اليسار: حركة · اسحب: نظر · المس ثم اسحب المحدد لنقله</span></div>

        {help ? (
          <div className="help">
            <button className="x" onClick={() => setHelp(false)} aria-label="إغلاق">×</button>
            <h4>محرر الصالة والجدران</h4>
            <ul>
              <li><kbd>W A S D</kbd> تحرّك · <kbd>E</kbd>/<kbd>Space</kbd> أعلى · <kbd>Q</kbd>/<kbd>C</kbd> أسفل</li>
              <li>انقر بالزر الأيسر على أي **جدار** أو **إطار** لتحديده وتحريكه أو تعديل أبعاده من القائمة الجانبية.</li>
              <li><kbd>Ctrl</kbd> + نقر: تحديد عدة عناصر وتحريكها معاً · خيار «تحريك الجدار مع محتوياته» يتحكم بنقل اللوحات والمجسمات مع الجدار.</li>
              <li><kbd>Ctrl+S</kbd> للحفظ · <kbd>Ctrl+Z</kbd> للتراجع.</li>
            </ul>
          </div>
        ) : (
          <button className="helpBtn" onClick={() => setHelp(true)}>؟ المساعدة</button>
        )}

        {toast && <div className={'toast ' + toast.kind}>{toast.msg}</div>}
      </main>
    </div>
  );
}

const CSS = `
  .ed, .ed-loading { --gold:#f59e0b; --gold2:#fbbf24; --bg:#09090b; --panel:#111113; --line:rgba(255,255,255,.09); --txt:#f4f4f5; --mut:#a1a1aa; }
  html, body { margin:0; background:#09090b; }
  .ed-loading { min-height:100vh; display:flex; align-items:center; justify-content:center; color:#f59e0b; background:#09090b; font-family:'Cairo','Segoe UI',Tahoma,sans-serif; }
  .ed { display:flex; height:100vh; background:var(--bg); color:var(--txt); font-family:'Cairo','Segoe UI',Tahoma,sans-serif; overflow:hidden; }
  .panel { width:350px; flex-shrink:0; background:var(--panel); border-left:1px solid var(--line); overflow-y:auto; padding:18px 16px 28px; box-sizing:border-box; }
  .brand { display:flex; gap:12px; align-items:center; margin-bottom:16px; }
  .logo { width:40px; height:40px; border-radius:10px; background:linear-gradient(135deg,#f59e0b,#d97706); color:#09090b; display:flex; align-items:center; justify-content:center; font-size:20px; }
  .brand h1 { margin:0; font-size:17px; font-weight:600; }
  .brand p { margin:2px 0 0; font-size:11.5px; color:var(--mut); }
  .stats { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:12px; }
  .stats div { background:rgba(255,255,255,.04); border:1px solid var(--line); border-radius:10px; padding:9px 6px; text-align:center; }
  .stats b { display:block; font-size:19px; color:var(--gold2); }
  .stats span { font-size:11px; color:var(--mut); }
  .note { font-size:12px; color:var(--mut); background:rgba(255,255,255,.04); border:1px solid var(--line); border-radius:8px; padding:8px 10px; margin-bottom:10px; line-height:1.6; }
  .note.warn { color:#f0c987; border-color:rgba(240,201,135,.3); background:rgba(240,201,135,.07); }
  section { border-top:1px solid var(--line); padding:14px 0 4px; margin-top:6px; }
  h3 { margin:0 0 10px; font-size:13.5px; font-weight:600; color:#e4d9c3; display:flex; align-items:center; gap:8px; }
  h3 small { color:var(--mut); font-weight:400; font-size:11px; }
  .selnum { background:var(--gold); color:#09090b; border-radius:20px; padding:1px 10px; font-size:13px; }
  .chips { display:grid; grid-template-columns:repeat(auto-fill,minmax(38px,1fr)); gap:6px; }
  .chip { height:34px; border-radius:8px; border:1px dashed rgba(255,255,255,.22); background:transparent; color:var(--mut); cursor:pointer; font-size:12.5px; font-weight:600; }
  .chip.full { border-style:solid; border-color:rgba(245,158,11,.55); color:var(--gold2); background:rgba(245,158,11,.1); }
  .chip.on { background:var(--gold); color:#09090b; border-color:var(--gold); }
  .chip:hover { filter:brightness(1.25); }
  .legend { margin-top:9px; font-size:11px; color:var(--mut); display:flex; align-items:center; gap:6px; }
  .dot { display:inline-block; width:10px; height:10px; border-radius:3px; border:1px dashed rgba(255,255,255,.35); margin-inline-start:8px; }
  .dot.full { border:1px solid rgba(245,158,11,.7); background:rgba(245,158,11,.25); margin-inline-start:0; }
  .hint { font-size:12px; color:var(--mut); line-height:1.7; margin:8px 0 0; }
  .btn { background:rgba(255,255,255,.07); border:1px solid rgba(255,255,255,.15); color:var(--txt); padding:8px 13px; border-radius:8px; cursor:pointer; font-size:12.5px; text-decoration:none; font-family:inherit; white-space:nowrap; }
  .btn:hover { background:rgba(255,255,255,.13); }
  .btn.on { background:var(--gold); color:#09090b; border-color:var(--gold); }
  .btn.wide { width:100%; box-sizing:border-box; }
  .btn.ghost { background:rgba(0,0,0,.35); }
  .btn.danger { color:#f0a0a0; border-color:rgba(224,100,100,.45); background:rgba(224,100,100,.12); }
  .btn.save { background:linear-gradient(135deg,#f59e0b,#d97706); color:#09090b; border:none; font-weight:700; }
  .btn.pulse { box-shadow:0 0 0 0 rgba(245,158,11,.7); animation:pulse 1.8s infinite; }
  @keyframes pulse { 70% { box-shadow:0 0 0 10px rgba(245,158,11,0); } 100% { box-shadow:0 0 0 0 rgba(245,158,11,0); } }
  .row { display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; }
  .row .btn { flex:1; text-align:center; }
  .grid3 { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:10px; }
  .grid2 { display:grid; grid-template-columns:repeat(2,1fr); gap:8px; margin-top:10px; }
  .nf { display:block; margin-top:10px; }
  .nf > span { display:block; font-size:11.5px; color:var(--mut); margin-bottom:5px; }
  .nfbox { position:relative; }
  .nfbox em { position:absolute; left:10px; top:50%; transform:translateY(-50%); color:var(--mut); font-style:normal; font-size:12px; }
  .nf input, .nf select { width:100%; box-sizing:border-box; padding:8px 10px; background:rgba(0,0,0,.35); border:1px solid rgba(255,255,255,.15); color:var(--txt); border-radius:8px; font-size:13px; outline:none; font-family:inherit; }
  .nf input:focus, .nf select:focus { border-color:var(--gold); }
  .err { color:#f0a0a0; font-size:11.5px; display:block; margin-top:4px; }
  .range { width:100%; margin-top:10px; accent-color:var(--gold); }
  .check { display:flex; gap:8px; align-items:center; font-size:12.5px; color:#d8cdb8; margin-bottom:10px; cursor:pointer; }
  .stage { position:relative; flex:1; min-width:0; }
  .canvasHost { position:absolute; inset:0; }
  .topbar { position:absolute; top:12px; left:12px; right:12px; display:flex; gap:8px; align-items:center; pointer-events:none; flex-wrap:wrap; }
  .topbar > * { pointer-events:auto; }
  .topbar .spacer { flex:1; }
  .hud { position:absolute; bottom:12px; right:12px; background:rgba(0,0,0,.55); border:1px solid var(--line); border-radius:8px; padding:6px 12px; font-size:12px; color:#d8cdb8; pointer-events:none; }
  .help { position:absolute; bottom:12px; left:12px; width:360px; max-width:calc(100% - 24px); background:rgba(14,12,10,.88); border:1px solid var(--line); border-radius:12px; padding:12px 16px 12px; backdrop-filter:blur(6px); }
  .help h4 { margin:0 0 8px; font-size:13px; color:var(--gold2); }
  .help ul { margin:0; padding:0 16px 0 0; font-size:12px; line-height:1.95; color:#d8cdb8; }
  .help .x { position:absolute; top:6px; left:10px; background:none; border:none; color:var(--mut); font-size:20px; cursor:pointer; }
  .helpBtn { position:absolute; bottom:12px; left:12px; background:rgba(0,0,0,.55); border:1px solid var(--line); color:#d8cdb8; border-radius:8px; padding:7px 12px; font-size:12px; cursor:pointer; }
  kbd { background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.2); border-radius:4px; padding:0 6px; font-family:inherit; font-size:11px; }
  .toast { position:absolute; top:64px; left:50%; transform:translateX(-50%); background:#1f3d27; border:1px solid #3d7a4d; color:#d6f2dc; padding:10px 18px; border-radius:10px; font-size:13px; box-shadow:0 8px 24px rgba(0,0,0,.4); }
  .toast.err { background:#451f1f; border-color:#8a3d3d; color:#f6d6d6; }
  .toast.warn { background:#453a1f; border-color:#8a7a3d; color:#f6ecd6; }
  .hudTouch { display:none; }
  @media (pointer: coarse) { .hudDesk { display:none; } .hudTouch { display:inline; } }
  @media (max-width: 860px) {
    .ed { flex-direction:column-reverse; height:100dvh; }
    .panel { width:100%; height:42vh; border-left:none; border-top:1px solid var(--line); -webkit-overflow-scrolling:touch; }
    .help { display:none; }
    .hud { top:56px; bottom:auto; right:8px; left:8px; font-size:11px; text-align:center; }
    .hudDesk { display:none; } .hudTouch { display:inline; }
    .topbar { gap:5px; left:8px; right:8px; top:8px; }
    .topbar .btn { padding:6px 9px; font-size:11.5px; }
    .toast { top:96px; }
  }
`;

