// Things to furnish a table scene with. Everything is made here in code: no downloaded models or pictures.
// Sizes are in table radiuses. y = 0 is the table top.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Seat } from './engine';

export type RGB = THREE.ColorRepresentation;
export type Pen = OffscreenCanvasRenderingContext2D;
const TAU = Math.PI * 2;

/** The same "random" numbers every time, so the room looks the same each visit. */
export function dice(seed: number) {
  let s = seed >>> 0;
  return (lo = 0, hi = 1) => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return lo + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo); };
}

export const mat = (color: RGB, roughness = 0.6, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...more });
export const metal = (color: RGB, roughness = 0.25) => mat(color, roughness, { metalness: 1, envMapIntensity: 2.2 });
export const glow = (color: RGB, power = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });

export function mesh(geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  return o;
}
export const group = (...parts: THREE.Object3D[]) => { const g = new THREE.Group(); if (parts.length) g.add(...parts); return g; };
export const box = (w: number, h: number, d: number, r = 0.01) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01));

export function picture(w: number, h: number, draw: (c: Pen) => void, { colour = true, repeat = 0 } = {}) {
  const el = new OffscreenCanvas(w, h);
  draw(el.getContext('2d') as Pen);
  const t = new THREE.CanvasTexture(el);
  t.anisotropy = 8;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}

// ---------- surfaces ----------

export function woodPicture(base: string, dark: string, seed = 1) {
  return picture(1024, 512, (c) => {
    const r = dice(seed);
    c.fillStyle = base;
    c.fillRect(0, 0, 1024, 512);
    c.strokeStyle = c.fillStyle = dark;
    for (let i = 0; i < 26; i++) { c.globalAlpha = r(0.03, 0.11); c.fillRect(0, r(-20, 512), 1024, r(6, 50)); }
    for (let i = 0; i < 330; i++) {
      const y = r(-20, 532), bend = r(3, 14), p = r(0, TAU);
      c.globalAlpha = r(0.05, 0.3);
      c.lineWidth = r(0.5, 2.2);
      c.beginPath();
      for (let x = 0; x <= 1024; x += 32) c.lineTo(x, y + Math.sin((x / 1024) * TAU + p) * bend + Math.sin((x / 512) * TAU + p * 2) * bend * 0.4);
      c.stroke();
    }
    for (let i = 0; i < 2600; i++) { c.globalAlpha = r(0.06, 0.25); c.fillRect(r(0, 1024), r(0, 512), r(4, 22), 1); }
  }, { repeat: 1 });
}

export function speckle(c: Pen, size: number, base: string, dark: string, light: string, seed = 2, strength = 1) {
  const r = dice(seed);
  c.fillStyle = base;
  c.fillRect(0, 0, size, size);
  for (let i = 0; i < 700; i++) {
    const x = r(0, size), y = r(0, size), R = r(size * 0.01, size * 0.09), g = c.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, r() > 0.5 ? dark : light);
    g.addColorStop(1, 'transparent');
    c.globalAlpha = r(0.03, 0.13) * strength;
    c.fillStyle = g;
    c.fillRect(x - R, y - R, 2 * R, 2 * R);
  }
  for (let i = 0; i < 9000; i++) { c.globalAlpha = r(0.05, 0.28) * strength; c.fillStyle = r() > 0.5 ? dark : light; c.fillRect(r(0, size), r(0, size), 2, 2); }
  c.globalAlpha = 1;
}

/** Lines cut into stone: the dark side and the lit side of each groove. */
export function carve(c: Pen, size: number, width: number, dark: string, light: string, lines: (c: Pen, R: number) => void) {
  for (const [colour, off, w, a] of [[light, 1.6, width, 0.55], [dark, 0, width, 0.85], [dark, -0.8, width * 0.5, 0.6]] as const) {
    c.save();
    c.translate(size / 2 + off, size / 2 + off);
    c.strokeStyle = colour;
    c.lineWidth = w;
    c.globalAlpha = a;
    c.lineCap = 'round';
    lines(c, size / 2);
    c.restore();
  }
}
export const circle = (c: Pen, r: number, x = 0, y = 0) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke(); };
export function petals(c: Pen, n: number, from: number, to: number, width: number, turn = 0) {
  for (let i = 0; i < n; i++) {
    c.save();
    c.rotate((i / n) * TAU + turn);
    const mid = (from + to) / 2;
    c.beginPath();
    c.moveTo(from, 0);
    c.bezierCurveTo(from + (mid - from) * 0.6, width, mid + (to - mid) * 0.5, width, to, 0);
    c.bezierCurveTo(mid + (to - mid) * 0.5, -width, from + (mid - from) * 0.6, -width, from, 0);
    c.stroke();
    c.restore();
  }
}
/** Curling clouds, like the ones on old palace floors. */
export function curls(c: Pen, n: number, r: number, s: number, turn = 0) {
  for (let i = 0; i < n; i++) {
    c.save();
    c.rotate((i / n) * TAU + turn);
    c.translate(r, 0);
    c.scale(i % 2 ? 1 : -1, 1);
    c.beginPath();
    for (let a = 0; a < 9.5; a += 0.3) { const R = s * (0.1 + a * 0.1); c.lineTo(Math.cos(a) * R, Math.sin(a) * R); }
    c.stroke();
    c.beginPath();
    c.arc(s * 0.35, s * 1.05, s * 0.6, -0.4, 2.4);
    c.stroke();
    c.restore();
  }
}

export function floor(m: THREE.Material, y: number, size = 24) {
  const o = mesh(new THREE.PlaneGeometry(size, size), m, 0, y, 0);
  o.rotation.x = -Math.PI / 2;
  o.castShadow = false;
  return o;
}
export function disc(r: number, m: THREE.Material, y: number, h = 0.012) {
  const o = mesh(new THREE.CylinderGeometry(r, r, h, 96), m, 0, y - h / 2, 0);
  const uv = o.geometry.attributes.uv, p = o.geometry.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + p.getX(i) / r / 2, 0.5 - p.getZ(i) / r / 2);
  return o;
}

/** A slice of a ring lying flat, its top at y = 0. */
export function arcGeo(r0: number, r1: number, a0: number, a1: number, h: number, bevel = 0.008) {
  const s = new THREE.Shape();
  const b = bevel;
  s.absarc(0, 0, r1 - b, a0, a1, false);
  if (a1 - a0 > TAU - 0.001) { const inner = new THREE.Path(); inner.absarc(0, 0, r0 + b, 0, TAU, true); s.holes.push(inner); } else s.absarc(0, 0, r0 + b, a1, a0, true);
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelThickness: b, bevelSize: b, bevelSegments: 3, curveSegments: Math.max(12, Math.round(((a1 - a0) / TAU) * 160)) });
  g.translate(0, 0, -(h - b));
  g.rotateX(-Math.PI / 2);
  return g;
}
export const ring = (r0: number, r1: number, h: number, m: THREE.Material, y = 0, bevel = 0.008) => mesh(arcGeo(r0, r1, 0, TAU, h, bevel), m, 0, y, 0);

/** A round table top made of fitted pieces, each with its own grain. */
export function veneer(r0: number, r1: number, h: number, pieces: number, picture: THREE.Texture, tint: RGB, seed = 5, roughness = 0.32) {
  const r = dice(seed), g = new THREE.Group(), step = TAU / pieces;
  for (let i = 0; i < pieces; i++) {
    const geo = arcGeo(r0, r1, i * step + 0.002, (i + 1) * step - 0.002, h, 0.003);
    const p = geo.attributes.position, uv = geo.attributes.uv, mid = -(i + 0.5) * step, u0 = r(0, 1), v0 = r(0, 1);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), z = p.getZ(k), radial = x * Math.cos(mid) + z * Math.sin(mid), across = -x * Math.sin(mid) + z * Math.cos(mid);
      uv.setXY(k, across * 0.8 + u0 + p.getY(k), radial * 1.1 + v0);
    }
    const c = new THREE.Color(tint);
    c.offsetHSL(r(-0.008, 0.008), 0, r(-0.035, 0.035));
    g.add(mesh(geo, new THREE.MeshPhysicalMaterial({ map: picture, color: c, roughness, clearcoat: 0.55, clearcoatRoughness: 0.22 })));
  }
  return g;
}

// ---------- light ----------

let soft: THREE.Texture | null = null;
export function halo(colour: RGB, size: number, x: number, y: number, z: number, power = 1, flat = false) {
  soft ??= picture(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, `rgba(255,255,255,${(1 - i / 10) ** 2.6})`);
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
  const color = new THREE.Color(colour).multiplyScalar(power);
  const opts = { map: soft, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
  const o = flat ? new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial(opts)) : new THREE.Sprite(new THREE.SpriteMaterial(opts));
  if (flat) o.rotation.x = -Math.PI / 2;
  o.scale.setScalar(size);
  o.position.set(x, y, z);
  o.renderOrder = 5;
  return o;
}
export function bulb(colour: RGB, power: number, x: number, y: number, z: number, reach = 2.5) {
  const l = new THREE.PointLight(colour, power, reach, 2);
  l.position.set(x, y, z);
  return l;
}
export const LEVEL = { on: 1, soft: 0.42, off: 0 } as const;

// ---------- what each person has ----------

/** Turned so that +z points at the person. */
export function at(seat: { x: number; z: number }, far = 1, ...parts: THREE.Object3D[]) {
  const g = group(...parts);
  g.position.set(seat.x * far, 0, seat.z * far);
  g.rotation.y = Math.atan2(seat.x, seat.z);
  return g;
}

function page() {
  return picture(256, 340, (c) => {
    c.fillStyle = '#fbf6e9';
    c.fillRect(0, 0, 256, 340);
    c.strokeStyle = '#5b6b8c';
    c.lineWidth = 3.5;
    const r = dice(9);
    for (let y = 46; y < 310; y += 25) {
      if (r() < 0.12) continue;
      c.globalAlpha = 0.75;
      c.beginPath();
      const end = r(130, 226);
      for (let x = 30; x < end; x += 7) c.lineTo(x, y + r(-3.2, 3.2));
      c.stroke();
    }
  });
}

export function notebook(colour: RGB, open: boolean) {
  const g = new THREE.Group(), cover = mat(colour, 0.55);
  if (!open) {
    const b = mesh(box(0.15, 0.028, 0.2, 0.006), cover, 0, 0.014, 0);
    g.add(b, mesh(box(0.144, 0.02, 0.194, 0.003), mat('#f3ecd8', 0.9), 0.005, 0.014, 0), mesh(box(0.012, 0.031, 0.202, 0.004), mat('#2a2522'), 0.045, 0.0145, 0));
    g.rotation.y = 0.18;
    return g;
  }
  g.add(mesh(box(0.31, 0.007, 0.206, 0.003), cover, 0, 0.004, 0));
  const paper = page();
  for (const side of [-1, 1]) {
    const geo = new THREE.PlaneGeometry(0.146, 0.192, 14, 1);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = (p.getX(i) * side) / 0.146 + 0.5; p.setY(i, 0.012 + 0.017 * Math.sin(Math.min(1, k * 1.25) * Math.PI) ** 0.8 * (1 - k * 0.45)); }
    geo.computeVertexNormals();
    g.add(mesh(geo, new THREE.MeshStandardMaterial({ map: paper, roughness: 0.9, side: THREE.DoubleSide }), side * 0.0735, 0, 0));
  }
  const pen = group(mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.13, 12), mat(colour, 0.3)), mesh(new THREE.ConeGeometry(0.0055, 0.018, 12), metal('#e6c98a'), 0, 0.074, 0));
  pen.rotation.set(Math.PI / 2, -0.6, 0, 'YXZ');
  pen.position.set(0.085, 0.036, 0.02);
  g.add(pen);
  return g;
}

export function mug(colour: RGB, drink: RGB = '#4a2a16') {
  const cup = new THREE.LatheGeometry([[0, 0], [0.03, 0], [0.036, 0.006], [0.039, 0.03], [0.04, 0.07], [0.0375, 0.0715], [0.036, 0.068], [0.035, 0.03], [0, 0.026]].map(([x, y]) => new THREE.Vector2(x, y)), 40);
  const china = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.25, clearcoat: 0.8, side: THREE.DoubleSide });
  const handle = mesh(new THREE.TorusGeometry(0.021, 0.0052, 10, 24, Math.PI * 1.1), china, 0.037, 0.036, 0);
  handle.rotation.z = -Math.PI * 0.55;
  const saucer = mesh(new THREE.LatheGeometry([[0, 0.002], [0.035, 0.002], [0.066, 0.011], [0.068, 0.009], [0.036, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 40), china);
  return group(saucer, group(mesh(cup, china), handle, mesh(new THREE.CylinderGeometry(0.0365, 0.0365, 0.002, 32), mat(drink, 0.12), 0, 0.06, 0)).translateY(0.004));
}

/** A little round lamp in the person's colour: bright, soft or out. */
export function lamp(seat: Seat, size = 0.05, power = 0.1) {
  const level = LEVEL[seat.light], c = new THREE.Color(seat.colour);
  const g = group(mesh(new THREE.CylinderGeometry(size * 0.55, size * 0.66, 0.014, 32), metal('#d9b878', 0.3), 0, 0.007, 0));
  const globe = mesh(new THREE.SphereGeometry(size, 32, 24), level ? glow(c.clone().lerp(new THREE.Color('#fff'), 0.06), 0.45 + 0.85 * level) : mat('#d8d2c6', 0.35), 0, size + 0.01, 0);
  globe.castShadow = false;
  g.add(globe);
  if (level) g.add(halo(c, size * 10, 0, size, 0, 0.7 * level), bulb(c, power * level, 0, size * 1.6 + 0.03, 0, 1.3));
  return g;
}

/** The directions with most room between people, for flowers and other things to share. The far side first. */
export function gaps(seats: Seat[], n: number, room = 0.5) {
  const taken = seats.map((s) => Math.atan2(s.z, s.x)), out: number[] = [];
  const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (let k = 0; k < n; k++) {
    let best = 0, most = -1;
    for (let i = 0; i < 72; i++) { const a = (i / 72) * TAU - 2.6, d = Math.min(Math.PI, ...taken.map((t) => apart(a, t))); if (d > most + 1e-6) { most = d; best = a; } }
    if (most < room) break;
    taken.push(best);
    out.push(best);
  }
  return out;
}
export const polar = (a: number, r: number) => ({ x: Math.cos(a) * r, z: Math.sin(a) * r });

// ---------- furniture and plants ----------

export function chair(cloth: RGB, frame: RGB, floorY: number) {
  const c = mat(cloth, 0.85), f = metal(frame, 0.35), seat = floorY + 0.2;
  const back = mesh(arcGeo(0.135, 0.17, -0.25, Math.PI + 0.25, 0.2, 0.014), c, 0, seat + 0.2, 0);
  back.rotation.y = Math.PI; // open towards the table
  const cushion = mesh(new THREE.CylinderGeometry(0.14, 0.132, 0.05, 40), c, 0, seat, 0);
  const g = group(back, cushion, mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.17, 16), f, 0, floorY + 0.1, 0), mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.012, 32), f, 0, floorY + 0.006, 0));
  return g;
}

export function books(colours: RGB[], seed = 3) {
  const r = dice(seed), g = new THREE.Group();
  let y = 0;
  for (const c of colours) {
    const w = r(0.13, 0.17), d = r(0.18, 0.21), h = r(0.025, 0.04);
    const b = group(mesh(box(w, 0.004, d, 0.002), mat(c), 0, 0.002, 0), mesh(box(w, 0.004, d, 0.002), mat(c), 0, h - 0.002, 0), mesh(box(w - 0.008, h - 0.006, d - 0.01, 0.002), mat('#efe6cf', 0.95), 0.002, h / 2, 0), mesh(box(0.006, h, d, 0.003), mat(c), -w / 2, h / 2, 0));
    b.position.y = y;
    b.rotation.y = r(-0.3, 0.3);
    y += h;
    g.add(b);
  }
  return g;
}

function leafGeo(length: number, width: number, droop: number) {
  const g = new THREE.PlaneGeometry(width, length, 4, 10);
  g.translate(0, length / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = p.getY(i) / length, x = p.getX(i) * Math.sin(Math.min(1, k * 1.04 + 0.03) * Math.PI) ** 0.7;
    p.setXYZ(i, x, length * (k - droop * 0.45 * k * k), droop * length * k * k * 0.8 + Math.abs(x) * 0.35);
  }
  g.computeVertexNormals();
  return g;
}
export function plant(size: number, pot: RGB, leaf: RGB, n = 26, seed = 4) {
  const r = dice(seed), g = new THREE.Group();
  g.add(mesh(new THREE.LatheGeometry([[0, 0], [0.12, 0], [0.17, 0.16], [0.185, 0.24], [0.165, 0.24], [0.15, 0.2], [0, 0.2]].map(([x, y]) => new THREE.Vector2(x, y)), 40), mat(pot, 0.7)));
  for (let i = 0; i < n; i++) {
    const c = new THREE.Color(leaf).offsetHSL(r(-0.03, 0.03), r(-0.08, 0.08), r(-0.07, 0.07));
    const l = mesh(leafGeo(r(0.35, 0.68), r(0.1, 0.17), r(0.4, 1.2)), mat(c, 0.5, { side: THREE.DoubleSide }), 0, 0.2, 0);
    l.rotation.set(r(0.05, 0.75), i * 2.4, 0, 'YXZ');
    g.add(l);
  }
  g.scale.setScalar(size);
  return g;
}
export function vase(china: RGB, flowers: RGB[], seed = 6) {
  const r = dice(seed), g = group(mesh(new THREE.LatheGeometry([[0, 0], [0.028, 0], [0.044, 0.03], [0.04, 0.06], [0.019, 0.085], [0.024, 0.1], [0.02, 0.1], [0.014, 0.085]].map(([x, y]) => new THREE.Vector2(x, y)), 36), mat(china, 0.2, { side: THREE.DoubleSide })));
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4, s = r(0.008, 0.06), y = r(0.13, 0.2), x = Math.cos(a) * s, z = Math.sin(a) * s;
    const f = new THREE.Group();
    const c = mat(flowers[i % flowers.length], 0.8, { side: THREE.DoubleSide });
    for (let k = 0; k < 6; k++) { const p = mesh(new THREE.SphereGeometry(0.012, 10, 8), c, Math.cos(k * 1.047) * 0.014, 0, Math.sin(k * 1.047) * 0.014); p.scale.y = 0.45; f.add(p); }
    f.add(mesh(new THREE.SphereGeometry(0.008, 10, 8), mat('#f5c542'), 0, 0.005, 0));
    f.position.set(x, y, z);
    f.rotation.set(z * 9, 0, -x * 9);
    const stem = mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.08, 0), new THREE.Vector3(x * 0.3, y * 0.7, z * 0.3), new THREE.Vector3(x, y, z)), 8, 0.0025, 6), mat('#4f7a45'));
    g.add(f, stem);
  }
  return g;
}
export function candle(height = 0.07) {
  const flame = mesh(new THREE.SphereGeometry(0.009, 12, 12), glow('#ffd27a', 5), 0, height + 0.017, 0);
  flame.scale.y = 1.9;
  flame.castShadow = false;
  return group(mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.012, 32), metal('#c79a4b', 0.3), 0, 0.006, 0), mesh(new THREE.CylinderGeometry(0.022, 0.022, height, 28), mat('#fff3dc', 0.5, { emissive: '#ff9d3c', emissiveIntensity: 0.25 }), 0, height / 2 + 0.01, 0), flame,
    halo('#ffab4a', 0.42, 0, height + 0.02, 0, 0.6), bulb('#ff9d45', 0.11, 0, height + 0.07, 0, 1.6));
}
