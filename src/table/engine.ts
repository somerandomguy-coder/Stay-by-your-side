// Takes one good photo of a 3D table and lets go of the graphics card. The light is moved a little for
// each of many quick exposures, and their average has soft shadows and smooth edges, like a real photo.
// Nothing runs afterwards, so a pretty table costs nothing while you study.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Light } from '../room/TableScene';

export interface Seat { x: number; z: number; light: Light; colour: string } // on the table top; its radius is 1
/** Where the table is in the picture, in pixels. The camera is tilted so a round table fills rx by ry. */
export interface Shot { w: number; h: number; dpr: number; cx: number; cy: number; rx: number; ry: number; seats: Seat[] }
/** How far you can see from the middle of the table, in table radiuses, and the camera's tilt. */
export interface View { side: number; up: number; down: number; sin: number; cos: number; seats: Seat[] }
export interface Look3D {
  scene: THREE.Scene;
  sun: { from: [number, number, number]; colour: THREE.ColorRepresentation; power: number; soft: number };
  sky: { colour: THREE.ColorRepresentation; power: number };
  shine: number; // reflections of a soft room
  exposure: number;
  vignette: number;
}

const SHOTS = 28, ENOUGH = 8, LIMIT_MS = 4000; // a slow graphics card takes fewer exposures: a little grainier, never a long wait

export function photograph(shot: Shot, build: (v: View) => Look3D): ImageBitmap {
  const sin = Math.min(0.96, Math.max(0.3, shot.ry / shot.rx)), cos = Math.sqrt(1 - sin * sin);
  const { rx } = shot;
  const view: View = { side: Math.max(shot.cx, shot.w - shot.cx) / rx, up: shot.cy / rx, down: (shot.h - shot.cy) / rx, sin, cos, seats: shot.seats };
  const scale = Math.min(shot.dpr, 2, Math.sqrt(3_200_000 / (shot.w * shot.h)));
  const W = Math.round(shot.w * scale), H = Math.round(shot.h * scale);

  const gl = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(W, H), antialias: false, failIfMajorPerformanceCaveat: true }); // no graphics card: refuse, and the drawn table stays
  const trash: { dispose(): void }[] = [];
  try {
    gl.setPixelRatio(1);
    gl.setSize(W, H, false);
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.toneMapping = THREE.ACESFilmicToneMapping;

    const look = build(view);
    const { scene } = look;
    trash.push({ dispose: () => empty(scene) });
    gl.toneMappingExposure = look.exposure;
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.03);
    trash.push(pmrem, env);
    scene.environment = env.texture;
    scene.environmentIntensity = look.shine;

    const cam = new THREE.OrthographicCamera(-shot.cx / rx, (shot.w - shot.cx) / rx, shot.cy / rx, -(shot.h - shot.cy) / rx, 0.1, 60);
    cam.position.set(0, 25 * sin, 25 * cos);
    cam.lookAt(0, 0, 0);

    const reach = 3.2;
    const lamp = (size: number, colour: THREE.ColorRepresentation, power: number) => {
      const l = new THREE.DirectionalLight(colour, power);
      l.castShadow = true;
      l.shadow.mapSize.set(size, size);
      Object.assign(l.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: 24 });
      l.shadow.bias = -0.0006;
      l.shadow.normalBias = 0.012;
      scene.add(l, l.target);
      return l;
    };
    const sun = lamp(2048, look.sun.colour, look.sun.power), sky = lamp(1024, look.sky.colour, look.sky.power);
    const from = new THREE.Vector3(...look.sun.from).normalize();

    const target = () => { const t = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }); trash.push(t); return t; };
    const one = target(), sum = target();
    const add = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { t: { value: one.texture } }, vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false,
      transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      fragmentShader: 'uniform sampler2D t; varying vec2 v; void main() { gl_FragColor = vec4(min(texture2D(t, v).rgb, vec3(12.0)), 1.0); }',
    }));
    const print = new THREE.ShaderMaterial({
      uniforms: { t: { value: sum.texture }, k: { value: 1 / SHOTS }, dark: { value: look.vignette } }, vertexShader: VERT, depthTest: false, depthWrite: false,
      fragmentShader: `uniform sampler2D t; uniform float dark, k; varying vec2 v;
        void main() {
          vec2 d = v - 0.5;
          gl_FragColor = vec4(texture2D(t, v).rgb * k * (1.0 - dark * smoothstep(0.1, 0.75, dot(d, d) * 1.7)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
        }`,
    }), develop = new FullScreenQuad(print);
    trash.push(add, add.material, develop, print);

    gl.autoClear = false;
    gl.setRenderTarget(sum);
    gl.setClearColor(0, 1);
    gl.clear();
    const started = performance.now(), pixel = new Uint16Array(4);
    for (let i = 0; i < SHOTS; i++) {
      const a = halton(i + 1, 2), b = halton(i + 1, 3), c = halton(i + 1, 5), d = halton(i + 1, 7);
      cam.setViewOffset(W, H, a - 0.5, b - 0.5, W, H);
      sun.position.copy(from).add(new THREE.Vector3((c - 0.5) * look.sun.soft, 0, (d - 0.5) * look.sun.soft)).multiplyScalar(9);
      const r = Math.sqrt(a * 0.92), turn = b * Math.PI * 2;
      sky.position.set(r * Math.cos(turn), Math.sqrt(1 - r * r), r * Math.sin(turn)).multiplyScalar(9);
      gl.setRenderTarget(one);
      gl.setClearColor(0, 1);
      gl.clear();
      gl.render(scene, cam);
      gl.setRenderTarget(sum);
      add.render(gl);
      if (i % 4 !== 3) continue;
      gl.readRenderTargetPixels(sum, 0, 0, 1, 1, pixel); // waits for the graphics card, so the clock is honest
      print.uniforms.k.value = 1 / (i + 1);
      if (i + 1 >= ENOUGH && performance.now() - started > LIMIT_MS) break;
    }
    if (gl.getContext().isContextLost()) throw new Error('The graphics card was taken away');
    gl.setRenderTarget(null);
    develop.render(gl);
    return (gl.domElement as unknown as OffscreenCanvas).transferToImageBitmap();
  } finally {
    for (const x of trash) x.dispose();
    gl.dispose();
    gl.forceContextLoss();
  }
}

const VERT = 'varying vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

function halton(i: number, base: number) {
  let f = 1, r = 0;
  while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
  return r;
}

function empty(scene: THREE.Scene) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of m.material ? [m.material].flat() : []) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}
