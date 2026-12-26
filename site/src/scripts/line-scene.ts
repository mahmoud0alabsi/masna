// The 3D factory line behind the headline: belts, four sheds, the gate shaped like the logo, and the
// pull requests riding through. It only draws; what a pull request is and who merges it comes from line.ts.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { PullRequest, Verdict } from "../data/policy";
import { reducedMotion } from "./dom";

type Theme = "dark" | "light";
type Who = "you" | "agent" | "masna" | "ok";

/** A name on the floor, in pixels from the canvas's top left corner. */
export interface Place {
  name: string;
  who: Who;
  x: number;
  y: number;
}

export interface Options {
  canvas: HTMLCanvasElement;
  theme: Theme;
  pullRequests: PullRequest[];
  judge: (pr: PullRequest) => Verdict;
  /** A pull request has just gone through the gate. */
  onGate: (pr: PullRequest, verdict: Verdict) => void;
  /** Called on every frame, so the page can keep its labels on top of the scene. */
  onPlace: (places: Place[], width: number) => void;
}

export interface Line {
  play: (on: boolean) => void;
  theme: (name: Theme) => void;
  /** The pointer is over a pull request. */
  onHover?: (pr: PullRequest) => void;
}

/** A pull request riding the belt. */
interface Slab {
  g: THREE.Group;
  m: THREE.MeshStandardMaterial;
  cv: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  rim: THREE.MeshBasicMaterial;
  hal: THREE.MeshBasicMaterial;
  hit: THREE.Mesh;
  pr: PullRequest;
  out: Verdict | null;
  x: number;
  z: number;
  state: "line" | "down" | "you" | "gone";
  t: number;
  lift: number;
}

const SPEED = 1.55,
  GAP = 6.6,
  START = -34,
  GATE = 9,
  FORK = 16.2,
  YOU_END = 7.4,
  MAIN_END = 38,
  BELT = 0.62;
const STATIONS: [string, Who, number][] = [
  ["Plan", "agent", -19.4],
  ["Build", "agent", -12.4],
  ["Test", "masna", -5.4],
  ["Review", "agent", 1.6],
];
const PALETTES = {
  dark: {
    floor: 0x050605,
    body: 0x1b1d1c,
    front: 0x171918,
    belt: 0x0e0f0f,
    edge: 0x4c524e,
    slab: 0x222523,
    text: "#f5f6f5",
    dim: "#a3a8a3",
    paper: "#1d201e",
    you: 0xe9a53f,
    agent: 0x8f8ffa,
    masna: 0x5aa7f5,
    ok: 0x43b96d,
    sky: 0xbfd0ff,
    key: 2.6,
    amb: 0.55,
    fog: 0x000000,
    glow: 0.95,
    shadow: 0.9,
  },
  light: {
    floor: 0xededec,
    body: 0xfafaf9,
    front: 0xf4f4f2,
    belt: 0xd9dad7,
    edge: 0x9aa09a,
    slab: 0xffffff,
    text: "#121412",
    dim: "#5a605a",
    paper: "#ffffff",
    you: 0xd98a1c,
    agent: 0x6a66ea,
    masna: 0x2f7fe0,
    ok: 0x2a9a57,
    sky: 0xffffff,
    key: 2.5,
    amb: 2.1,
    fog: 0xededec,
    glow: 0.5,
    shadow: 0.25,
  },
};

export function startLine({ canvas, theme, pullRequests, judge, onGate, onPlace }: Options): Line {
  let colors = PALETTES[theme],
    playing = true,
    seen = true,
    last = 0,
    k = 0;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(17, 2, 1, 220),
    focus = new THREE.Vector3();
  const mats: Record<string, THREE.Material & { color: THREE.Color }> = {},
    mat = (n: string, o: THREE.MeshStandardMaterialParameters) =>
      (mats[n] = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.08, ...o }));
  mats.floor = new THREE.ShadowMaterial();
  mat("body", {});
  mat("front", {});
  mat("belt", { roughness: 0.6 });
  mat("dark", { color: 0x000000, roughness: 1 });
  const glowM = {
    you: new THREE.MeshBasicMaterial(),
    agent: new THREE.MeshBasicMaterial(),
    masna: new THREE.MeshBasicMaterial(),
    ok: new THREE.MeshBasicMaterial(),
  };
  const edgeM = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
  const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1),
    key = new THREE.DirectionalLight(0xffffff, 2);
  key.position.set(-10, 26, 9);
  key.target.position.set(4, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.04;
  Object.assign(key.shadow.camera, { left: -44, right: 34, top: 26, bottom: -26, near: 1, far: 70 });
  scene.add(hemi, key, key.target);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, sh = true) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = sh;
    o.receiveShadow = true;
    scene.add(o);
    return o;
  };
  const lines = (g: THREE.BufferGeometry, x: number, y: number, z: number, a = 28) => {
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(g, a), edgeM);
    l.position.set(x, y, z);
    scene.add(l);
    return l;
  };
  const floor = mesh(new THREE.PlaneGeometry(300, 200), mats.floor, 0, 0, 0, false);
  floor.rotation.x = -Math.PI / 2;

  // soft light pools on the floor and around the openings
  const gc = document.createElement("canvas");
  gc.width = gc.height = 128;
  const gx = gc.getContext("2d")!,
    gr = gx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    gr.addColorStop(t, `rgba(255,255,255,${(0.62 * Math.pow(1 - t, 2.2)).toFixed(4)})`);
  }
  gx.fillStyle = gr;
  gx.fillRect(0, 0, 128, 128);
  const gt = new THREE.CanvasTexture(gc),
    pools: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  const pool = (who: Who, x: number, y: number, z: number, w: number, h: number, flat: boolean, a: number) => {
    const m = new THREE.MeshBasicMaterial({ map: gt, transparent: true, depthWrite: false });
    m.userData = { who, a };
    const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    o.position.set(x, y, z);
    if (flat) o.rotation.x = -Math.PI / 2;
    o.renderOrder = 2;
    scene.add(o);
    pools.push(o);
    return o;
  };

  // belts
  const treadC = document.createElement("canvas");
  treadC.width = 64;
  treadC.height = 8;
  const tx = treadC.getContext("2d")!;
  tx.fillStyle = "#fff";
  tx.fillRect(0, 0, 64, 8);
  tx.fillStyle = "#b9bdb9";
  tx.fillRect(0, 0, 3, 8);
  const belt = (len: number, x: number, z: number, turn = false) => {
    const t = new THREE.CanvasTexture(treadC);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(len / 0.8, 1);
    t.colorSpace = THREE.SRGBColorSpace;
    const m = mats.belt.clone() as THREE.MeshStandardMaterial;
    m.map = t;
    const g = new THREE.Group(),
      top = new THREE.Mesh(new THREE.PlaneGeometry(len, 3), m);
    top.rotation.x = -Math.PI / 2;
    top.position.y = BELT;
    top.receiveShadow = true;
    const box = new THREE.BoxGeometry(len, 0.34, 3.3),
      b = new THREE.Mesh(box, mats.body);
    b.position.y = BELT - 0.18;
    b.castShadow = b.receiveShadow = true;
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(len, 0.12, 0.12), mats.front);
      r.position.set(0, BELT + 0.03, s * 1.6);
      r.castShadow = true;
      g.add(r);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(r.geometry), edgeM);
      e.position.copy(r.position);
      g.add(e);
    }
    for (let i = -len / 2 + 1; i < len / 2; i += 3.4)
      for (const s of [-1.3, 1.3]) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.14, BELT, 0.14), mats.body);
        l.position.set(i, BELT / 2 - 0.1, s);
        g.add(l);
      }
    g.add(b, top);
    g.position.set(x, 0, z);
    if (turn) g.rotation.y = -Math.PI / 2;
    scene.add(g);
    return { t, m };
  };
  const belts = [
    belt(MAIN_END - START, (MAIN_END + START) / 2, 0),
    belt(YOU_END - 1.65, FORK, (YOU_END + 1.65) / 2, true),
  ];

  // sheds: a sawtooth roof, open at the front so you see each pull request go through
  const prof = (w: number, h: number, teeth: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(-w / 2, h + 1.05);
    const n = teeth,
      d = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + d * (i + 1);
      s.lineTo(x, h);
      if (i < n - 1) s.lineTo(x, h + 1.05);
    }
    s.lineTo(w / 2, 0);
    return s;
  };
  const shed = (who: Who, x: number) => {
    const w = 4.6,
      h = 3.1,
      dz = 4.6,
      s = prof(w, h, 3),
      hole = new THREE.Path();
    hole.moveTo(-w / 2 + 0.42, 0.3);
    hole.lineTo(w / 2 - 0.42, 0.3);
    hole.lineTo(w / 2 - 0.42, 2.45);
    hole.lineTo(-w / 2 + 0.42, 2.45);
    s.holes.push(hole);
    for (const z of [dz / 2 - 0.22, -dz / 2]) {
      const g = new THREE.ExtrudeGeometry(z > 0 ? s : prof(w, h, 3), { depth: 0.22, bevelEnabled: false });
      mesh(g, mats.front, x, 0, z);
      lines(g, x, 0, z);
    }
    // roof planes
    const d = w / 3,
      sl = Math.hypot(d, 1.05),
      an = Math.atan2(1.05, d);
    for (let i = 0; i < 3; i++) {
      const cx = x - w / 2 + d * (i + 0.5);
      const r = mesh(new THREE.BoxGeometry(sl, 0.07, dz - 0.44), mats.body, cx, h + 0.52, 0);
      r.rotation.z = -an;
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, dz - 1.7), glowM[who]);
      win.position.y = 0.04;
      r.add(win);
    }
    for (const sx of [-1, 1]) {
      const top = mesh(
        new THREE.BoxGeometry(0.16, h - 2.45, dz - 0.44),
        mats.body,
        x + sx * (w / 2 - 0.08),
        2.45 + (h - 2.45) / 2,
        0,
      );
      lines(top.geometry, top.position.x, top.position.y, 0);
      for (const sz of [-1, 1])
        mesh(new THREE.BoxGeometry(0.16, 2.45, 0.34), mats.body, x + sx * (w / 2 - 0.08), 1.22, sz * (dz / 2 - 0.39));
    }
    mesh(new THREE.BoxGeometry(w - 0.9, 0.07, 0.07), glowM[who], x, 2.36, dz / 2 - 0.3, false);
    pool(who, x, 1.5, -dz / 2 + 0.26, w * 1.2, 4.2, false, 0.9);
    pool(who, x, 0.03, dz / 2 + 1.3, w * 1.7, 5, true, 0.5);
    const L = new THREE.PointLight(0xffffff, 9, 9, 1.6);
    L.position.set(x, 2.1, 0.9);
    L.userData.who = who;
    scene.add(L);
    return L;
  };
  const lights = STATIONS.map(([, who, x]) => shed(who, x));

  // the gate: the logo itself
  const U = 1 / 27,
    lp = (x: number, y: number): [number, number] => [(x - 120) * U, (200 - y) * U],
    sh = new THREE.Shape();
  const M = (p: THREE.Path, f: "moveTo" | "lineTo", x: number, y: number) => p[f](...lp(x, y));
  M(sh, "moveTo", 20, 200);
  M(sh, "lineTo", 20, 52);
  sh.quadraticCurveTo(...lp(22, 38), ...lp(36.5, 46.5));
  M(sh, "lineTo", 98, 82);
  M(sh, "lineTo", 98, 54);
  sh.quadraticCurveTo(...lp(100, 38), ...lp(114.2, 46.3));
  M(sh, "lineTo", 214.2, 100.3);
  sh.quadraticCurveTo(...lp(220, 104), ...lp(220, 110));
  M(sh, "lineTo", 220, 200);
  const chev = new THREE.Path();
  [
    [66.5, 114.4],
    [96.5, 140.4],
    [100, 148],
    [96.5, 155.6],
    [66.5, 181.6],
    [53.5, 166.4],
    [74.7, 148],
    [53.5, 129.6],
  ].forEach(([x, y], i) => M(chev, i ? "lineTo" : "moveTo", x, y));
  chev.closePath();
  sh.holes.push(chev);
  const und = new THREE.Path();
  [
    [116, 164],
    [178, 164],
    [178, 184],
    [116, 184],
  ].forEach(([x, y], i) => M(und, i ? "lineTo" : "moveTo", x, y));
  und.closePath();
  sh.holes.push(und);
  const gz = 5.4,
    faceG = new THREE.ExtrudeGeometry(sh, {
      depth: 0.4,
      bevelEnabled: true,
      bevelSize: 0.05,
      bevelThickness: 0.05,
      bevelSegments: 2,
    });
  mesh(faceG, mats.front, GATE, 0, gz / 2 - 0.4);
  const solid = sh.clone();
  solid.holes.length = 0;
  const backG = new THREE.ExtrudeGeometry(solid, { depth: 0.3, bevelEnabled: false });
  mesh(backG, mats.body, GATE, 0, -gz / 2);
  const eg = new THREE.ExtrudeGeometry(sh, { depth: 0.01, bevelEnabled: false });
  lines(eg, GATE, 0, gz / 2 + 0.06, 1);
  const roof = (a: [number, number], b: [number, number]) => {
    const [x1, y1] = lp(...a),
      [x2, y2] = lp(...b),
      l = Math.hypot(x2 - x1, y2 - y1),
      m = mesh(new THREE.BoxGeometry(l, 0.14, gz - 0.3), mats.body, GATE + (x1 + x2) / 2, (y1 + y2) / 2 - 0.08, -0.1);
    m.rotation.z = Math.atan2(y2 - y1, x2 - x1);
    lines(m.geometry, m.position.x, m.position.y, -0.1).rotation.z = m.rotation.z;
  };
  roof([24, 41], [98, 82]);
  roof([98, 82], [98, 42]);
  roof([104, 41], [217, 103]);
  const wallX = [lp(22, 0)[0], lp(218, 0)[0]];
  for (const wx of wallX) {
    const h = wx < 0 ? 5.55 : 3.3;
    const m = mesh(new THREE.BoxGeometry(0.16, h - 2, gz - 0.3), mats.body, GATE + wx, 2 + (h - 2) / 2, -0.1);
    lines(m.geometry, m.position.x, m.position.y, -0.1);
    for (const sz of [-1, 1]) mesh(new THREE.BoxGeometry(0.16, 2, 0.75), mats.body, GATE + wx, 1, sz * (gz / 2 - 0.5));
  }
  const lamp = new THREE.MeshBasicMaterial();
  mesh(new THREE.PlaneGeometry(2.7, 3.1), lamp, GATE - 1.6, 1.95, gz / 2 - 0.5, false);
  mesh(new THREE.PlaneGeometry(3.2, 1.3), lamp, GATE + 1.05, 0.98, gz / 2 - 0.5, false); // the light behind >_
  const gateLight = new THREE.PointLight(0xffffff, 26, 14, 1.5);
  gateLight.position.set(GATE + 4.3, 1.9, 0.4);
  scene.add(gateLight);
  const spill = pool("masna", GATE, 0.03, gz / 2 + 2.2, 13, 8, true, 0.8),
    halo = pool("masna", GATE - 0.4, 2, gz / 2 + 0.12, 10, 7, false, 0.35),
    exit = pool("masna", GATE + 5.6, BELT + 0.02, 0, 6, 6, true, 0.8);

  // the two ends: your desk, and main
  mesh(new RoundedBoxGeometry(5.4, 0.5, 4.2, 4, 0.2), mats.body, FORK, 0.26, YOU_END + 1.2);
  lines(new THREE.BoxGeometry(5.1, 0.01, 3.9), FORK, 0.52, YOU_END + 1.2);
  pool("you", FORK, 0.54, YOU_END + 1.4, 8, 7, true, 0.75);
  pool("you", FORK, 0.03, YOU_END + 2, 15, 11, true, 0.45);
  const strip = (w: number, d: number, who: Who, x: number, z: number) =>
    mesh(new THREE.BoxGeometry(w, 0.05, d), glowM[who], x, BELT + 0.1, z, false);
  strip(0.07, YOU_END - 1.9, "you", FORK - 1.6, (YOU_END + 1.9) / 2);
  strip(0.07, YOU_END - 1.9, "you", FORK + 1.6, (YOU_END + 1.9) / 2);
  strip(MAIN_END - FORK - 1.7, 0.07, "ok", (MAIN_END + FORK + 1.7) / 2, -1.6);
  strip(MAIN_END - FORK - 1.7, 0.07, "ok", (MAIN_END + FORK + 1.7) / 2, 1.6);
  pool("ok", FORK + 8, 0.03, 0, 26, 9, true, 0.35);

  // pull requests
  const slabG = new RoundedBoxGeometry(4.1, 0.3, 2.35, 4, 0.13),
    faceP = new THREE.PlaneGeometry(3.98, 2.23),
    slabs: Slab[] = [];
  const paint = (s: Slab) => {
    const c = s.cv,
      x = c.getContext("2d")!,
      W = c.width,
      H = c.height,
      p = s.pr;
    x.clearRect(0, 0, W, H);
    x.fillStyle = colors.dim;
    x.font = "400 40px 'Geist Mono', monospace";
    x.fillText("#" + p.n, 44, 86);
    x.fillStyle = colors.text;
    x.font = "500 74px Geist, Inter, sans-serif";
    const words = p.title.split(" ");
    let row = "",
      y = 188;
    for (const w of words) {
      if (x.measureText(row + w).width > W - 90) {
        x.fillText(row.trim(), 44, y);
        row = "";
        y += 80;
      }
      row += w + " ";
    }
    x.fillText(row.trim(), 44, y);
    x.fillStyle = colors.dim;
    x.font = "400 40px 'Geist Mono', monospace";
    x.fillText(p.file, 44, H - 48, W - 90);
    s.tex.needsUpdate = true;
  };
  const makeSlab = () => {
    const g = new THREE.Group(),
      m = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
      b = new THREE.Mesh(slabG, m);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    const cv = document.createElement("canvas");
    cv.width = 820;
    cv.height = 460;
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    const f = new THREE.Mesh(faceP, new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    f.rotation.x = -Math.PI / 2;
    f.position.y = 0.156;
    g.add(f);
    const rim = new THREE.MeshBasicMaterial(),
      e = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.09, 0.03), rim);
    e.position.set(0, 0, 1.175);
    g.add(e);
    const e2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 1.95), rim);
    e2.position.set(2.05, 0, 0);
    g.add(e2);
    const hal = new THREE.MeshBasicMaterial({ map: gt, transparent: true, depthWrite: false, opacity: 0 }),
      h = new THREE.Mesh(new THREE.PlaneGeometry(8, 5.6), hal);
    h.rotation.x = -Math.PI / 2;
    h.position.y = -0.13;
    g.add(h);
    scene.add(g);
    const s: Slab = {
      g,
      m,
      cv,
      tex,
      rim,
      hal,
      hit: b,
      pr: pullRequests[0],
      out: null,
      x: 0,
      z: 0,
      state: "line",
      t: 0,
      lift: 0,
    };
    b.userData.s = s;
    slabs.push(s);
    return s;
  };
  const feed = (s: Slab, x: number) => {
    s.pr = pullRequests[k++ % pullRequests.length];
    s.x = x;
    s.z = 0;
    s.state = "line";
    s.out = null;
    s.t = 0;
    s.g.visible = true;
    paint(s);
  };
  const N = Math.ceil((MAIN_END - START) / GAP);
  for (let i = 0; i < N; i++) makeSlab();
  const fill = () => {
    k = 0;
    slabs.forEach((s, i) => {
      feed(s, 4 - (i - 3) * GAP);
      if (s.x > GATE) {
        s.out = judge(s.pr);
        if (s.out.needsYou) {
          s.x = FORK;
          s.z = YOU_END + 1.2;
          s.state = "you";
        }
      }
    });
    const f = slabs.filter((s) => s.out && s.x < FORK)[0];
    if (f?.out) onGate(f.pr, f.out);
  };

  const tint = () => {
    scene.background = new THREE.Color(colors.fog);
    scene.fog = new THREE.Fog(colors.fog, 74, 128);
    mats.floor.opacity = colors.shadow * 0.6;
    mats.floor.color.set(theme === "dark" ? 0x000000 : 0x1c241c);
    mats.body.color.set(colors.body);
    mats.front.color.set(colors.front);
    belts.forEach((b) => b.m.color.set(colors.belt));
    edgeM.color.set(colors.edge);
    for (const w of Object.keys(glowM) as Who[]) glowM[w].color.set(colors[w]);
    hemi.color.set(colors.sky);
    hemi.groundColor.set(colors.floor);
    hemi.intensity = colors.amb;
    key.intensity = colors.key;
    key.shadow.intensity = colors.shadow;
    pools.forEach((o) => {
      const m = o.material;
      m.color.set(colors[m.userData.who as Who]);
      m.opacity = m.userData.a * colors.glow;
      m.blending = theme === "dark" ? THREE.AdditiveBlending : THREE.NormalBlending;
      m.needsUpdate = true;
    });
    lights.forEach((l) => {
      l.color.set(colors[l.userData.who as Who]);
      l.intensity = theme === "dark" ? 16 : 5;
    });
    slabs.forEach((s) => {
      s.m.color.set(colors.slab);
      paint(s);
      s.hal.blending = theme === "dark" ? THREE.AdditiveBlending : THREE.NormalBlending;
    });
  };
  const gateCol = new THREE.Color(),
    want = new THREE.Color();
  const move = (dt: number) => {
    for (const s of slabs) {
      if (s.state === "line") {
        const before = s.x;
        s.x += SPEED * dt;
        if (before < GATE && s.x >= GATE) {
          s.out = judge(s.pr);
          onGate(s.pr, s.out);
        }
        if (s.out?.needsYou && s.x >= FORK) {
          s.x = FORK;
          s.state = "down";
        }
        if (s.x > MAIN_END + 3) {
          const min = Math.min(...slabs.filter((o) => o !== s && o.state === "line").map((o) => o.x));
          feed(s, Math.min(min - GAP, START - 3));
        }
      } else if (s.state === "down") {
        s.z += SPEED * 1.25 * dt;
        if (s.z >= YOU_END + 1.2) {
          s.state = "you";
          s.t = 0;
        }
      } else if (s.state === "you") {
        s.t += dt;
        if (s.t > 2.6) {
          s.state = "gone";
          s.t = 0;
        }
      } else if (s.state === "gone") {
        s.t += dt;
        if (s.t > 0.8) {
          const min = Math.min(...slabs.filter((o) => o !== s && o.state === "line").map((o) => o.x));
          feed(s, Math.min(min - GAP, START - 3));
        }
      }
    }
    belts[0].t.offset.x -= (SPEED * dt) / 0.8;
    belts[1].t.offset.x -= (SPEED * 1.25 * dt) / 0.8;
  };
  const place = (dt: number) => {
    let near: Slab | undefined;
    for (const s of slabs) {
      const up = hover === s ? 0.35 : 0;
      s.lift += (up - s.lift) * Math.min(1, dt * 10);
      const pop = s.state === "gone" ? s.t / 0.8 : 0;
      s.g.position.set(s.x, BELT + 0.17 + s.lift, s.z);
      s.g.scale.setScalar(Math.max(0.001, 1 - pop * pop));
      const st = STATIONS.filter((q) => s.x > q[2]).at(-1),
        who = s.out ? (s.out.needsYou ? "you" : "ok") : st ? st[1] : null;
      s.rim.color.set(who ? colors[who] : colors.edge);
      s.hal.color.set(who ? colors[who] : 0);
      s.hal.opacity = s.out ? 0.5 * colors.glow : 0;
      if (s.state === "line" && Math.abs(s.x - GATE) < 3.4) near = s;
    }
    want.set(near && near.out ? (near.out.needsYou ? colors.you : colors.ok) : colors.masna);
    gateCol.lerp(want, Math.min(1, dt * 5));
    lamp.color.copy(gateCol);
    gateLight.color.copy(gateCol);
    gateLight.intensity = theme === "dark" ? 40 : 8;
    for (const o of [spill, halo, exit]) o.material.color.copy(gateCol);
  };

  // camera: from the gate's side, so the line runs away into the dark
  let W = 0,
    H = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const aim = () => {
    const a = W / H,
      tall = a < 1,
      d = tall ? 76 : 70;
    camera.fov = tall ? 21 : a > 2 ? 18.5 : a < 1.4 ? 26 : 21.8;
    focus.set(tall ? 11.5 : a < 1.4 ? 3.6 : 4.6, tall ? 4.6 : a < 1.4 ? 7.6 : 5.3, tall ? 4 : 0);
    const az = (tall ? 0.5 : 0.56) + mouse.x * 0.035,
      el = (tall ? 0.52 : 0.4) + mouse.y * 0.02;
    camera.position.set(
      focus.x + Math.sin(az) * Math.cos(el) * d,
      focus.y + Math.sin(el) * d,
      focus.z + Math.cos(az) * Math.cos(el) * d,
    );
    camera.lookAt(focus);
    camera.updateProjectionMatrix();
  };
  const size = () => {
    const r = canvas.parentElement!.getBoundingClientRect();
    W = Math.round(r.width);
    H = Math.round(r.height);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    aim();
    draw(0);
  };
  const v = new THREE.Vector3(),
    places: (Place & { at: [number, number, number] })[] = [
      ...STATIONS.map(([name, who, x]) => ({ name, who, at: [x, 0.05, 4.3] as [number, number, number], x: 0, y: 0 })),
      { name: "Gate", who: "masna", x: 0, y: 0, at: [GATE - 0.2, 0.05, 5.1] },
      { name: "You", who: "you", x: 0, y: 0, at: [FORK - 4.2, 0.1, YOU_END + 1.6] },
      { name: "main", who: "ok", x: 0, y: 0, at: [FORK + 5.2, 0.05, 3] },
    ];
  const labels = () => {
    for (const p of places) {
      v.set(...p.at).project(camera);
      p.x = ((v.x + 1) / 2) * W;
      p.y = ((1 - v.y) / 2) * H;
    }
    onPlace(places, W);
  };
  let hover: Slab | null = null;
  const ray = new THREE.Raycaster(),
    pt = new THREE.Vector2();
  const over = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    pt.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    mouse.tx = pt.x;
    mouse.ty = pt.y;
    ray.setFromCamera(pt, camera);
    const h = ray.intersectObjects(slabs.map((s) => s.hit))[0];
    const n: Slab | null = h ? h.object.userData.s : null;
    if (n !== hover) {
      hover = n;
      canvas.style.cursor = n ? "pointer" : "";
      if (n) api.onHover?.(n.pr);
    }
  };
  const draw = (dt: number) => {
    place(dt);
    renderer.render(scene, camera);
    labels();
  };
  const loop = (t: number) => {
    requestAnimationFrame(loop);
    if (!seen || document.hidden) {
      last = t;
      return;
    }
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    if (playing) move(dt);
    if (!reducedMotion) {
      mouse.x += (mouse.tx - mouse.x) * dt * 2.5;
      mouse.y += (mouse.ty - mouse.y) * dt * 2.5;
      aim();
    }
    draw(dt);
  };
  const api: Line = {
    play(on) {
      playing = on;
    },
    theme(name) {
      theme = name;
      colors = PALETTES[name];
      tint();
      gateCol.set(colors.masna);
      draw(1);
    },
  };
  fill();
  tint();
  gateCol.set(colors.masna);
  size();
  new ResizeObserver(size).observe(canvas.parentElement!);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
  }).observe(canvas);
  const area = canvas.closest<HTMLElement>("[data-scene]") ?? canvas;
  area.addEventListener("pointermove", over);
  area.addEventListener("pointerleave", () => {
    mouse.tx = mouse.ty = 0;
  });
  document.fonts?.ready.then(() => {
    slabs.forEach(paint);
    draw(1);
  });
  requestAnimationFrame(loop);
  return api;
}
