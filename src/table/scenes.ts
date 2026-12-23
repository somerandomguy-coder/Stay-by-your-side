// The places to study in. Each builds a scene around a table whose top is at y = 0 and whose radius is 1.
import * as THREE from 'three';
import type { Look3D, Seat, View } from './engine';
import * as K from './kit';
import { at, box, bulb, candle, carve, chair, circle, curls, dice, disc, floor, gaps, glow, group, halo, lamp, LEVEL, mat, mesh, metal, mug, notebook, petals, picture, plant, polar, ring, speckle, vase, veneer, woodPicture, type RGB } from './kit';

export const SCENES = { meeting, cafe, courtyard, stars } as const;
export type SceneName = keyof typeof SCENES;

/** Notebook, cup and lamp, in front of each person. */
function things(seats: Seat[], far: number, cup: RGB, orb = 0.045, power = 0.1) {
  return seats.map((s) => {
    const cupAt = mug(cup), orbAt = lamp(s, orb, power);
    cupAt.position.set(0.235, 0, -0.03);
    cupAt.rotation.y = -0.5;
    orbAt.position.set(-0.235, 0, -0.03);
    return at(s, far, notebook(s.colour, s.light !== 'off'), cupAt, orbAt);
  });
}

function rug(size: number, base: string, deep: string, line: string, seed: number) {
  return picture(size, size, (c) => {
    speckle(c, size, base, deep, line, seed, 0.5);
    c.translate(size / 2, size / 2);
    const R = size / 2;
    c.strokeStyle = c.fillStyle = line;
    const band = (r: number, w: number, a: number) => { c.globalAlpha = a; c.lineWidth = w * R; circle(c, r * R); };
    band(0.965, 0.022, 0.9); band(0.925, 0.006, 0.9); band(0.76, 0.006, 0.9); band(0.735, 0.012, 0.9);
    c.lineWidth = R * 0.006;
    petals(c, 36, R * 0.775, R * 0.91, R * 0.045);
    petals(c, 36, R * 0.79, R * 0.875, R * 0.02, Math.PI / 36);
    c.globalAlpha = 0.65;
    petals(c, 24, R * 0.5, R * 0.72, R * 0.06);
    band(0.31, 0.005, 0.95); band(0.295, 0.0025, 0.95);
    c.lineWidth = R * 0.004;
    c.globalAlpha = 0.6;
    petals(c, 12, R * 0.13, R * 0.285, R * 0.05);
    petals(c, 12, R * 0.17, R * 0.25, R * 0.025);
    petals(c, 12, R * 0.2, R * 0.29, R * 0.02, Math.PI / 12);
    band(0.12, 0.003, 0.8);
    const r = dice(seed + 1); // wool
    for (let i = 0; i < 60000; i++) { c.globalAlpha = r(0.02, 0.12); c.fillStyle = r() > 0.5 ? '#000' : '#fff'; c.fillRect(r(-R, R), r(-R, R), 1.5, 3); }
  });
}

/** 1. A bright meeting room: a walnut ring with brass lines, blue chairs, morning sun through tall windows. */
function meeting(v: View): Look3D {
  const scene = new THREE.Scene(), F = -0.36;
  const tiles = picture(1024, 1024, (c) => {
    speckle(c, 1024, '#d9cfbf', '#a99a83', '#f7f1e6', 3, 0.8);
    c.strokeStyle = '#8f816c'; c.globalAlpha = 0.55; c.lineWidth = 3;
    for (const k of [0, 512]) { c.strokeRect(k, 0, 512, 512); c.strokeRect(k, 512, 512, 512); }
  }, { repeat: 11 });
  scene.add(floor(mat('#fff', 0.42, { map: tiles }), F));
  const carpet = disc(1.72, mat('#fff', 0.95, { map: rug(2048, '#23405c', '#122638', '#d9b36c', 11) }), F + 0.014);
  scene.add(carpet);

  const walnut = woodPicture('#a9713f', '#43220d', 21);
  scene.add(veneer(0.94, 1, 0.085, 1, walnut, '#8a5a38', 2), veneer(0.6, 0.93, 0.085, 16, walnut, '#fff', 5), veneer(0.54, 0.59, 0.085, 1, walnut, '#8a5a38', 3));
  const brass = metal('#e8c072', 0.22);
  scene.add(ring(0.929, 0.941, 0.08, brass, 0.0015, 0.001), ring(0.589, 0.601, 0.08, brass, 0.0015, 0.001));
  scene.add(ring(0.6, 0.9, 0.05, mat('#4a2c19', 0.6), -0.08), ring(0.68, 0.72, 0.26, mat('#3a2215', 0.6), -0.1), ring(0.62, 0.8, 0.03, brass, F + 0.045));

  for (let i = 0; i < 14; i++) scene.add(at(polar((i / 14) * Math.PI * 2 + Math.PI / 2, 1.2), 1, chair('#3f6fb0', '#c9ccd2', F)));
  scene.add(...things(v.seats, 0.96, '#fdfaf3'));
  for (const [i, a] of gaps(v.seats, 2).entries()) { const x = vase('#e9eef2', i ? ['#f3a7b8', '#fff', '#f7d27c'] : ['#fff', '#f7d27c', '#f3a7b8'], 6 + i); x.scale.setScalar(1.35); const p = polar(a, 0.76); x.position.set(p.x, 0, p.z); scene.add(x); }
  const e = Math.min(v.side - 0.22, 2.1);
  for (const [x, z, s, seed] of [[-e, -0.95, 1.15, 4], [e, -1.05, 1.05, 8], [e * 0.98, 1.35, 0.95, 5], [-e * 0.98, 1.4, 0.9, 9]]) { const p = plant(s, '#f4efe6', '#3f7d4a', 30, seed); p.position.set(x, F, z); scene.add(p); }

  // The window the sun comes through: its bars fall across the floor.
  const from = new THREE.Vector3(-0.62, 0.62, -0.5).normalize(), frame = new THREE.Group(), dark = mat('#000');
  for (let i = -5; i <= 5; i++) frame.add(mesh(new THREE.BoxGeometry(0.07, 12, 0.02), dark, i * 0.78, 0, 0));
  for (const y of [-1.5, 0.1, 1.7]) frame.add(mesh(new THREE.BoxGeometry(12, 0.09, 0.02), dark, 0, y, 0));
  frame.position.copy(from).multiplyScalar(5.5);
  frame.lookAt(0, 0, 0);
  frame.traverse((o) => { if (o instanceof THREE.Mesh) { o.material.colorWrite = false; o.material.depthWrite = false; } });
  scene.add(frame);
  return { scene, sun: { from: from.toArray(), colour: '#ffe2b8', power: 3.4, soft: 0.05 }, sky: { colour: '#dbe8ff', power: 2.5 }, shine: 0.3, exposure: 0.82, vignette: 0.35 };
}

/** 2. A small café at night: a round oak table under warm lights, books, candles, and a cat on the rug. */
function cafe(v: View): Look3D {
  const scene = new THREE.Scene(), F = -0.36;
  const boards = woodPicture('#7a4a2b', '#2a1409', 31);
  const planks = picture(1024, 1024, (c) => {
    const r = dice(8);
    for (let i = 0; i < 8; i++) for (let k = -1; k < 2; k++) {
      const x = k * 700 + (i % 2) * 350 + 20 * i, y = i * 128;
      c.save(); c.beginPath(); c.rect(x, y, 698, 126); c.clip();
      c.drawImage(boards.image as OffscreenCanvas, x - r(0, 300), y - r(0, 300), 1024, 512);
      c.fillStyle = r() > 0.5 ? '#000' : '#ffb067'; c.globalAlpha = r(0, 0.16); c.fillRect(x, y, 700, 128); c.restore();
      c.fillStyle = '#170a04'; c.globalAlpha = 0.9; c.fillRect(x, y + 126, 700, 2); c.fillRect(x + 698, y, 2, 128);
    }
  }, { repeat: 9 });
  boards.dispose();
  scene.add(floor(mat('#fff', 0.42, { map: planks }), F));
  scene.add(disc(1.85, mat('#fff', 0.95, { map: rug(2048, '#6e2430', '#3a0f18', '#e6bd7f', 17) }), F + 0.014));

  const oak = woodPicture('#b67b44', '#54290f', 41);
  scene.add(veneer(0.95, 1, 0.075, 1, oak, '#7d4a28', 2, 0.4), veneer(0.001, 0.95, 0.07, 12, oak, '#f2dcc4', 7, 0.36));
  scene.add(mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.28, 40), mat('#4d2a16', 0.5), 0, -0.2, 0), disc(0.42, mat('#3d2011', 0.5), F + 0.05, 0.035));
  // a crocheted mat in the middle
  const lace = picture(1024, 1024, (c) => {
    c.translate(512, 512);
    c.fillStyle = '#1f4a40'; c.beginPath(); c.arc(0, 0, 470, 0, 7); c.fill();
    c.strokeStyle = '#f1dfb4'; c.fillStyle = '#f1dfb4'; c.lineWidth = 7;
    for (const r of [462, 440, 300, 288, 130]) circle(c, r);
    c.lineWidth = 5; petals(c, 24, 306, 434, 46); petals(c, 24, 330, 410, 18); c.lineWidth = 4; petals(c, 12, 136, 282, 60); petals(c, 12, 160, 250, 26);
    for (let i = 0; i < 48; i++) { c.beginPath(); c.arc(Math.cos(i * 0.1309) * 486, Math.sin(i * 0.1309) * 486, 22, 0, 7); c.fill(); }
  });
  const runner = disc(0.47, mat('#fff', 0.95, { map: lace, transparent: true, alphaTest: 0.4 }), 0.006, 0.006);
  scene.add(runner);
  scene.add(...things(v.seats, 1.02, '#e9e2d2', 0.042, 0.07));

  const spots = gaps(v.seats, 5, 0.42), extra = [
    () => candle(0.075), () => group(K.books(['#8c3b3b', '#2f5d62', '#d9a441'], 3), mug('#7fb3a6').translateY(0.095)),
    () => vase('#b9543f', ['#fff4d8', '#f2b56b', '#e98b6d'], 12), () => candle(0.055), () => K.books(['#3f4f7a', '#c86b4a'], 5),
  ];
  spots.forEach((a, i) => { const o = extra[i](), p = polar(a, 0.72); o.scale.setScalar(1.2); o.position.set(p.x, 0, p.z); o.rotation.y = i; scene.add(o); });
  for (const s of v.seats) scene.add(at(polar(Math.atan2(s.z, s.x), 1.24), 1, chair('#8a4b2c', '#3a2a20', F)));

  // the back wall, further away when you look from high up
  const back = -Math.max(1.6, (v.up - 0.5) / v.sin), wall = group();
  wall.add(mesh(new THREE.BoxGeometry(24, 3, 0.1), mat('#5b2f22', 0.95), 0, F + 1.5, back - 0.35), mesh(box(24, 0.09, 0.03), mat('#2f1a10', 0.6), 0, F + 0.045, back - 0.28));
  const r = dice(23), wood = mat('#3f2314', 0.55), spines: RGB[] = ['#8c3b3b', '#2f5d62', '#d9a441', '#3f4f7a', '#c86b4a', '#5c7a4a', '#e8d9b8', '#6d4a78', '#20343c'];
  const shelf = (x0: number, x1: number) => {
    for (let k = 0; k < 4; k++) {
      const y = F + 0.05 + k * 0.29;
      wall.add(mesh(box(x1 - x0, 0.022, 0.24), wood, (x0 + x1) / 2, y, back - 0.17));
      for (let x = x0 + 0.04; x < x1 - 0.05;) {
        if (r() < 0.07) { const p = plant(0.2, '#e7dcc6', '#5b8c4e', 12, Math.floor(r(1, 99))); p.position.set(x + 0.06, y + 0.01, back - 0.15); wall.add(p); x += 0.17; continue; }
        const w = r(0.02, 0.045), h = r(0.16, 0.235), b = mesh(box(w, h, r(0.13, 0.17), 0.004), mat(spines[Math.floor(r(0, spines.length))], 0.75), x + w / 2, y + 0.011 + h / 2, back - 0.16);
        if (r() < 0.08) { b.rotation.z = -0.16; x += 0.03; }
        wall.add(b);
        x += w + 0.003;
      }
    }
    for (const x of [x0, x1]) wall.add(mesh(box(0.03, 1.25, 0.25), wood, x, F + 0.62, back - 0.17));
  };
  shelf(0.42, 2.6);
  shelf(-3.4, -1.75);
  // a window on a rainy blue night
  const night = picture(512, 512, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#0d1b3f'); g.addColorStop(1, '#35508c'); c.fillStyle = g; c.fillRect(0, 0, 512, 512);
    const q = dice(77);
    for (let i = 0; i < 46; i++) { const x = q(0, 512), y = q(200, 500), R = q(8, 36), b = c.createRadialGradient(x, y, 0, x, y, R); b.addColorStop(0, ['#ffcf7a', '#ff9a5c', '#9fd0ff', '#ffe9b0'][i % 4]); b.addColorStop(0.75, ['#ffcf7a', '#ff9a5c', '#9fd0ff', '#ffe9b0'][i % 4]); b.addColorStop(1, 'transparent'); c.globalAlpha = q(0.15, 0.6); c.fillStyle = b; c.fillRect(x - R, y - R, 2 * R, 2 * R); }
    c.strokeStyle = '#cfe2ff'; for (let i = 0; i < 90; i++) { c.globalAlpha = q(0.08, 0.3); c.lineWidth = q(1, 2.5); const x = q(0, 512), y = q(0, 512); c.beginPath(); c.moveTo(x, y); c.lineTo(x - 5, y + q(14, 50)); c.stroke(); }
  });
  const pane = mesh(new THREE.PlaneGeometry(1.15, 0.9), new THREE.MeshBasicMaterial({ map: night, color: new THREE.Color(1.5, 1.5, 1.5) }), -1.08, F + 0.85, back - 0.29);
  pane.castShadow = false;
  wall.add(pane, mesh(box(1.27, 0.05, 0.07), wood, -1.08, F + 0.39, back - 0.26), ...[-1.67, -1.08, -0.49].map((x) => mesh(box(0.035, 0.95, 0.05), wood, x, F + 0.85, back - 0.27)), mesh(box(1.2, 0.025, 0.04), wood, -1.08, F + 0.82, back - 0.27));
  scene.add(wall);
  // string lights
  const wire = new THREE.CatmullRomCurve3(Array.from({ length: 15 }, (_, i) => new THREE.Vector3(-2.8 + i * 0.4, F + (i % 2 ? 0.6 : 0.7), back + 0.04)));
  scene.add(mesh(new THREE.TubeGeometry(wire, 120, 0.004, 6), mat('#1a100a')));
  for (let i = 0; i <= 26; i++) { const p = wire.getPoint(i / 26); const o = mesh(new THREE.SphereGeometry(0.017, 14, 12), glow('#ffd58a', 5), p.x, p.y - 0.026, p.z); o.castShadow = false; scene.add(o, halo('#ffab4a', 0.24, p.x, p.y - 0.026, p.z, 0.5)); }
  for (const x of [-1.6, 0, 1.6]) scene.add(bulb('#ffb35c', 0.5, x, F + 0.95, back + 0.3, 4));

  // floor lamp, plants, and the cat
  const e = Math.min(v.side - 0.25, 2.05), floorLamp = group(
    mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.02, 40), metal('#b98a45'), 0, 0.01, 0), mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.75, 12), metal('#b98a45'), 0, 0.38, 0),
    mesh(new THREE.CylinderGeometry(0.11, 0.19, 0.2, 48, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc578').multiplyScalar(1.7), side: THREE.DoubleSide }), 0, 0.8, 0), halo('#ff9d45', 1.7, 0, 0.8, 0, 0.42), bulb('#ffa552', 1.3, 0, 0.66, 0.1, 3.5));
  floorLamp.children[2].castShadow = false;
  floorLamp.position.set(e, F, -0.75);
  scene.add(floorLamp);
  const p1 = plant(1.05, '#c06a44', '#3c6b3d', 30, 14); p1.position.set(-e, F, -0.85); scene.add(p1);
  const p2 = plant(0.8, '#2f4d57', '#5a8748', 24, 15); p2.position.set(e, F, 1.35); scene.add(p2);
  const tom = cat(); tom.position.set(-Math.min(v.side - 0.45, 1.45), F + 0.014, 1.12); tom.rotation.y = 0.5; scene.add(tom);
  return { scene, sun: { from: [0.18, 1, 0.22], colour: '#ffc98c', power: 1.9, soft: 0.35 }, sky: { colour: '#c99a86', power: 0.95 }, shine: 0.12, exposure: 0.95, vignette: 0.75 };
}

/** Asleep, curled up. */
function cat() {
  const fur = mat('#d98a45', 0.95), pale = mat('#f6e3c8', 0.95), dark = mat('#a85c26', 0.95), ink = mat('#3a2216');
  const ball = (r: number, m: THREE.Material, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => { const o = mesh(new THREE.SphereGeometry(r, 32, 24), m, x, y, z); o.scale.set(sx, sy, sz); return o; };
  const tabby = picture(512, 256, (c) => {
    const r = dice(6);
    c.fillStyle = '#dc8d47'; c.fillRect(0, 0, 512, 256);
    c.fillStyle = '#a45821';
    for (let y = 34; y < 230; y += 30) for (const x of [64, 192, 320, 448]) { c.globalAlpha = 0.8; c.beginPath(); c.ellipse(x + r(-10, 10), y, r(40, 60), r(4, 7), r(-0.08, 0.08), 0, 7); c.fill(); }
    for (let i = 0; i < 9000; i++) { c.globalAlpha = r(0.05, 0.22); c.fillStyle = r() > 0.5 ? '#7d3f14' : '#ffd9a0'; c.fillRect(r(0, 512), r(0, 256), 1, 5); }
  });
  const body = ball(0.19, mat('#fff', 0.95, { map: tabby }), 0, 0.1, 0, 0.72, 1.12, 0.9);
  body.rotation.z = Math.PI / 2;
  const g = group(body, ball(0.12, fur, -0.1, 0.1, 0.07, 1, 0.85, 1));
  const head = group(ball(0.092, fur, 0, 0, 0, 1.08, 0.9, 0.95), ball(0.036, pale, 0, -0.026, 0.073, 1.25, 0.8, 0.8), ball(0.008, mat('#d9777a'), 0, -0.008, 0.099));
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.ConeGeometry(0.033, 0.062, 4), fur, s * 0.055, 0.082, 0.004), inside = mesh(new THREE.ConeGeometry(0.02, 0.042, 4), mat('#eda79a'), s * 0.055, 0.078, 0.016);
    ear.rotation.z = inside.rotation.z = -s * 0.22;
    const eye = mesh(new THREE.TorusGeometry(0.014, 0.0028, 6, 14, Math.PI), ink, s * 0.037, 0.008, 0.083);
    eye.rotation.z = Math.PI;
    head.add(ear, inside, eye);
  }
  for (const x of [-0.022, 0, 0.022]) head.add(ball(0.012, dark, x, 0.075, 0.035, 0.5, 0.5, 2.4));
  head.position.set(0.13, 0.105, 0.13);
  head.rotation.set(0.1, 0.25, -0.12);
  g.add(head);
  const tail = new THREE.CatmullRomCurve3([[-0.17, 0.05, -0.08], [-0.25, 0.04, 0.05], [-0.17, 0.035, 0.18], [0, 0.032, 0.225], [0.09, 0.034, 0.215]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  g.add(mesh(new THREE.TubeGeometry(tail, 40, 0.028, 14), fur), ball(0.03, pale, 0.095, 0.034, 0.214));
  return g;
}

/** 3. A palace courtyard at dusk: carved stone, a gold ring, a small table for each person, plum blossom. */
function courtyard(v: View): Look3D {
  const scene = new THREE.Scene(), S = 2048, reach = 2.5;
  const lines = (c: K.Pen, R0: number) => {
    const R = R0 / reach;
    for (const k of [0.13, 0.4, 0.43, 0.7, 0.735, 0.98, 1.0, 1.42, 1.45, 1.95, 1.98]) circle(c, k * R);
    petals(c, 8, 0.14 * R, 0.39 * R, 0.09 * R);
    petals(c, 8, 0.2 * R, 0.33 * R, 0.04 * R);
    petals(c, 8, 0.24 * R, 0.4 * R, 0.035 * R, Math.PI / 8);
    curls(c, 20, 0.565 * R, 0.075 * R);
    curls(c, 34, 0.86 * R, 0.07 * R);
    curls(c, 44, 1.21 * R, 0.1 * R);
    curls(c, 44, 1.7 * R, 0.13 * R);
    for (let i = 0; i < 32; i++) { c.save(); c.rotate((i / 32) * Math.PI * 2); c.beginPath(); c.moveTo(2 * R, 0); c.lineTo(reach * R * 1.5, 0); c.stroke(); c.restore(); }
  };
  const stone = picture(S, S, (c) => { speckle(c, S, '#8d8b88', '#4f4e55', '#c4bfb4', 12); carve(c, S, 5, '#33323a', '#d8d2c4', lines); });
  const depth = picture(S, S, (c) => { speckle(c, S, '#b0b0b0', '#888', '#ddd', 13, 0.5); c.translate(S / 2, S / 2); c.strokeStyle = '#000'; c.lineCap = 'round'; c.lineWidth = 7; lines(c, S / 2); }, { colour: false });
  const outer = picture(1024, 1024, (c) => { speckle(c, 1024, '#77757a', '#45444d', '#a8a49c', 14); c.strokeStyle = '#2f2e36'; c.lineWidth = 5; c.globalAlpha = 0.7; for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) c.strokeRect(k * 512 + (i % 2) * 256 - 256, i * 256, 512, 256); }, { repeat: 9 });
  scene.add(floor(mat('#fff', 0.8, { map: outer }), -0.1));
  scene.add(disc(reach, new THREE.MeshStandardMaterial({ map: stone, bumpMap: depth, bumpScale: 3, roughness: 0.62 }), 0, 0.12));
  // the raised middle, inside its gold ring
  const gold = metal('#f0b84e', 0.28), dais = new THREE.MeshStandardMaterial({ map: stone, bumpMap: depth, bumpScale: 3, roughness: 0.55, color: '#efe6d8' });
  const top = disc(0.565, dais, 0.02, 0.03), uv = top.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * (0.565 / reach) * 1.3, 0.5 + (uv.getY(i) - 0.5) * (0.565 / reach) * 1.3);
  scene.add(top, ring(0.565, 0.6, 0.04, gold, 0.034, 0.008), ring(1.052, 1.066, 0.02, gold, 0.006, 0.003));
  for (let i = 0; i < 8; i++) { const p = polar((i / 8) * Math.PI * 2 + Math.PI / 8, 0.582), s = mesh(new THREE.SphereGeometry(0.026, 24, 16), gold, p.x, 0.036, p.z); s.scale.y = 0.7; scene.add(s); }

  const red = mat('#6b2a1c', 0.42), cloth = mat('#f4efe4', 0.95);
  for (const s of v.seats) {
    const desk = group(mesh(box(0.66, 0.03, 0.3, 0.012), red, 0, 0.115, 0), mesh(box(0.4, 0.006, 0.312, 0.003), cloth, 0, 0.132, 0), mesh(box(0.4, 0.075, 0.005, 0.002), cloth, 0, 0.096, -0.154));
    for (const x of [-0.29, 0.29]) for (const z of [-0.115, 0.115]) desk.add(mesh(box(0.035, 0.11, 0.035, 0.01), red, x, 0.05, z));
    const book = notebook(s.colour, s.light !== 'off'), cup = mug('#d7e4dc', '#7a8f3a'), light = lamp(s, 0.044, 0.13);
    book.position.y = 0.134; cup.position.set(0.245, 0.13, -0.03); light.position.set(-0.255, 0.13, -0.02);
    cup.rotation.y = -0.6;
    desk.add(book, cup, light, mesh(new THREE.CylinderGeometry(0.12, 0.125, 0.045, 40), mat(new THREE.Color(s.colour).multiplyScalar(0.7), 0.95), 0, 0.022, 0.32));
    scene.add(at(s, 1.12, desk));
  }

  // painted screens and stone posts around the back
  const ink = picture(256, 384, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 384); g.addColorStop(0, '#e8dcc0'); g.addColorStop(1, '#c9b894'); c.fillStyle = g; c.fillRect(0, 0, 256, 384);
    const r = dice(5);
    for (let k = 0; k < 4; k++) { c.fillStyle = '#3a4a50'; c.globalAlpha = 0.18 + k * 0.14; c.beginPath(); c.moveTo(0, 384); for (let x = 0; x <= 256; x += 16) c.lineTo(x, 150 + k * 52 + Math.sin(x / 34 + k * 2) * 32 + r(-9, 9)); c.lineTo(256, 384); c.fill(); }
    c.globalAlpha = 0.85; c.fillStyle = '#b5442e'; c.beginPath(); c.arc(186, 74, 21, 0, 7); c.fill();
  });
  const wood = mat('#2b1a16', 0.5), paper = new THREE.MeshStandardMaterial({ map: ink, roughness: 0.9, side: THREE.DoubleSide, emissive: '#fff', emissiveMap: ink, emissiveIntensity: 0.12 });
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI / 2 + (i - 4) * 0.42;
    if (Math.abs(i - 4) > 4) continue;
    const set = group();
    for (let k = -1; k <= 1; k++) { const leaf = group(mesh(new THREE.PlaneGeometry(0.2, 0.4), paper, 0, 0.25, 0), ...[-0.1, 0.1].map((x) => mesh(box(0.014, 0.5, 0.02, 0.004), wood, x, 0.25, 0)), ...[0.045, 0.455].map((y) => mesh(box(0.2, 0.014, 0.02, 0.004), wood, 0, y, 0))); leaf.position.set(k * 0.2, 0, Math.abs(k) * -0.05); leaf.rotation.y = k * 0.5 + (k ? 0 : 0); set.add(leaf); }
    const p = polar(a, 1.72);
    set.position.set(p.x, 0, p.z);
    set.rotation.y = Math.atan2(-p.x, -p.z);
    scene.add(set);
  }
  const e = Math.min(v.side - 0.2, 1.75);
  for (const [x, z] of [[-e, 1.2], [e, 1.2], [-e, -0.62], [e, -0.62]]) { const l = lantern(); l.position.set(x, 0, z); scene.add(l); }

  // plum blossom leaning in from the left, and its fallen petals
  const r = dice(19), bark = mat('#2d1f1f', 0.95), pink = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.85, side: THREE.DoubleSide, emissive: '#ff8fae', emissiveIntensity: 0.1 });
  const petal = new THREE.CircleGeometry(0.017, 7), many = 1500, bloom = new THREE.InstancedMesh(petal, pink, many + 420), o = new THREE.Object3D();
  bloom.castShadow = bloom.receiveShadow = true;
  let n = 0;
  const put = (x: number, y: number, z: number, s: number, flat: boolean) => {
    o.position.set(x, y, z); o.scale.setScalar(s); o.rotation.set(flat ? -Math.PI / 2 + r(-0.2, 0.2) : r(0, 6), flat ? 0 : r(0, 6), r(0, 6)); o.updateMatrix();
    bloom.setMatrixAt(n, o.matrix); bloom.setColorAt(n++, new THREE.Color().setHSL(r(0.92, 0.965), r(0.75, 1), r(0.66, 0.88)));
  };
  const X = -v.side - 0.12, twigs = [
    [[X - 0.3, 0.1, -1.1], [X + 0.1, 0.42, -1.05], [X + 0.5, 0.6, -0.95], [X + 0.95, 0.56, -0.8]], [[X + 0.1, 0.42, -1.05], [X + 0.3, 0.42, -0.8], [X + 0.6, 0.36, -0.6]],
    [[X + 0.42, 0.58, -0.97], [X + 0.6, 0.74, -1.1], [X + 0.9, 0.82, -1.15]], [[X + 0.68, 0.59, -0.9], [X + 0.82, 0.5, -0.7], [X + 0.98, 0.42, -0.6]],
  ];
  twigs.forEach((pts, i) => {
    const path = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    scene.add(mesh(new THREE.TubeGeometry(path, 30, i ? 0.011 : 0.024, 8), bark));
    for (let k = 0; k < many / 4; k++) { const p = path.getPoint(r(0.12, 1)), c = path.getPoint(Math.round(r(1, 9)) / 9), s = 0.055; const q = r() < 0.75 ? c : p; put(q.x + r(-s, s) + r(-s, s), q.y + r(-s, s) + r(-s, s), q.z + r(-s, s), r(0.55, 1), false); }
  });
  for (let i = 0; i < 420; i++) { const a = r(0, 6.283), d = Math.sqrt(r(0.02, 1)) * 2.3, x = Math.cos(a) * d - 0.25, z = Math.sin(a) * d; put(x, Math.hypot(x, z) < 0.56 ? 0.024 : 0.005, z, r(0.55, 1), true); }
  scene.add(bloom);
  return { scene, sun: { from: [-0.7, 0.62, -0.32], colour: '#ffc79a', power: 2.7, soft: 0.07 }, sky: { colour: '#8c9fe0', power: 1.7 }, shine: 0.22, exposure: 0.95, vignette: 0.6 };
}

function lantern() {
  const stone = mat('#8b8882', 0.9), lit = glow('#ffc267', 2.4);
  const part = (r0: number, r1: number, h: number, y: number, m: THREE.Material = stone) => { const o = mesh(new THREE.CylinderGeometry(r0, r1, h, 6), m, 0, y, 0); o.rotation.y = 0.4; return o; };
  const core = part(0.066, 0.066, 0.1, 0.3, lit);
  core.castShadow = false;
  const g = group(part(0.1, 0.12, 0.05, 0.025), part(0.035, 0.05, 0.19, 0.14), part(0.1, 0.06, 0.035, 0.24), core, part(0.035, 0.15, 0.075, 0.385), mesh(new THREE.SphereGeometry(0.026, 16, 12), stone, 0, 0.44, 0));
  for (let i = 0; i < 6; i++) { const p = polar(i * 1.0472 + 0.4 - Math.PI / 6 + 0.5236, 0.07); g.add(mesh(box(0.014, 0.1, 0.014, 0.003), stone, p.x, 0.3, p.z)); }
  g.add(halo('#ffa040', 0.95, 0, 0.3, 0, 0.5), bulb('#ffa040', 0.55, 0, 0.3, 0, 2.4));
  return g;
}

/** 4. A table of glass among the stars. Everyone floats on a light in their own colour. */
function stars(v: View): Look3D {
  const scene = new THREE.Scene(), r = dice(33);
  const sky = picture(2048, 1280, (c) => {
    const g = c.createLinearGradient(0, 0, 2048, 1280); g.addColorStop(0, '#070a1f'); g.addColorStop(0.5, '#0d0b2b'); g.addColorStop(1, '#050716'); c.fillStyle = g; c.fillRect(0, 0, 2048, 1280);
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 260; i++) { // the milky way, from corner to corner
      const k = r(-0.1, 1.1), x = k * 2048, y = 1000 - k * 760 + r(-1, 1) * r(0, 330), R = r(60, 260), b = c.createRadialGradient(x, y, 0, x, y, R);
      b.addColorStop(0, ['#4a2a8a', '#1d4f9a', '#8a2f7a', '#2a3aa0', '#0f6a86'][i % 5]); b.addColorStop(1, 'transparent'); c.globalAlpha = r(0.04, 0.13); c.fillStyle = b; c.fillRect(x - R, y - R, 2 * R, 2 * R);
    }
    for (let i = 0; i < 2600; i++) { const near = r() < 0.6, k = r(0, 1), x = near ? k * 2048 : r(0, 2048), y = near ? 1000 - k * 760 + r(-1, 1) * r(0, 260) : r(0, 1280), s = r() ** 5 * 2.6 + 0.5; c.globalAlpha = r(0.25, 1); c.fillStyle = ['#fff', '#cfe0ff', '#ffe6c4', '#e4d0ff'][i % 4]; c.beginPath(); c.arc(x, y, s, 0, 7); c.fill(); }
    for (let i = 0; i < 26; i++) { const x = r(0, 2048), y = r(0, 1280), s = r(9, 26); c.globalAlpha = 0.8; c.strokeStyle = '#dfe9ff'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(x - s, y); c.lineTo(x + s, y); c.moveTo(x, y - s); c.lineTo(x, y + s); c.stroke(); const b = c.createRadialGradient(x, y, 0, x, y, s); b.addColorStop(0, '#fff'); b.addColorStop(0.2, '#8fb2ff'); b.addColorStop(1, 'transparent'); c.globalAlpha = 0.6; c.fillStyle = b; c.fillRect(x - s, y - s, 2 * s, 2 * s); }
  });
  // It hangs straight behind everything, square to the camera.
  const w = v.side * 2.1, h = (v.up + v.down) * 1.1, wide = Math.max(w, h * 1.6), far = mesh(new THREE.PlaneGeometry(wide, wide / 1.6), new THREE.MeshBasicMaterial({ map: sky, color: new THREE.Color(1.5, 1.5, 1.5) }));
  far.castShadow = far.receiveShadow = false;
  far.position.set(0, -9 * v.sin, -9 * v.cos).add(new THREE.Vector3(0, v.cos, -v.sin).multiplyScalar((v.up - v.down) / 2));
  far.rotation.x = -Math.asin(v.sin);
  scene.add(far);

  const chart = (c: K.Pen, R: number, A: number) => {
    c.globalAlpha = A;
    for (const k of [0.985, 0.965, 0.6, 0.585, 0.53, 0.38, 0.365]) circle(c, k * R);
    for (let i = 0; i < 72; i++) { c.save(); c.rotate((i / 72) * Math.PI * 2); c.beginPath(); c.moveTo(0.53 * R, 0); c.lineTo((i % 6 ? 0.555 : 0.585) * R, 0); c.stroke(); c.restore(); }
    for (const t of [0, Math.PI / 6]) { c.save(); c.rotate(t); for (let k = 0; k < 4; k++) { c.beginPath(); for (let i = 0; i < 4; i++) { const a = k * 0.5236 + i * 2.0944; c.lineTo(Math.cos(a) * 0.53 * R, Math.sin(a) * 0.53 * R); } c.globalAlpha = A * 0.7; c.stroke(); } c.restore(); }
    const q = dice(12);
    for (let i = 0; i < 9; i++) { // constellations on the glass
      let a = (i / 9) * 6.283 + 0.2, d = q(0.68, 0.88);
      c.globalAlpha = A * 0.55; c.beginPath();
      const dots: number[][] = [];
      for (let k = 0; k < 4; k++) { dots.push([Math.cos(a) * d * R, Math.sin(a) * d * R]); c.lineTo(dots[k][0], dots[k][1]); a += q(0.08, 0.16); d = Math.min(0.92, Math.max(0.65, d + q(-0.13, 0.13))); }
      c.stroke();
      c.globalAlpha = A; c.fillStyle = c.strokeStyle;
      for (const [x, y] of dots) { c.beginPath(); c.arc(x, y, R * 0.008, 0, 7); c.fill(); }
    }
  };
  const drawn = picture(2048, 2048, (c) => { c.translate(1024, 1024); c.strokeStyle = '#ffdf9e'; c.lineWidth = 13; c.filter = 'blur(9px)'; chart(c, 1000, 0.22); c.filter = 'none'; c.lineWidth = 3; chart(c, 1000, 0.95); });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#2a3f8f', roughness: 0.12, metalness: 0.2, clearcoat: 1, transparent: true, opacity: 0.62, envMapIntensity: 2.4 });
  const plate = mesh(arcGeoOf(0.6, 1, 0.05), glass), well = disc(0.6, new THREE.MeshStandardMaterial({ color: '#0b1030', roughness: 0.25, transparent: true, opacity: 0.72 }), -0.004, 0.02);
  const etched = disc(1.024, new THREE.MeshBasicMaterial({ map: drawn, color: new THREE.Color(1.7, 1.6, 1.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 0.003, 0.0005);
  etched.castShadow = etched.receiveShadow = false;
  scene.add(plate, well, etched);
  for (const [R, t, c, p] of [[1.004, 0.0075, '#8fb6ff', 2.6], [0.6, 0.0055, '#ffd27e', 2.6]] as const) { const o = mesh(new THREE.TorusGeometry(R, t, 12, 200), glow(c, p), 0, -0.012, 0); o.rotation.x = Math.PI / 2; o.castShadow = false; scene.add(o); }
  scene.add(halo('#5b7cff', 3.6, 0, -0.12, 0, 0.32, true), halo('#ffcf87', 1.5, 0, 0.0, 0, 0.16, true), halo('#4b5fe0', 3.4, 0, -0.35, 0, 0.16));

  // drifting rocks and dust
  const rock = mat('#4a4668', 0.9, { flatShading: true });
  for (let i = 0; i < 54; i++) { const a = r(0, 6.283), d = r(1.25, 2.5), s = r() ** 3 * 0.085 + 0.012, g = new THREE.IcosahedronGeometry(s, 1), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const m = 1 + 0.25 * Math.sin(p.getX(k) * 91 + i) * Math.cos(p.getZ(k) * 73 + i); p.setXYZ(k, p.getX(k) * m, p.getY(k) * m * 0.8, p.getZ(k) * m); } g.computeVertexNormals(); const o = mesh(g, rock, Math.cos(a) * d, r(-0.5, 0.25), Math.sin(a) * d); o.rotation.set(r(0, 6), r(0, 6), 0); scene.add(o); }

  const flame = picture(512, 512, (c) => { // soft light, rising
    const q = dice(41);
    c.globalCompositeOperation = 'lighter'; c.strokeStyle = '#fff'; c.lineCap = 'round';
    for (const [n, wide, blur, a] of [[46, 46, 20, 0.1], [90, 12, 7, 0.1], [70, 2.5, 1.5, 0.16]]) {
      c.filter = `blur(${blur}px)`;
      for (let i = 0; i < n; i++) { const k = q(-1, 1), x = 256 + k * 175, y = 420 - k * k * 40, H = q(150, 390) * (1 - Math.abs(k) * 0.75), lean = k * 24; c.globalAlpha = q(0.3, 1) * a; c.lineWidth = q(0.4, 1) * wide; c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + lean + q(-26, 26), y - H * 0.35, x - lean + q(-34, 34), y - H * 0.7, x - lean * 1.6 + q(-20, 20), y - H); c.stroke(); }
    }
    c.filter = 'none'; c.globalAlpha = 1; c.globalCompositeOperation = 'destination-in';
    const g = c.createLinearGradient(0, 0, 0, 512); g.addColorStop(0.04, 'transparent'); g.addColorStop(0.7, '#fff'); g.addColorStop(0.96, 'transparent'); c.fillStyle = g; c.fillRect(0, 0, 512, 512);
  });
  for (const s of v.seats) {
    const level = LEVEL[s.light], c = new THREE.Color(s.colour), dir = Math.atan2(s.z, s.x), p = polar(dir, 1.3);
    const pad = group();
    pad.position.set(p.x, -0.16, p.z);
    for (const [R, t, k] of [[0.42, 0.012, 1], [0.34, 0.005, 0.7]]) { const o = mesh(new THREE.TorusGeometry(R, t, 12, 120), glow(c, 0.25 + 2.6 * level * k)); o.rotation.x = Math.PI / 2; o.castShadow = false; pad.add(o); }
    pad.add(halo(c, 1.35, 0, 0.01, 0, 0.08 + 0.7 * level, true));
    if (level) {
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: flame, color: c.clone().multiplyScalar(1.5 * level), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      f.scale.set(1.75, 1.35, 1); f.position.set(0, p.z > 0.4 ? 0.2 : 0.45, 0); f.renderOrder = 6;
      pad.add(f, halo(c, 2.1, 0, 0.25, 0, 0.3 * level), bulb(c, 0.8 * level, 0, 0.35, 0, 2.2));
    }
    scene.add(pad);
  }
  scene.add(...things(v.seats, 1.08, '#e6ecff', 0.04, 0.12));
  return { scene, sun: { from: [-0.4, 0.8, -0.35], colour: '#cdd9ff', power: 1.5, soft: 0.12 }, sky: { colour: '#7f8fe6', power: 1.1 }, shine: 0.35, exposure: 1, vignette: 0.45 };
}
const arcGeoOf = (r0: number, r1: number, h: number) => K.arcGeo(r0, r1, 0, Math.PI * 2, h, 0.01);
