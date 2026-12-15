import { useEffect, useState, useRef } from 'react';
import Head from 'next/head';
import EntryAuth from '../components/EntryAuth';
import PrismBackdrop from '../components/PrismBackdrop';
import { FONTS_CSS_HREF, createObjectMesh, normalizeObjects, normalizeLighting, buildDefaultObjects, objectBox } from '../lib/galleryObjects';
import { detectQuality, createGraphics } from '../lib/galleryGraphics';
import { DEFAULT_FRAMES, FRAME_STYLE, ROOM_WALLS, normalizeFrames, normalizeWalls, assignPhotosToFrames, prepareDisplayTexture, fitImage, makeEmptyFrameTexture } from '../lib/galleryLayout';

const PRESENCE_HEARTBEAT_MS = 20000;

// جلسة دخول الزائر: تُحفظ في المتصفح ٣ ساعات ثم تُزال تلقائياً (سجل الزيارة يبقى في قاعدة البيانات)
const SESSION_KEY = 'gallery_visitor_session';
const SESSION_TTL_MS = 3 * 60 * 60 * 1000;
function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || !o.name || !o.expires || Date.now() >= o.expires) { localStorage.removeItem(SESSION_KEY); return null; }
    return o;
  } catch (e) { return null; }
}
function writeSession(name, prev) {
  const started = prev && prev.started ? prev.started : Date.now();
  const o = { name, started, expires: started + SESSION_TTL_MS, logged: true };
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(o)); } catch (e) {}
  return o;
}
function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }

export default function Home() {
  const [photos, setPhotos] = useState(null);   // null = لم تُحمَّل بعد (مصفوفة فارغة = لا صور بعد، فتظهر كل الإطارات فارغة)
  const [layout, setLayout] = useState(null);   // تخطيط الإطارات والجدران من /api/layout (null = لم يُحمَّل بعد)
  const [visitorName, setVisitorName] = useState('');
  const [entering, setEntering] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [presence, setPresence] = useState({ count: 0, names: [] });
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState({ walk: 1, look: 1 });
  const settingsRef = useRef({ walk: 1, look: 1 });
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('gallery_settings');
      if (raw) {
        const o = JSON.parse(raw);
        const c = (v) => Math.min(3, Math.max(0.1, Number(v) || 1));
        const n = { walk: c(o.walk), look: c(o.look) };
        settingsRef.current = n; setSettings(n);
      }
    } catch (e) { /* تجاهل */ }
  }, []);
  const updateSetting = (k, v) => {
    const n = { ...settingsRef.current, [k]: v };
    settingsRef.current = n; setSettings(n);
    try { window.localStorage.setItem('gallery_settings', JSON.stringify(n)); } catch (e) { /* تجاهل */ }
  };
  const [isMobile, setIsMobile] = useState(false);
  const [autoSession, setAutoSession] = useState(null); // جلسة محفوظة صالحة => دخول تلقائي
  const [sessionNotice, setSessionNotice] = useState('');
  // الدردشة العامة المؤقتة
  const [chatEnabled, setChatEnabled] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMsgs, setChatMsgs] = useState([]);
  const [chatText, setChatText] = useState('');
  const [chatErr, setChatErr] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const chatLastIdRef = useRef(0);
  const [chatPending, setChatPending] = useState([]); // رسائل الزائر بانتظار الموافقة (محلياً)
  const chatOpenRef = useRef(false);
  const chatListRef = useRef(null);
  const [chatIsAdmin, setChatIsAdmin] = useState(false);
  const [member, setMember] = useState(null); // { username, name, role } عند تسجيل دخول عضو/إداري
  const memberRef = useRef(null);
  memberRef.current = member;
  const presenceTimerRef = useRef(null);
  const sessionTimerRef = useRef(null);
  const sessionIdRef = useRef(null);

  // ===== حماية المحتوى (ردع): منع النسخ والحفظ السريع، وقفل النطاق، ومنع الطباعة =====
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    // قفل النطاق: إذا نُسخ الموقع على نطاق آخر لا يعمل (اضبط NEXT_PUBLIC_ALLOWED_HOSTS مثل: mysite.com,www.mysite.com)
    const allowed = (process.env.NEXT_PUBLIC_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    const host = window.location.hostname.toLowerCase();
    if (allowed.length && !allowed.some((h) => host === h || host.endsWith('.' + h)) && host !== 'localhost' && host !== '127.0.0.1' && !host.endsWith('.vercel.app')) {
      document.body.innerHTML = '';
      return undefined;
    }
    const isField = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    const onCtx = (e) => { if (!isField(e.target)) e.preventDefault(); };
    const onDrag = (e) => e.preventDefault();
    const onSel = (e) => { if (!isField(e.target)) e.preventDefault(); };
    const onCopy = (e) => { if (!isField(e.target)) e.preventDefault(); };
    const onKey = (e) => {
      if (isField(e.target)) return;
      const k = (e.key || '').toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'F12' || (mod && e.shiftKey && ['i', 'j', 'c', 'k'].includes(k)) || (mod && ['s', 'u', 'p'].includes(k))) { e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('contextmenu', onCtx);
    document.addEventListener('dragstart', onDrag);
    document.addEventListener('selectstart', onSel);
    document.addEventListener('copy', onCopy);
    document.addEventListener('keydown', onKey, true);
    try { console.log('%cمحتوى هذا المعرض محمي بحقوق النشر © جمعية الثقافة والفنون بالطائف', 'color:#f59e0b;font-size:14px'); } catch (e) {}
    return () => {
      document.removeEventListener('contextmenu', onCtx);
      document.removeEventListener('dragstart', onDrag);
      document.removeEventListener('selectstart', onSel);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('keydown', onKey, true);
    };
  }, []);

  useEffect(() => {
    fetch('/api/photos')
      .then((res) => {
        if (!res.ok) throw new Error('فشل جلب الصور من الخادم');
        return res.json();
      })
      .then((data) => {
        if (Array.isArray(data)) {
          const formattedPhotos = data.map((p) => ({
            title: p.title || 'لوحة فنية',
            url: p.image_url || p.url,
            ph: p.photographer || 'مصور المعرض',
            cam: p.camera || 'Canon EOS R5',
            yr: p.year || '2025',
            loc: p.location || 'الطائف',
            slot: p.slot_index || null
          }));
          setPhotos(formattedPhotos);
        } else {
          useDefaultPhotos();
        }
      })
      .catch((err) => {
        console.log('استخدام الصور الافتراضية لخطأ في الـ API:', err);
        useDefaultPhotos();
      });

    fetch('/api/layout')
      .then((r) => r.json())
      .then((d) => {
        const frames = normalizeFrames(d && d.frames);
        const walls = normalizeWalls(d && d.walls);
        setLayout({
          frames: frames.length ? frames : DEFAULT_FRAMES,
          walls: walls && walls.length ? walls : null,
          objects: normalizeObjects(d && d.objects),
          lighting: normalizeLighting(d && d.lighting)
        });
      })
      .catch(() => setLayout({ frames: DEFAULT_FRAMES, walls: null }));

    function useDefaultPhotos() {
      setPhotos([
        { title: 'غروب الطائف', url: 'https://picsum.photos/seed/taif1/900/600', ph: 'أنور محمد', cam: 'Canon EOS R5', yr: '2025', loc: 'الشفا' },
        { title: 'شفا الطائف', url: 'https://picsum.photos/seed/taif2/900/600', ph: 'عدنان الخمري', cam: 'Sony A7IV', yr: '2025', loc: 'الطائف' },
        { title: 'ورود الطائف', url: 'https://picsum.photos/seed/taif3/900/600', ph: 'أنور محمد', cam: 'Canon EOS R5', yr: '2024', loc: 'الهدا' },
        { title: 'التراث القديم', url: 'https://picsum.photos/seed/taif4/900/600', ph: 'فيصل الخديدي', cam: 'Nikon Z8', yr: '2025', loc: 'البلد' },
        { title: 'جبال الهدا', url: 'https://picsum.photos/seed/taif5/900/600', ph: 'أنور محمد', cam: 'Canon EOS R5', yr: '2024', loc: 'الهدا' },
        { title: 'ليالي الطائف', url: 'https://picsum.photos/seed/taif6/900/600', ph: 'عدنان الخمري', cam: 'Sony A7IV', yr: '2025', loc: 'الطائف' }
      ]);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsMobile(('ontouchstart' in window) || navigator.maxTouchPoints > 0);
    const saved = readSession();
    // عضو مسجّل (كوكي) => دخول تلقائي كعضو؛ وإلا جلسة الزائر المحفوظة (٣ ساعات)
    setEntering(true);
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
      if (d && d.user) { setMember(d.user); setVisitorName(d.user.username); setAutoSession({ name: d.user.username, member: true }); }
      else if (saved) { setVisitorName(saved.name); setAutoSession(saved); }
      else setEntering(false);
    }).catch(() => { if (saved) { setVisitorName(saved.name); setAutoSession(saved); } else setEntering(false); });
    try {
      let sid = sessionStorage.getItem('gallery_session_id');
      if (!sid) {
        sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        sessionStorage.setItem('gallery_session_id', sid);
      }
      sessionIdRef.current = sid;
    } catch (e) {
      sessionIdRef.current = Math.random().toString(36).slice(2);
    }
    return () => {
      if (presenceTimerRef.current) clearInterval(presenceTimerRef.current);
      if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || photos === null || layout === null) return;

    let disposed = false;
    let cleanupFn = null;

    if (!window.THREE) {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
      script.async = true;
      script.onload = () => { if (!disposed) cleanupFn = initGallery(photos, layout); };
      document.body.appendChild(script);
    } else {
      cleanupFn = initGallery(photos, layout);
    }

    return () => {
      disposed = true;
      if (cleanupFn) cleanupFn();
    };

    function initGallery(activePhotos, layoutData) {
      'use strict';
      const EYE_HEIGHT = 1.5;
      const SHOW_DIST = 3.5;   // مسافة ظهور لوحة المعلومات الزجاجية
      const OPEN_DIST = 3.5;   // مسافة السماح بفتح الصورة بالتكبير (مترين)

      const frames = layoutData.frames || DEFAULT_FRAMES;
      const customWalls = layoutData.walls;

      const MAT_PADDING = FRAME_STYLE.PAD;       // هامش الإطار حول الصورة
      const FRAME_DEPTH = FRAME_STYLE.DEPTH;     // سُمك الإطار (نصفه مغروس داخل الجدار)
      const IMAGE_OFFSET = FRAME_STYLE.IMAGE_OFFSET; // إزاحة الصورة أمام وجه الإطار مباشرة

      function createWoodTexture() {
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 512;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#3a2517';
        ctx.fillRect(0, 0, 512, 512);
        for (let i = 0; i < 512; i += 32) {
          ctx.fillStyle = (i % 64 === 0) ? '#2d1c11' : '#452d1d';
          ctx.fillRect(0, i, 512, 30);
          ctx.fillStyle = 'rgba(0,0,0,0.15)';
          ctx.fillRect(0, i + 30, 512, 2);
        }
        return new window.THREE.CanvasTexture(canvas);
      }

      function createWallTexture() {
        const canvas = document.createElement('canvas');
        canvas.width = 256; canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#524b43';
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 2600; i++) {
          ctx.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.035)';
          const sz = 1 + Math.random() * 3;
          ctx.fillRect(Math.random() * 256, Math.random() * 256, sz, sz);
        }
        const wt = new window.THREE.CanvasTexture(canvas);
        wt.encoding = window.THREE.sRGBEncoding;
        wt.anisotropy = 4;
        return wt;
      }

      const state = {
        yaw: 0, pitch: 0,
        keys: { w: false, s: false, a: false, d: false },
        joy: { a: false, id: null, cx: 0, cy: 0, dx: 0, dy: 0 },
        look: { a: false, id: null, lx: 0, ly: 0 },
        mouseLook: false,
        lastMouseX: 0,
        lastMouseY: 0,
        mouse: { downX: 0, downY: 0, moved: false, downTime: 0 },
        tap: {}
      };

      let scene, camera, renderer, hitGroups = [], fullscreenOpen = false, panelTarget = null, rafId = null, paused = false;

      const host = document.getElementById('canvasHost');
      if (!host) return () => {};
      host.innerHTML = '';

      scene = new window.THREE.Scene();
      scene.background = new window.THREE.Color(0x141210);
      
      // رفع نطاق الرؤية الأقصى (far) إلى 500 لتفادي اختفاء الجدران أو الأسقف السميكة جداً
      camera = new window.THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 500);
      camera.position.set(0, EYE_HEIGHT, 14);
      camera.rotation.order = 'YXZ';

      renderer = new window.THREE.WebGLRenderer({ antialias: true });
      renderer.setSize(window.innerWidth, window.innerHeight);
      host.appendChild(renderer.domElement);

      const LT = layoutData.lighting || { ambient: 1, lamps: 1, led: 1 };
      // جرافيكس سينمائي: ظلال + سبوت لكل لوحة بها صورة + انعكاس خفيف + جودة تلقائية
      const gfx = createGraphics(window.THREE, renderer, scene, camera, detectQuality(), LT);
      scene.add(new window.THREE.AmbientLight(0x6a6a74, 0.8 * LT.ambient));
      scene.add(new window.THREE.HemisphereLight(0x8a8a94, 0x2a221a, 0.65 * LT.ambient));

      // أرضية خرسانية من الصورة المرفقة (تكرار مرآتي لإخفاء حدود التبليط)
      const texLoader = new window.THREE.TextureLoader();
      const setWood = (t, srgb) => {
        t.wrapS = t.wrapT = window.THREE.MirroredRepeatWrapping;
        t.repeat.set(10, 10);
        t.anisotropy = 8;
        if (srgb) t.encoding = window.THREE.sRGBEncoding;
        return t;
      };
      const floorTex = setWood(texLoader.load('/textures/floor_wood_diffuse.jpg'), true);
      const floorNormal = setWood(texLoader.load('/textures/floor_wood_normal.jpg'), false);
      const floorRough = setWood(texLoader.load('/textures/floor_wood_rough.jpg'), false);
      const floorMat = new window.THREE.MeshStandardMaterial({ map: floorTex, normalMap: floorNormal, normalScale: new window.THREE.Vector2(0.8, 0.8), roughnessMap: floorRough, roughness: 1, metalness: 0.05 });
      const floor = new window.THREE.Mesh(new window.THREE.PlaneGeometry(50, 50), floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);
      gfx.patchFloor(floorMat, floor);

      const wallTex = createWallTexture();
      wallTex.wrapS = wallTex.wrapT = window.THREE.RepeatWrapping;
      wallTex.repeat.set(4, 2);
      const wallMat = new window.THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.92, bumpMap: wallTex, bumpScale: 0.35 });

      // مصفوفة لحفظ الجدران وتفعيل نظام منع العبور من خلالها (Collision Detection)
      const wallColliders = [];

      // رسم الجدران: الاعتماد على الجدران المخصصة إن وجدت، وإلا فالافتراضية
      const activeWalls = (customWalls && customWalls.length > 0)
        ? customWalls
        : ROOM_WALLS.map((w, i) => ({
            uid: 'w' + (i + 1),
            width: w[0],
            height: w[1],
            depth: w[2],
            x: w[3],
            y: w[4],
            z: w[5],
            r: w[6] || 0,
            rx: 0,
            rz: 0
          }));

      activeWalls.forEach((w) => {
        const wWidth = w.width !== undefined ? w.width : 6;
        const wHeight = w.height !== undefined ? w.height : 3;
        const wDepth = w.depth !== undefined ? w.depth : 0.3;
        const wX = w.x !== undefined ? w.x : 0;
        const wY = w.y !== undefined ? w.y : 1.5;
        const wZ = w.z !== undefined ? w.z : 0;
        const wR = w.r !== undefined ? w.r : 0;
        const wRx = w.rx !== undefined ? w.rx : 0;
        const wRz = w.rz !== undefined ? w.rz : 0;

        const m = new window.THREE.Mesh(new window.THREE.BoxGeometry(wWidth, wHeight, wDepth), wallMat);
        m.position.set(wX, wY, wZ);
        m.rotation.y = wR;
        m.rotation.x = wRx;
        m.rotation.z = wRz;
        m.castShadow = true;
        m.receiveShadow = true;
        scene.add(m);
        wallColliders.push(m); // حفظ الجدار لفحص الاصطدام ومنع العبور
      });


      // ===== السقف والإضاءة والمجسمات الزخرفية =====
      const THREE_ = window.THREE;
      {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, ceilY = 0;
        activeWalls.forEach((w) => {
          const c = Math.abs(Math.cos(w.r || 0)), sn = Math.abs(Math.sin(w.r || 0));
          const hx = c * (w.width || 0) / 2 + sn * (w.depth || 0) / 2;
          const hz = sn * (w.width || 0) / 2 + c * (w.depth || 0) / 2;
          minX = Math.min(minX, (w.x || 0) - hx); maxX = Math.max(maxX, (w.x || 0) + hx);
          minZ = Math.min(minZ, (w.z || 0) - hz); maxZ = Math.max(maxZ, (w.z || 0) + hz);
          ceilY = Math.max(ceilY, (w.y || 0) + (w.height || 0) / 2);
        });
        // يشمل السقف مواضع اللوحات ونقطة دخول الزائر
        frames.forEach((f) => { minX = Math.min(minX, f.x - 1); maxX = Math.max(maxX, f.x + 1); minZ = Math.min(minZ, f.z - 1); maxZ = Math.max(maxZ, f.z + 1); });
        minX = Math.min(minX, -1); maxX = Math.max(maxX, 1); maxZ = Math.max(maxZ, 15.5);
        if (!isFinite(minX)) { minX = -15; maxX = 15; minZ = -15; maxZ = 15; ceilY = 6; }
        // سقف يظهر من الداخل فقط (لا يحجب التصوير من الأعلى)
        const ceilTex = new THREE_.TextureLoader().load('/textures/ceiling_grid.jpg');
        ceilTex.wrapS = ceilTex.wrapT = THREE_.RepeatWrapping;
        ceilTex.repeat.set(Math.max(1, (maxX - minX) / 5), Math.max(1, (maxZ - minZ) / 5));
        ceilTex.anisotropy = 8;
        ceilTex.encoding = THREE_.sRGBEncoding;
        const ceilMat = new THREE_.MeshStandardMaterial({ map: ceilTex, roughness: 0.85 });
        const ceil = new THREE_.Mesh(
          new THREE_.PlaneGeometry(maxX - minX, maxZ - minZ),
          ceilMat
        );
        ceil.rotation.x = Math.PI / 2;
        ceil.position.set((minX + maxX) / 2, ceilY, (minZ + maxZ) / 2);
        scene.add(ceil);
        gfx.ceilY = ceilY;

        // إضاءات سقف قليلة موزعة بالتساوي (شبكة منتظمة على كامل مساحة المعرض)
        const lampMat = new THREE_.MeshBasicMaterial({ color: new THREE_.Color(0xfff0cf).multiplyScalar(0.25 + 0.75 * Math.min(1, LT.lamps)) });
        const ringMat = new THREE_.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.6 });
        const lampGeo = new THREE_.CylinderGeometry(0.28, 0.28, 0.03, 24);
        const lampGlowTex = (() => {
          const c = document.createElement('canvas'); c.width = c.height = 64;
          const x = c.getContext('2d');
          const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
          g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          x.fillStyle = g; x.fillRect(0, 0, 64, 64);
          return new THREE_.CanvasTexture(c);
        })();
        const ringGeo = new THREE_.CylinderGeometry(0.38, 0.38, 0.05, 24);
        const areaW = maxX - minX, areaD = maxZ - minZ;
        const maxLights = (window.innerWidth < 800 || (navigator.maxTouchPoints || 0) > 0) ? 6 : 9;
        let nx = Math.max(1, Math.round(Math.sqrt(maxLights * areaW / Math.max(1, areaD))));
        let nz = Math.max(1, Math.floor(maxLights / nx));
        while (nx * nz > maxLights && nx > 1) nx--;
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < nz; j++) {
            const lx = minX + areaW * (i + 0.5) / nx;
            const lz = minZ + areaD * (j + 0.5) / nz;
            const ring = new THREE_.Mesh(ringGeo, ringMat);
            ring.position.set(lx, ceilY - 0.02, lz);
            scene.add(ring);
            const lamp = new THREE_.Mesh(lampGeo, lampMat);
            lamp.position.set(lx, ceilY - 0.045, lz);
            scene.add(lamp);
            const glow = new THREE_.Sprite(new THREE_.SpriteMaterial({ map: lampGlowTex, color: 0xffe6b0, transparent: true, opacity: 0.55 * Math.min(1, LT.lamps), blending: THREE_.AdditiveBlending, depthWrite: false }));
            glow.scale.set(1.1, 1.1, 1);
            glow.position.set(lx, ceilY - 0.2, lz);
            scene.add(glow);
          }
        }

        // مجسمات قابلة للتحريك من محرر الصالة (مزهريات/نباتات/نصوص) — وغير قابلة للعبور
        const objList = (layoutData.objects && Array.isArray(layoutData.objects)) ? layoutData.objects : buildDefaultObjects(activeWalls);
        objList.forEach((o) => {
          const g = createObjectMesh(THREE_, o);
          gfx.shade(g);
          scene.add(g);
          const bx = objectBox(o);
          const col = new THREE_.Mesh(new THREE_.BoxGeometry(bx.w, bx.h, bx.d), new THREE_.MeshBasicMaterial());
          col.visible = false;
          col.position.set(o.x, o.y + bx.h / 2, o.z);
          col.rotation.y = o.r || 0;
          scene.add(col);
          wallColliders.push(col);
        });
      }

      const loader = new window.THREE.TextureLoader();
      const { byFrame } = assignPhotosToFrames(activePhotos, frames);


      // توهّج LED مخفي خلف كل إطار
      const ledCanvas = document.createElement('canvas');
      ledCanvas.width = 128; ledCanvas.height = 128;
      {
        const cx = ledCanvas.getContext('2d');
        const gr = cx.createRadialGradient(64, 64, 20, 64, 64, 64);
        gr.addColorStop(0, 'rgba(255,214,150,0.0)');
        gr.addColorStop(0.55, 'rgba(255,205,135,0.55)');
        gr.addColorStop(1, 'rgba(255,190,110,0.0)');
        cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
      }
      const ledTex = new window.THREE.CanvasTexture(ledCanvas);
      const ledMat = new window.THREE.MeshBasicMaterial({ map: ledTex, transparent: true, blending: window.THREE.AdditiveBlending, depthWrite: false, opacity: Math.min(1, 0.32 * LT.led) });

      frames.forEach((fr) => {
        const ph = byFrame.get(fr.n) || null;
        const sc = fr.s || 1;
        const g = new window.THREE.Group();
        g.position.set(fr.x, fr.y, fr.z);
        g.rotation.y = fr.r;
        if (ph) g.userData = ph;

        const w = FRAME_STYLE.EMPTY_W * sc, h = FRAME_STYLE.EMPTY_H * sc;

        const imgMesh = new window.THREE.Mesh(
          new window.THREE.PlaneGeometry(w, h),
          ph
            ? new window.THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.35 })
            : (() => { const et = makeEmptyFrameTexture(window.THREE, fr.n); et.encoding = window.THREE.sRGBEncoding; return new window.THREE.MeshBasicMaterial({ map: et, color: 0x5c5c5c }); })()
        );
        imgMesh.position.z = IMAGE_OFFSET;
        g.add(imgMesh);

        const frame = new window.THREE.Mesh(
          new window.THREE.BoxGeometry(w + MAT_PADDING * sc, h + MAT_PADDING * sc, FRAME_DEPTH),
          new window.THREE.MeshStandardMaterial({ color: 0x9a7a2e, roughness: 0.32, metalness: 0.6 })
        );
        frame.castShadow = true;
        frame.receiveShadow = true;
        g.add(frame);
        const led = new window.THREE.Mesh(new window.THREE.PlaneGeometry(w + MAT_PADDING * sc + 0.9 * sc, h + MAT_PADDING * sc + 0.9 * sc), ledMat);
        led.position.z = 0.012;
        if (ph) g.add(led);          // توهج LED للوحات التي بها صور فقط
        scene.add(g);

        if (!ph) return;             // اللوحة الفارغة: بلا سبوت ولا توهج
        hitGroups.push(g);
        gfx.addTarget(g.position, fr.r);

        loader.load(ph.url, (t) => {
          const { map, aspect } = prepareDisplayTexture(window.THREE, t, 768);
          const fit = fitImage(aspect, sc);

          imgMesh.geometry.dispose();
          imgMesh.geometry = new window.THREE.PlaneGeometry(fit.w, fit.h);
          map.encoding = window.THREE.sRGBEncoding;
          map.needsUpdate = true;
          // ألوان الصورة الأصلية كما هي: لا تتأثر بالسبوت ولا بالتون ماب، وتظهر بوضوح من بعيد
          imgMesh.material = new window.THREE.MeshBasicMaterial({ map, toneMapped: false });

          frame.geometry.dispose();
          frame.geometry = new window.THREE.BoxGeometry(fit.w + MAT_PADDING * sc, fit.h + MAT_PADDING * sc, FRAME_DEPTH);
        });
      });

      // --- لوحة المفاتيح ---
      function onKeyDown(e) {
        if (fullscreenOpen || paused) return;
        { const tgk = e.target; if (tgk && (tgk.tagName === 'INPUT' || tgk.tagName === 'TEXTAREA')) return; }
        if (e.code === 'KeyW' || e.code === 'ArrowUp') state.keys.w = true;
        if (e.code === 'KeyS' || e.code === 'ArrowDown') state.keys.s = true;
        if (e.code === 'KeyA' || e.code === 'ArrowLeft') state.keys.a = true;
        if (e.code === 'KeyD' || e.code === 'ArrowRight') state.keys.d = true;
      }
      function onKeyUp(e) {
        if (e.code === 'KeyW' || e.code === 'ArrowUp') state.keys.w = false;
        if (e.code === 'KeyS' || e.code === 'ArrowDown') state.keys.s = false;
        if (e.code === 'KeyA' || e.code === 'ArrowLeft') state.keys.a = false;
        if (e.code === 'KeyD' || e.code === 'ArrowRight') state.keys.d = false;
      }
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);

      // --- تحكم الماوس ---
      function onMouseDown(e) {
        if (fullscreenOpen || paused) return;
        state.mouseLook = true;
        state.lastMouseX = e.clientX;
        state.lastMouseY = e.clientY;
        state.mouse.downX = e.clientX;
        state.mouse.downY = e.clientY;
        state.mouse.moved = false;
        state.mouse.downTime = Date.now();
      }
      function onMouseMove(e) {
        if (!state.mouseLook || fullscreenOpen || paused) return;
        const dx = e.clientX - state.lastMouseX;
        const dy = e.clientY - state.lastMouseY;
        if (Math.hypot(e.clientX - state.mouse.downX, e.clientY - state.mouse.downY) > 6) {
          state.mouse.moved = true;
        }
        state.yaw -= dx * 0.003 * settingsRef.current.look;
        state.pitch -= dy * 0.003 * settingsRef.current.look;
        state.pitch = Math.max(-1, Math.min(1, state.pitch));
        state.lastMouseX = e.clientX;
        state.lastMouseY = e.clientY;
      }
      function onMouseUp(e) {
        const wasLooking = state.mouseLook;
        state.mouseLook = false;
        if (wasLooking && !fullscreenOpen && !paused && !state.mouse.moved && (Date.now() - state.mouse.downTime) < 500) {
          triggerRaycast(e.clientX, e.clientY);
        }
      }
      renderer.domElement.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);

      // --- تحكم اللمس (الجوالات) ---
      const joyZone = document.getElementById('joyZone');
      const joyKnob = document.getElementById('joyKnob');

      function onTouchStart(e) {
        if (fullscreenOpen || paused) return;
        const tg = e.target;
        if (tg && tg.closest && tg.closest('button,a,input,select,textarea,#entryOverlay,#chatPanel,#chatToggleBtn')) return;
        for (const t of e.changedTouches) {
          // الجويستيك العائم: لمس في أول 30% من يسار الشاشة => يظهر مكان اللمس
          const isNearJoystick = t.clientX < window.innerWidth * 0.3;
          if (isNearJoystick && !state.joy.a) {
            state.joy.a = true;
            state.joy.id = t.identifier;
            state.joy.cx = t.clientX;
            state.joy.cy = t.clientY;
            state.joy.dx = 0; state.joy.dy = 0; state.joy.mag = 0;
            const jw = document.getElementById('joyWrap');
            if (jw) {
              jw.style.left = (t.clientX - 58) + 'px';
              jw.style.top = (t.clientY - 58) + 'px';
              jw.style.bottom = 'auto';
              jw.style.display = 'block';
            }
            if (joyKnob) joyKnob.style.transform = 'translate(0,0)';
          } else if (!state.look.a) {
            state.look.a = true;
            state.look.id = t.identifier;
            state.look.lx = t.clientX;
            state.look.ly = t.clientY;
          }
          state.tap[t.identifier] = { x: t.clientX, y: t.clientY, moved: false };
        }
      }
      function onTouchMove(e) {
        for (const t of e.changedTouches) {
          const tp = state.tap[t.identifier];
          if (tp && Math.hypot(t.clientX - tp.x, t.clientY - tp.y) > 8) tp.moved = true;
          if (state.joy.a && t.identifier === state.joy.id) {
            let dx = t.clientX - state.joy.cx, dy = t.clientY - state.joy.cy;
            const R = 58, len = Math.hypot(dx, dy);
            // داخل الدائرة: بطيء تدريجي — خارجها بالكامل: سريع
            state.joy.mag = len <= R ? 0.4 * (len / R) : 1;
            state.joy.dx = len > 0 ? dx / len : 0;
            state.joy.dy = len > 0 ? dy / len : 0;
            const kmax = 48;
            if (len > kmax) { dx = dx / len * kmax; dy = dy / len * kmax; }
            if (joyKnob) {
              joyKnob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
            }
          }
          if (state.look.a && t.identifier === state.look.id) {
            state.yaw -= (t.clientX - state.look.lx) * 0.0035 * settingsRef.current.look;
            state.pitch -= (t.clientY - state.look.ly) * 0.0035 * settingsRef.current.look;
            state.pitch = Math.max(-1, Math.min(1, state.pitch));
            state.look.lx = t.clientX;
            state.look.ly = t.clientY;
          }
        }
      }
      function onTouchEnd(e) {
        for (const t of e.changedTouches) {
          const tp = state.tap[t.identifier];
          if (tp && !tp.moved && !fullscreenOpen) {
            triggerRaycast(t.clientX, t.clientY);
          }
          delete state.tap[t.identifier];
          if (state.joy.a && t.identifier === state.joy.id) {
            state.joy.a = false;
            state.joy.dx = 0; state.joy.dy = 0; state.joy.mag = 0;
            const jw2 = document.getElementById('joyWrap');
            if (jw2) jw2.style.display = 'none';
          }
          if (state.look.a && t.identifier === state.look.id) state.look.a = false;
        }
      }
      document.addEventListener('touchstart', onTouchStart, { passive: true });
      document.addEventListener('touchmove', onTouchMove, { passive: true });
      document.addEventListener('touchend', onTouchEnd);

      function showTooFarHint() {
        const el = document.getElementById('tooFarToast');
        if (!el) return;
        el.classList.add('show');
        clearTimeout(showTooFarHint._t);
        showTooFarHint._t = setTimeout(() => el.classList.remove('show'), 1400);
      }

      function triggerRaycast(clientX, clientY) {
        const ray = new window.THREE.Raycaster();
        const ndc = new window.THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const hits = ray.intersectObjects(hitGroups, true);
        if (hits.length) {
          const hit = hits[0];
          let o = hit.object;
          while (o && !o.userData.title) o = o.parent;
          if (o && o.userData.title) {
            if (hit.distance > OPEN_DIST) {
              showTooFarHint();
              return;
            }
            openFS(o.userData);
          }
        }
      }

      function openFS(d) {
        fullscreenOpen = true;
        const fsOverlay = document.getElementById('fsOverlay');
        const fsImg = document.getElementById('fsImg');
        const fsTitle = document.getElementById('fsTitle');
        const fsMeta = document.getElementById('fsMeta');
        if (fsOverlay && fsImg) {
          fsImg.src = d.url;
          fsTitle.textContent = d.title;
          fsMeta.textContent = `${d.ph} • ${d.cam} • ${d.yr}`;
          fsOverlay.classList.add('open');
        }
      }

      function closeFS() {
        fullscreenOpen = false;
        const fsOverlay = document.getElementById('fsOverlay');
        if (fsOverlay) fsOverlay.classList.remove('open');
      }

      const fsBackBtn = document.getElementById('fsBackBtn');
      const fsOverlayEl = document.getElementById('fsOverlay');
      function onFsBackClick(e) { e.stopPropagation(); closeFS(); }
      function onFsOverlayClick(e) { if (e.target === fsOverlayEl) closeFS(); }
      function onKeyDownEsc(e) { if (e.key === 'Escape' && fullscreenOpen) closeFS(); }
      if (fsBackBtn) fsBackBtn.addEventListener('click', onFsBackClick);
      if (fsOverlayEl) fsOverlayEl.addEventListener('click', onFsOverlayClick);
      window.addEventListener('keydown', onKeyDownEsc);

      function onResize() {
        if (!camera || !renderer) return;
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
        gfx.resize();
      }
      window.addEventListener('resize', onResize);

      function onGalleryPause() {
        paused = true;
        state.keys.w = state.keys.s = state.keys.a = state.keys.d = false;
        state.joy.a = false; state.joy.dx = 0; state.joy.dy = 0; state.joy.mag = 0; { const jw3 = document.getElementById('joyWrap'); if (jw3) jw3.style.display = 'none'; }
        state.mouseLook = false;
      }
      function onGalleryResume() { paused = false; }
      window.addEventListener('gallery:pause', onGalleryPause);
      window.addEventListener('gallery:resume', onGalleryResume);

      let lastT = performance.now();
      function animate() {
        rafId = requestAnimationFrame(animate);
        if (!camera) return;
        const nowT = performance.now();
        const dtS = Math.min(0.1, (nowT - lastT) / 1000);
        lastT = nowT;
        camera.rotation.y = state.yaw;
        camera.rotation.x = state.pitch;

        if (!fullscreenOpen && !paused) {
          const speed = 0.11 * settingsRef.current.walk;
          const forward = new window.THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
          const right = new window.THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));

          // 1. حفظ الموقع القديم للزائر قبل التحرك
          const oldPos = camera.position.clone();

          let displacement = new window.THREE.Vector3(0, 0, 0);
          let hasKeyMove = false;
          if (state.keys.w) { displacement.addScaledVector(forward, speed); hasKeyMove = true; }
          if (state.keys.s) { displacement.addScaledVector(forward, -speed); hasKeyMove = true; }
          if (state.keys.a) { displacement.addScaledVector(right, -speed); hasKeyMove = true; }
          if (state.keys.d) { displacement.addScaledVector(right, speed); hasKeyMove = true; }
          if (hasKeyMove) camera.position.add(displacement);

          if (state.joy.a) {
            const joyDir = new window.THREE.Vector3(state.joy.dx, 0, state.joy.dy).applyQuaternion(camera.quaternion);
            joyDir.y = 0;
            if (joyDir.lengthSq() > 0) joyDir.normalize();
            camera.position.addScaledVector(joyDir, 0.05 * settingsRef.current.walk * (state.joy.mag || 0));
          }

          // 2. نظام منع العبور من خلال الجدران (Collision Detection)
          let collided = false;
          const playerRadius = 0.35; // مسافة أمان حول الزائر لمنع الالتصاق المباشر

          for (const wallMesh of wallColliders) {
            const box = new window.THREE.Box3().setFromObject(wallMesh);
            const expandedBox = box.clone();
            expandedBox.expandByScalar(playerRadius);

            if (expandedBox.containsPoint(camera.position)) {
              collided = true;
              break;
            }
          }

          // إذا حاول الزائر اختراق الجدار، يتم إرجاعه فوراً لموقعه السابق
          if (collided) {
            camera.position.copy(oldPos);
          }

          camera.position.x = Math.max(-25, Math.min(25, camera.position.x));
          camera.position.z = Math.max(-25, Math.min(25, camera.position.z));

          let near = null, minDist = Infinity;
          for (const g of hitGroups) {
            const d = camera.position.distanceTo(g.position);
            if (d < minDist) { minDist = d; near = g; }
          }

          const infoGlass = document.getElementById('infoGlass');
          const infoTitle = document.getElementById('infoTitle');
          const infoPhotographer = document.getElementById('infoPhotographer');
          const infoCamera = document.getElementById('infoCamera');
          const infoYear = document.getElementById('infoYear');
          const infoLocation = document.getElementById('infoLocation');

          if (near && minDist <= SHOW_DIST) {
            if (panelTarget !== near.userData) {
              panelTarget = near.userData;
              if (infoTitle) infoTitle.textContent = near.userData.title;
              if (infoPhotographer) infoPhotographer.textContent = near.userData.ph;
              if (infoCamera) infoCamera.textContent = near.userData.cam;
              if (infoYear) infoYear.textContent = near.userData.yr;
              if (infoLocation) infoLocation.textContent = near.userData.loc;
            }
            if (infoGlass) infoGlass.classList.add('visible');
          } else {
            if (infoGlass) infoGlass.classList.remove('visible', 'expanded');
            panelTarget = null;
          }
        }
        gfx.update(dtS);
        gfx.render();
      }
      animate();

      return function cleanup() {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onKeyDownEsc);
        window.removeEventListener('gallery:pause', onGalleryPause);
        window.removeEventListener('gallery:resume', onGalleryResume);
        if (renderer) {
          renderer.domElement.removeEventListener('mousedown', onMouseDown);
          document.removeEventListener('touchstart', onTouchStart);
          document.removeEventListener('touchmove', onTouchMove);
          document.removeEventListener('touchend', onTouchEnd);
          gfx.dispose();
          renderer.dispose();
        }
        if (fsBackBtn) fsBackBtn.removeEventListener('click', onFsBackClick);
        if (fsOverlayEl) fsOverlayEl.removeEventListener('click', onFsOverlayClick);
        if (host) host.innerHTML = '';
      };
    }
  }, [photos, layout]);

  function startPresenceHeartbeat(name) {
    if (presenceTimerRef.current) clearInterval(presenceTimerRef.current);
    const sendBeat = () => {
      fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionIdRef.current, visitor_name: name })
      }).catch(() => {});
    };
    sendBeat();
    presenceTimerRef.current = setInterval(sendBeat, PRESENCE_HEARTBEAT_MS);
  }

  function stopPresenceHeartbeat() {
    if (presenceTimerRef.current) {
      clearInterval(presenceTimerRef.current);
      presenceTimerRef.current = null;
    }
    // نُبلغ الخادم بالمغادرة فوراً حتى لا يبقى الزائر "متواجداً" بعد خروجه
    fetch('/api/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: sessionIdRef.current, action: 'leave' })
    }).catch(() => {});
  }


  // ===== الدردشة العامة: استطلاع دوري، الرسائل تختفي بعد ١٥ ساعة =====
  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) {
      setChatUnread(0);
      fetch('/api/admin/me', { cache: 'no-store' }).then((r) => setChatIsAdmin(r.ok)).catch(() => {});
    }
  }, [chatOpen]);
  async function deleteChatMsg(id) {
    try {
      const r = await fetch('/api/chat', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      if (r.ok) setChatMsgs((prev) => prev.filter((m) => m.id !== id));
    } catch (e) {}
  }
  useEffect(() => {
    if (!chatEnabled) return undefined;
    let stop = false;
    async function poll() {
      if (stop || document.hidden) return;
      try {
        const r = await fetch('/api/chat', { cache: 'no-store' });
        const d = await r.json();
        const list = (d && d.messages) || [];
        if (stop) return;
        const lastId = list.length ? list[list.length - 1].id : 0;
        if (lastId > chatLastIdRef.current && chatLastIdRef.current !== 0 && !chatOpenRef.current) {
          setChatUnread((u) => u + list.filter((m) => m.id > chatLastIdRef.current).length);
        }
        chatLastIdRef.current = Math.max(chatLastIdRef.current, lastId);
        setChatMsgs(list);
        // أي رسالة معلّقة أصبحت معتمدة تُزال من قائمة «بانتظار الموافقة»
        setChatPending((p) => p.filter((x) => !list.some((m) => m.id === x.id)));
      } catch (e) {}
    }
    poll();
    const t = setInterval(poll, chatOpenRef.current ? 4000 : 8000);
    const t2 = setInterval(() => { if (chatOpenRef.current) poll(); }, 3000);
    return () => { stop = true; clearInterval(t); clearInterval(t2); };
  }, [chatEnabled]);
  useEffect(() => {
    const el = chatListRef.current;
    if (el && chatOpen) el.scrollTop = el.scrollHeight;
  }, [chatMsgs, chatOpen]);

  async function sendChat() {
    const text = chatText.trim();
    if (!text || chatSending) return;
    setChatSending(true); setChatErr('');
    try {
      const sess = readSession();
      const name = (memberRef.current && memberRef.current.username) || (sess && sess.name) || visitorName.trim() || 'زائر';
      const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, message: text }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { setChatErr(d.error || 'تعذّر الإرسال'); }
      else {
        setChatText('');
        if (d.message) {
          if (d.message.status === 'approved') {
            chatLastIdRef.current = Math.max(chatLastIdRef.current, d.message.id);
            setChatMsgs((prev) => (prev.some((m) => m.id === d.message.id) ? prev : [...prev, d.message]));
          } else {
            setChatPending((p) => [...p, d.message]);
          }
        }
      }
    } catch (e) { setChatErr('تعذّر الإرسال'); }
    setChatSending(false);
  }

  function showEntry(show) {
    const entry = document.getElementById('entryOverlay');
    const joyWrap = document.getElementById('joyWrap');
    const lookHint = document.getElementById('lookHintMobile');
    if (entry) entry.style.display = show ? 'flex' : 'none';
    setChatEnabled(!show); if (show) { setChatOpen(false); }
    if (!show && isMobile) {
      if (lookHint) lookHint.style.display = 'block';
    }
    if (show) {
      if (joyWrap) joyWrap.style.display = 'none';
      if (lookHint) lookHint.style.display = 'none';
    }
  }

  // انتهاء جلسة الـ٣ ساعات: تُزال بيانات الدخول من المتصفح ويعود الزائر للصفحة الرئيسية
  function expireSession() {
    clearSession();
    if (sessionTimerRef.current) { clearTimeout(sessionTimerRef.current); sessionTimerRef.current = null; }
    showEntry(true);
    window.dispatchEvent(new Event('gallery:pause'));
    stopPresenceHeartbeat();
    setVisitorName('');
    setEntering(false);
    setSessionNotice('انتهت جلسة دخولك (٣ ساعات). أدخل اسمك للمتابعة.');
  }

  // auto = دخول تلقائي بجلسة محفوظة (لا يُسجَّل كزيارة جديدة)
  async function doEnter(name, auto, isMember) {
    setEntering(true);
    setSessionNotice('');
    const prev = readSession();
    const sameSession = prev && prev.name === name ? prev : null;
    if (!sameSession) {
      // دخول جديد => يُسجَّل في سجل الزوار مرة واحدة طوال مدة الجلسة
      try {
        let model = null;
        try {
          if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
            const hv = await navigator.userAgentData.getHighEntropyValues(['model']);
            model = hv && hv.model ? hv.model : null;
          }
        } catch (e2) {}
        await fetch('/api/visits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            visitor_name: name,
            screen: `${window.screen.width}x${window.screen.height}`,
            touch: navigator.maxTouchPoints || 0,
            lang: navigator.language || '',
            model
          })
        });
      } catch (e) {}
    }
    const sess = writeSession(name, sameSession);
    if (sessionTimerRef.current) clearTimeout(sessionTimerRef.current);
    // الزائر: جلسة ٣ ساعات. العضو: يبقى مسجّلاً (كوكي) بلا انتهاء ٣ ساعات
    if (!isMember) sessionTimerRef.current = setTimeout(expireSession, Math.max(1000, sess.expires - Date.now()));

    showEntry(false);
    window.dispatchEvent(new Event('gallery:resume'));
    startPresenceHeartbeat(name);
    setEntering(false);
  }

  async function handleEnter() {
    const name = visitorName.trim();
    if (name.length < 2) {
      alert('الرجاء كتابة اسمك أولاً');
      return;
    }
    await doEnter(name, false);
  }

  // الدخول التلقائي عند وجود جلسة محفوظة صالحة
  useEffect(() => {
    if (autoSession) doEnter(autoSession.name, true, !!autoSession.member);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSession]);

  function handleMemberAuthed(user) {
    setMember(user);
    setVisitorName(user.username);
    doEnter(user.username, false, true);
  }

  // تسجيل خروج الزائر: يمسح الجلسة المحفوظة ويعيده لصفحة إدخال الاسم
  function handleVisitorLogout() {
    setMenuOpen(false);
    clearSession();
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setMember(null); setChatMsgs([]); setChatPending([]); chatLastIdRef.current = 0;
    if (sessionTimerRef.current) { clearTimeout(sessionTimerRef.current); sessionTimerRef.current = null; }
    showEntry(true);
    window.dispatchEvent(new Event('gallery:pause'));
    stopPresenceHeartbeat();
    setVisitorName('');
    setSessionNotice('تم تسجيل خروجك. نراك قريباً!');
  }

  function handleExitToHome() {
    setMenuOpen(false);
    const entry = document.getElementById('entryOverlay');
    const joyWrap = document.getElementById('joyWrap');
    const lookHint = document.getElementById('lookHintMobile');
    if (entry) entry.style.display = 'flex';
    if (joyWrap) joyWrap.style.display = 'none';
    if (lookHint) lookHint.style.display = 'none';
    window.dispatchEvent(new Event('gallery:pause'));
    stopPresenceHeartbeat();
  }

  function handleOpenPresence() {
    setPresenceOpen((v) => !v);
    setMenuOpen(false);
    fetch('/api/presence')
      .then((r) => r.json())
      .then((d) => setPresence({ count: d.count || 0, names: Array.isArray(d.names) ? d.names : [] }))
      .catch(() => setPresence({ count: 0, names: [] }));
  }

  const handleToggleGlass = (e) => {
    e.stopPropagation();
    const infoGlass = document.getElementById('infoGlass');
    if (infoGlass) infoGlass.classList.toggle('expanded');
  };

  return (
    <>
      <Head>
        <title>معرض الفوتوغرافي الافتراضي — Modern Hall</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <link rel="stylesheet" href={FONTS_CSS_HREF} />
      </Head>

      <style>{`
        html, body { user-select: none; -webkit-user-select: none; }
        #infoGlass.visible { opacity: 0.85 !important; pointer-events: auto !important; }
        #infoGlass.expanded { opacity: 1 !important; background: rgba(15,12,10,0.95) !important; border: 1px solid rgba(245,158,11,.5); }
        #infoGlass.expanded .info-hint { display: none !important; }
        #infoGlass:not(.expanded) .info-body { display: none !important; }
        #infoGlass.expanded .info-body { display: block !important; }
        #infoGlass .info-dot { animation: pulseDot 1.8s infinite; }
        @keyframes pulseDot {
          0% { box-shadow: 0 0 0 0 rgba(245,158,11,.6); }
          70% { box-shadow: 0 0 0 8px rgba(245,158,11,0); }
          100% { box-shadow: 0 0 0 0 rgba(245,158,11,0); }
        }
        #fsOverlay {
          opacity: 0; visibility: hidden; pointer-events: none;
          transition: opacity 1.1s ease, visibility 1.1s, -webkit-backdrop-filter 1.1s ease, backdrop-filter 1.1s ease;
        }
        #fsOverlay.open { opacity: 1; visibility: visible; pointer-events: auto; backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
        #fsImg { transform: scale(.8); filter: blur(22px); transition: transform 1.3s cubic-bezier(.19,1,.22,1), filter 1.3s ease; }
        #fsOverlay.open #fsImg { transform: scale(1); filter: blur(0); }
        #fsCaption { opacity: 0; transform: translateY(10px); transition: opacity 1.1s ease .25s, transform 1.1s ease .25s; }
        #fsOverlay.open #fsCaption { opacity: 1; transform: translateY(0); }
        #fsBackBtn:active { filter: brightness(1.15); }

        #tooFarToast {
          position: fixed; top: 46%; left: 50%; transform: translate(-50%, -50%) scale(.92);
          background: rgba(15,12,10,.92); border: 1px solid rgba(245,158,11,.4); color: #f4f4f5;
          padding: 10px 22px; border-radius: 30px; font-size: 13px; z-index: 900;
          opacity: 0; pointer-events: none; transition: opacity .25s ease, transform .25s ease;
        }
        #tooFarToast.show { opacity: 1; transform: translate(-50%, -50%) scale(1); }

        body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
        input, textarea { -webkit-user-select: text; user-select: text; }
        img { -webkit-user-drag: none; }
        @media print { html, body { display: none !important; } }

        #menuToggleBtn {
          position: fixed; top: 16px; right: 16px; z-index: 1100; width: 38px; height: 38px; border-radius: 50%;
          background: rgba(15, 16, 21, 0.65); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
          border: 1px solid rgba(255, 255, 255, 0.14); color: rgba(243,239,232,.88);
          display: flex; align-items: center; justify-content: center; cursor: pointer;
          transition: background .2s ease, border-color .2s ease;
        }
        #menuToggleBtn:hover { background: rgba(255,255,255,.1); border-color: rgba(245,158,11,.45); }

        #menuDropdown {
          position: fixed; top: 60px; right: 16px; z-index: 1100; width: 236px;
          background: rgba(15, 16, 21, 0.86); backdrop-filter: blur(28px) saturate(145%); -webkit-backdrop-filter: blur(28px) saturate(145%);
          border: 1px solid rgba(255, 255, 255, 0.11); border-radius: 18px; padding: 6px; box-shadow: 0 24px 50px -20px rgba(0,0,0,.85); color: #f4f4f5;
          opacity: 0; transform: translateY(-8px) scale(.97); pointer-events: none;
          transition: opacity .2s ease, transform .2s ease;
        }
        #menuDropdown.open { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
        .menu-item {
          display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border-radius: 11px;
          background: none; border: none; color: #e9e3d8; font-size: 13px; text-align: right; text-decoration: none;
          cursor: pointer; transition: background .15s ease;
        }
        .menu-item:hover { background: rgba(255,255,255,.07); }
        .menu-item svg { flex-shrink: 0; color: #f59e0b; }
        .menu-sep { height: 1px; background: rgba(255,255,255,.08); margin: 5px 4px; }
        .menu-static { padding: 8px 12px; font-size: 11px; color: #7d7568; line-height: 1.7; }

        #settingsPanel input[type=range] { direction: rtl; width: 100%; accent-color: #f59e0b; margin: 6px 0 2px; }
        .set-row { margin-bottom: 14px; font-size: 13px; color: #e9e3d8; }
        .set-row div { display: flex; justify-content: space-between; }
        .set-row b { color: #f59e0b; font-variant-numeric: tabular-nums; }
        #presencePanel, #creditsPanel, #settingsPanel {
          position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(.95); z-index: 1300;
          width: min(88vw, 320px); background: rgba(15, 16, 21, 0.88); backdrop-filter: blur(32px) saturate(145%); -webkit-backdrop-filter: blur(32px) saturate(145%);
          border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 24px; padding: 24px; color: #f4f4f5;
          box-shadow: 0 28px 80px rgba(0, 0, 0, 0.78);
          opacity: 0; pointer-events: none; transition: opacity .25s ease, transform .25s ease; text-align: center;
        }
        #presencePanel.open, #creditsPanel.open, #settingsPanel.open { opacity: 1; transform: translate(-50%, -50%) scale(1); pointer-events: auto; }
        .panel-close {
          margin-top: 16px; padding: 9px 20px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.15);
          color: #f4f4f5; border-radius: 20px; cursor: pointer; font-size: 12.5px;
        }

        .ent-head {
          direction: ltr;
          padding-right: 72px !important;
          position: relative;
          z-index: 2;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 16px clamp(16px, 4vw, 40px);
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(15, 16, 21, 0.52);
          backdrop-filter: blur(24px) saturate(140%);
          -webkit-backdrop-filter: blur(24px) saturate(140%);
        }
        .ent-brand div:last-child { direction: rtl; text-align: right; }
        .ent-brand { direction: ltr; display: flex; align-items: center; gap: 12px; }
        .ent-brand-ic { width: 42px; height: 42px; border-radius: 12px; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #f59e0b, #d97706); box-shadow: 0 10px 20px -5px rgba(245,158,11,.35); }
        .ent-brand b { display: block; font-size: 14.5px; font-weight: 700; }
        .ent-brand span { font-size: 11.5px; color: #a1a1aa; }
        .ent-admin {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 8px 14px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.11);
          color: #e4e4e7;
          font-size: 12.5px;
          font-weight: 600;
          text-decoration: none;
          transition: background .2s, border-color .2s, color .2s;
        }
        .ent-admin:hover { background: rgba(255, 255, 255, 0.12); border-color: rgba(255, 255, 255, 0.22); color: #fff; }
        .ent-admin svg { color: #f59e0b; }
        .ent-main { position: relative; z-index: 2; flex: 1; width: 100%; max-width: 720px; margin: 0 auto; padding: 40px 20px 28px; display: flex; flex-direction: column; align-items: center; text-align: center; }
        .ent-h1 { font-size: clamp(1.8rem, 6.4vw, 2.8rem); line-height: 1.35; margin: 22px 0 6px; }
        .ent-desc { color: #d4d4d8; font-size: 14.5px; line-height: 1.9; max-width: 480px; margin: 14px 0 28px; }
        .ent-card {
          width: 100%;
          max-width: 520px;
          padding: 24px 24px 22px;
          text-align: right;
          background: rgba(15, 16, 21, 0.68);
          backdrop-filter: blur(42px) saturate(145%);
          -webkit-backdrop-filter: blur(42px) saturate(145%);
          border: 1px solid rgba(255, 255, 255, 0.11);
          border-radius: 26px;
          box-shadow: 0 28px 80px rgba(0, 0, 0, 0.78);
        }
        .ent-notice { color: #fbbf24; background: rgba(245,158,11,.12); border: 1px solid rgba(245,158,11,.28); border-radius: 12px; padding: 9px 12px; font-size: 13px; margin-bottom: 14px; }
        .ent-foot {
          position: relative;
          z-index: 2;
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 8px 22px;
          padding: 18px 16px 22px;
          border-top: 1px solid rgba(255, 255, 255, 0.08);
          color: #a1a1aa;
          font-size: 12px;
          background: rgba(15, 16, 21, 0.6);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
        }
        .ent-foot b { color: #f4f4f5; font-weight: 600; }
        .entry-aperture { animation: aperture-spin 26s linear infinite; }
        @keyframes aperture-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>

      <button id="menuToggleBtn" onClick={() => setMenuOpen((v) => !v)} aria-label="القائمة">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" />
        </svg>
      </button>

      <div id="menuDropdown" className={menuOpen ? 'open' : ''}>
        <button className="menu-item" onClick={() => { setSettingsOpen(true); setMenuOpen(false); }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" /><circle cx="9" cy="6" r="2" fill="currentColor" /><circle cx="15" cy="12" r="2" fill="currentColor" /><circle cx="8" cy="18" r="2" fill="currentColor" /></svg>
          الإعدادات
        </button>
        <button className="menu-item" onClick={handleOpenPresence}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
          الزوار المتواجدون حالياً
        </button>
        <button className="menu-item" onClick={handleExitToHome}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>
          العودة للصفحة الرئيسية
        </button>
        <button className="menu-item" onClick={handleVisitorLogout}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
          تسجيل الخروج
        </button>
        <button className="menu-item" onClick={() => { setCreditsOpen(true); setMenuOpen(false); }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
          صُنع بواسطة
        </button>
        <div className="menu-sep"></div>
        <a className="menu-item" href="/admin/login">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
          دخول الأدارة للمعرض
        </a>
      </div>

      <div id="presencePanel" className={presenceOpen ? 'open' : ''}>
        <h3 style={{ color: '#f59e0b', fontSize: '16px', marginBottom: '10px' }}>الزوار المتواجدون الآن</h3>
        <div style={{ fontSize: '34px', fontWeight: 700, color: '#f4f4f5', marginBottom: '8px' }}>{presence.count}</div>
        <div style={{ fontSize: '12px', color: '#a1a1aa', maxHeight: '140px', overflowY: 'auto', lineHeight: 2 }}>
          {presence.names.length > 0 ? presence.names.join('، ') : 'لا يوجد زوار آخرون الآن'}
        </div>
        <button className="panel-close" onClick={() => setPresenceOpen(false)}>إغلاق</button>
      </div>

      <div id="settingsPanel" className={settingsOpen ? 'open' : ''}>
        <h3 style={{ color: '#f59e0b', fontSize: '16px', marginBottom: '14px' }}>الإعدادات</h3>
        <div className="set-row">
          <div><span>1- سرعة المشي</span><b>{settings.walk.toFixed(1)}x</b></div>
          <input type="range" min="0.01" max="3" step="0.01" dir="rtl" value={settings.walk} onChange={(e) => updateSetting('walk', parseFloat(e.target.value))} />
        </div>
        <div className="set-row">
          <div><span>2- سرعة الرأس (حركة الكاميرا)</span><b>{settings.look.toFixed(1)}x</b></div>
          <input type="range" min="0.01" max="3" step="0.01" dir="rtl" value={settings.look} onChange={(e) => updateSetting('look', parseFloat(e.target.value))} />
        </div>
        <button className="panel-close" onClick={() => { updateSetting('walk', 1); updateSetting('look', 1); }} style={{ marginBottom: 8 }}>إعادة الضبط</button>
        <button className="panel-close" onClick={() => setSettingsOpen(false)}>إغلاق</button>
      </div>

      <div id="creditsPanel" className={creditsOpen ? 'open' : ''}>
        <h3 style={{ color: '#f59e0b', fontSize: '16px', marginBottom: '12px' }}>صُنع بواسطة</h3>
        <div style={{ fontSize: '13px', color: '#e9e3d8', lineHeight: 2.1 }}>
          تطوير: <b>AnwarBMA - أنور محمد</b><br />
          إشراف :<b>عدنان الخمري</b><br />
          إدارة جمعية الثقافة والفنون بالطائف: <b>فيصل الخديدي</b>
        </div>
        <button className="panel-close" onClick={() => setCreditsOpen(false)}>إغلاق</button>
      </div>

      <div id="canvasHost" style={{ position: 'fixed', inset: 0, touchAction: 'none' }}></div>

      <div id="entryOverlay" dir="rtl" style={{ position: 'fixed', inset: 0, zIndex: 1000, overflowY: 'auto', overflowX: 'hidden', background: '#09090b', display: 'flex', flexDirection: 'column', color: '#f4f4f5' }}>
        <PrismBackdrop active={!chatEnabled} />

        <header className="ent-head">
          <div className="ent-brand">
            <div className="ent-brand-ic">
              <svg className="entry-aperture" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#09090b" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="12" cy="12" r="10" /><line x1="14.31" y1="8" x2="20.05" y2="17.94" /><line x1="9.69" y1="8" x2="21.17" y2="8" />
                <line x1="7.38" y1="12" x2="13.12" y2="2.06" /><line x1="9.69" y1="16" x2="3.95" y2="6.06" /><line x1="14.31" y1="16" x2="2.83" y2="16" />
              </svg>
            </div>
            <div><b>المعرض الافتراضي</b><span>جمعية الثقافة والفنون بالطائف</span></div>
          </div>
          <a href="/admin/login" className="ent-admin">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
            دخول الإدارة
          </a>
        </header>

        <main className="ent-main">
          <div className="gx-pill gx-rise gx-d1"><span className="gx-dot" />
          الموقع تحت الصيانة والإنشاء حالياً بنسبة 95% تقريباً
          </div>
          <h1 className="gx-title gx-rise gx-d2 ent-h1">المعرض الفوتوغرافي الافتراضي</h1>
          <div className="gx-eyebrow gx-rise gx-d2">TAIF&nbsp;PHOTOGRAPHY&nbsp;GALLERY</div>
          <p className="ent-desc gx-rise gx-d3">مساحة بصرية تفاعلية بتقنية ثلاثية الأبعاد، تُجسّد إبداعات التصوير الفوتوغرافي بالتعاون مع جمعية الثقافة والفنون بالطائف؛ لنأخذك في جولة رقمية غامرة تدمج بين أصالة الفن وأحدث تقنيات الويب.</p>

          <div className="ent-card gx-rise gx-d4">
            {sessionNotice && <div className="ent-notice">{sessionNotice}</div>}
            <EntryAuth visitorName={visitorName} setVisitorName={setVisitorName} onGuestEnter={handleEnter} entering={entering} onAuthed={handleMemberAuthed} />
          </div>
        </main>

        <footer className="ent-foot gx-rise gx-d6">
          <span>تطوير: <b>AnwarBMA - أنور محمد</b></span>
          <span>إشراف: <b>عدنان الخمري</b></span>
          <span>إدارة الجمعية: <b>فيصل الخديدي</b></span>
        </footer>
      </div>

      <div id="tooFarToast">اقترب أكثر من اللوحة لعرضها</div>

      <div className="info-glass" id="infoGlass" onClick={handleToggleGlass} style={{ position: 'fixed', top: '50%', right: '20px', transform: 'translateY(-50%)', width: '270px', maxWidth: '65vw', borderRadius: '16px', background: 'rgba(255, 255, 255, 0.08)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', padding: '16px', zIndex: 250, color: '#f4f4f5', opacity: 0, pointerEvents: 'none', transition: 'opacity .4s ease, background .3s ease' }}>
        <div className="info-hint" style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer' }}>
          <span className="info-dot" style={{ width: '9px', height: '9px', borderRadius: '50%', background: '#f59e0b', flexShrink: 0 }}></span>
          <span>اضغط لتفاصيل الصورة</span>
        </div>
        <div className="info-body" style={{ display: 'none', cursor: 'pointer' }}>
          <h3 id="infoTitle" style={{ fontSize: '16px', color: '#f59e0b', marginBottom: '10px', borderBottom: '1px solid rgba(245,158,11, .2)', paddingBottom: '5px' }}>—</h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '5px 0' }}><span style={{ color: '#8f887c' }}>المصور:</span><span id="infoPhotographer">—</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '5px 0' }}><span style={{ color: '#8f887c' }}>الكاميرا:</span><span id="infoCamera">—</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '5px 0' }}><span style={{ color: '#8f887c' }}>السنة:</span><span id="infoYear">—</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '5px 0' }}><span style={{ color: '#8f887c' }}>الموقع:</span><span id="infoLocation">—</span></div>
        </div>
      </div>

      <div className="fs-overlay" id="fsOverlay" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0, 0, 0, .94)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', padding: '20px' }}>
        <button id="fsBackBtn" style={{ position: 'fixed', top: '20px', right: '20px', zIndex: 2100, background: 'rgba(245,158,11, .25)', color: '#f4f4f5', border: '1px solid rgba(245,158,11, .5)', padding: '10px 20px', borderRadius: '30px', cursor: 'pointer' }}>
          ↩ رجوع للمعرض
        </button>
        <img id="fsImg" src="" alt="" style={{ maxWidth: '90vw', maxHeight: '75vh', objectFit: 'contain', borderRadius: '4px' }} />
        <div id="fsCaption" style={{ textAlign: 'center', marginTop: '16px', color: '#f4f4f5' }}>
          <h2 id="fsTitle" style={{ fontSize: '19px', color: '#f59e0b', marginBottom: '4px' }}></h2>
          <p id="fsMeta" style={{ fontSize: '13px', color: '#a79f8f' }}></p>
        </div>
      </div>

      <div id="joyWrap" style={{ position: 'fixed', left: '18px', bottom: '18px', zIndex: 300, pointerEvents: 'none', display: 'none' }}>
        <div id="joyZone" style={{ position: 'relative', width: '116px', height: '116px', borderRadius: '50%', background: 'rgba(15,23,42,.55)', border: '1.5px solid rgba(255,255,255,.35)', touchAction: 'none', pointerEvents: 'none', boxSizing: 'border-box' }}>
          <div id="joyKnob" style={{ position: 'absolute', left: '34px', top: '34px', width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(56,189,248,.9)', pointerEvents: 'none' }}></div>
        </div>
      </div>


      {chatEnabled && (
        <>
          <button id="chatToggleBtn" onClick={() => setChatOpen((v) => !v)} aria-label="الدردشة" style={{ position: 'fixed', top: '16px', left: '16px', zIndex: 320, height: '44px', padding: '0 14px', borderRadius: '22px', border: '1px solid rgba(255,255,255,.25)', background: 'rgba(15,23,42,.62)', color: '#f4f4f5', fontSize: '14px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px', backdropFilter: 'blur(6px)' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
            الدردشة
            {chatUnread > 0 && <span style={{ background: '#e5484d', color: '#fff', borderRadius: '10px', fontSize: '11px', padding: '1px 7px', fontWeight: 700 }}>{chatUnread > 99 ? '99+' : chatUnread}</span>}
          </button>
          {chatOpen && (
            <div id="chatPanel" dir="rtl" style={{ position: 'fixed', top: '70px', left: '16px', zIndex: 320, width: 'min(340px, calc(100vw - 32px))', height: 'min(56vh, 460px)', display: 'flex', flexDirection: 'column', background: 'rgba(15,23,42,.88)', border: '1px solid rgba(255,255,255,.2)', borderRadius: '14px', backdropFilter: 'blur(10px)', color: '#f4f4f5', overflow: 'hidden', fontFamily: 'inherit' }}>
              <div style={{ padding: '10px 14px', fontSize: '13px', borderBottom: '1px solid rgba(255,255,255,.12)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>دردشة الزوار</b>
                <span style={{ fontSize: '11px', opacity: 0.65 }}>{member ? (member.role === 'admin' ? 'إداري' : 'عضو') + ': ' + member.username : 'زائر'}</span>
              </div>
              <div ref={chatListRef} style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px', WebkitOverflowScrolling: 'touch' }}>
                {chatMsgs.length === 0 && <div style={{ opacity: 0.55, fontSize: '13px', textAlign: 'center', marginTop: '20px' }}>لا توجد رسائل بعد — كن أول من يكتب 👋</div>}
                {chatMsgs.map((m) => {
                  const mine = ((memberRef.current && memberRef.current.username) || (readSession() || {}).name) === m.name;
                  return (
                    <div key={m.id} style={{ alignSelf: mine ? 'flex-start' : 'flex-end', maxWidth: '88%', background: mine ? 'rgba(56,189,248,.22)' : 'rgba(255,255,255,.1)', borderRadius: '10px', padding: '6px 10px' }}>
                      <div style={{ fontSize: '11px', opacity: 0.7, marginBottom: '2px' }}>{m.name}{m.role === 'admin' ? ' 🛡️ إداري' : m.role === 'member' ? ' ✓ عضو' : ''} · {new Date(m.created_at).toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}{chatIsAdmin && <button onClick={() => deleteChatMsg(m.id)} style={{ marginInlineStart: '8px', background: 'none', border: 'none', color: '#ff8a8a', cursor: 'pointer', fontSize: '11px', padding: 0 }}>حذف</button>}</div>
                      <div style={{ fontSize: '14px', lineHeight: 1.5, wordBreak: 'break-word' }}>{m.message}</div>
                    </div>
                  );
                })}
                {chatPending.map((m) => (
                  <div key={'p' + m.id} style={{ alignSelf: 'flex-start', maxWidth: '88%', background: 'rgba(240,177,60,.14)', border: '1px dashed rgba(240,177,60,.5)', borderRadius: '10px', padding: '6px 10px' }}>
                    <div style={{ fontSize: '11px', color: '#f0b13c', marginBottom: '2px' }}>بانتظار موافقة الإدارة — لا يراها غيرك حالياً</div>
                    <div style={{ fontSize: '14px', lineHeight: 1.5, wordBreak: 'break-word' }}>{m.message}</div>
                  </div>
                ))}
              </div>
              {!member && <div style={{ fontSize: '11px', opacity: 0.7, padding: '0 12px 6px', textAlign: 'center' }}>رسائل الزوار تُراجَع من الإدارة قبل ظهورها. سجّل كعضو لتظهر رسائلك فوراً.</div>}
              {chatErr && <div style={{ color: '#ff8a8a', fontSize: '12px', padding: '0 12px 6px' }}>{chatErr}</div>}
              <div style={{ display: 'flex', gap: '8px', padding: '10px', borderTop: '1px solid rgba(255,255,255,.12)' }}>
                <input value={chatText} maxLength={280} placeholder="اكتب رسالتك..." onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') sendChat(); }} style={{ flex: 1, minWidth: 0, padding: '10px 12px', borderRadius: '9px', border: '1px solid rgba(255,255,255,.2)', background: 'rgba(0,0,0,.35)', color: '#f4f4f5', fontSize: '16px', outline: 'none', fontFamily: 'inherit' }} />
                <button onClick={sendChat} disabled={chatSending} style={{ padding: '0 14px', borderRadius: '9px', border: 'none', background: 'linear-gradient(135deg,#f59e0b,#d97706)', color: '#09090b', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>إرسال</button>
              </div>
            </div>
          )}
        </>
      )}

      <div id="lookHintMobile" style={{ position: 'fixed', right: '20px', bottom: '26px', zIndex: 300, display: 'none', color: 'rgba(0, 0, 0, 0.7)', fontSize: '25px', background: 'rgba(0, 255, 64, 0.5)', padding: '8px 12px', borderRadius: '8px', pointerEvents: 'none' }}>
        جاهزيةالمعرض 98%
      </div>
    </>
  );
}