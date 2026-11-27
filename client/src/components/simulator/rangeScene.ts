import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { RenderPerformanceSample, RenderQuality } from "../../utils/monitoring";
import {
  applyTurfTextures,
  createGroundMaterial,
  fairwayHalfWidth,
  TURF_DETAIL_SCALE,
  type TurfUniforms,
} from "../../utils/proceduralTextures";
import { createRangeTrees, type RangeTrees, type TreePlacement } from "./rangeTrees";
import { createRangeGrass, type RangeGrass } from "./rangeGrass";

/**
 * Shared driving-range environment used by the simulator and the shaft
 * compare view. World units are metres: +X right, +Y up, -Z down range.
 */

export const YARD_IN_METERS = 0.9144;
export const SIGNAL_ORANGE = 0xf2622e;

const GREEN_DISTANCE = 215;
const GREEN_RADIUS = 13;
const FOG_COLOR = 0xb9c6d6;
const ASSET_BASE = "/sim-assets";
// Sun of the sky photograph: 50 degrees up, behind the golfer's left shoulder
const SUN_ELEVATION = THREE.MathUtils.degToRad(50);
const SUN_HEADING = new THREE.Vector2(-0.66, 0.75).normalize();
// The photograph's own sun sits at atan2(z, x) = 30 degrees
const SKY_ROTATION = THREE.MathUtils.degToRad(30) - Math.atan2(SUN_HEADING.y, SUN_HEADING.x);
const CAMERA_FOV = 45;

export type CameraPreset = "tee" | "side" | "top" | "overview";

export interface ShotFrame {
  /** Carry in metres */
  carry: number;
  /** Apex height in metres */
  apex: number;
  /** Lateral offset at landing in metres (+ = right) */
  offline: number;
}

export interface CameraView {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

export interface Tracer {
  group: THREE.Group;
  segmentCount: number;
  /** Show the first `segments` segments of the path. */
  setProgress: (segments: number) => void;
  dispose: () => void;
}

export interface TracerOptions {
  coreColor?: number;
  edgeColor?: number;
  coreWidth?: number;
  edgeWidth?: number;
  groundShadow?: boolean;
}

export interface RangeLabel {
  sprite: THREE.Sprite;
  dispose: () => void;
}

export interface RangeScene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  setUnit: (isMetric: boolean) => void;
  addFrameListener: (listener: (dt: number, now: number) => void) => () => void;
  setFollow: (follow: ((dt: number) => void) | null) => void;
  flyTo: (view: CameraView, durationMs?: number) => void;
  presetView: (preset: CameraPreset, frame?: ShotFrame) => CameraView;
  /** Move to a named preset and report it through `onViewChange`. */
  setView: (preset: CameraPreset, frame?: ShotFrame, durationMs?: number) => void;
  createTracer: (points: THREE.Vector3[], options?: TracerOptions) => Tracer;
  createDashedPath: (points: THREE.Vector3[]) => Tracer;
  createLabel: (caption: string, value: string, accent?: number) => RangeLabel;
  /** Resolves when the sky, turf textures and trees are in place. */
  ready: Promise<void>;
  /** Shallow depth of field focused at a distance in metres; null turns it off. */
  setCloseUp: (focusDistance: number | null) => void;
  /** Short spray of turf or sand at a point on the ground. */
  burst: (origin: THREE.Vector3, direction: THREE.Vector3, strength: number) => void;
  /** Wind as seen by grass and flag, metres per second along +X and -Z. */
  setWind: (x: number, z: number) => void;
  dispose: () => void;
}

interface RangeSceneOptions {
  quality: RenderQuality;
  source: RenderPerformanceSample["source"];
  isMetric: boolean;
  onPerformanceSample?: (sample: RenderPerformanceSample) => void;
  onViewChange?: (preset: CameraPreset) => void;
  onReady?: () => void;
}

const QUALITY = {
  safe: {
    pixelRatioCap: 1.25, shadowMapSize: 0, trees: 420, detailedTrees: 0,
    groundSegments: 90, grassNear: 0, grassFar: 0, depthOfField: false,
  },
  balanced: {
    pixelRatioCap: 1.75, shadowMapSize: 2048, trees: 720, detailedTrees: 70,
    groundSegments: 140, grassNear: 70000, grassFar: 50000, depthOfField: false,
  },
  ultra: {
    pixelRatioCap: 2, shadowMapSize: 4096, trees: 1000, detailedTrees: 110,
    groundSegments: 180, grassNear: 150000, grassFar: 110000, depthOfField: true,
  },
} as const;

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Flat through the playing corridor, rising into mounds at the edges. */
export function terrainHeight(x: number, z: number) {
  const d = -z;
  const side = smoothstep(48, 160, Math.abs(x));
  const far = smoothstep(340, 540, d);
  const back = smoothstep(22, 90, -d);
  const edge = Math.max(side, far, back);
  if (edge <= 0) return 0;
  const roll = 0.5 + 0.5 * Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.017 - 0.6);
  const swell = Math.sin(x * 0.007 - z * 0.011);
  return edge * (3.5 + 7 * roll + 3 * swell) + far * side * 6;
}

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function disposeObject(root: THREE.Object3D) {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    (Array.isArray(material) ? material : [material]).forEach((mat) => {
      const map = (mat as { map?: THREE.Texture | null }).map;
      if (map) map.dispose();
      mat.dispose();
    });
  });
}

function createTreePlacements(count: number): TreePlacement[] {
  const random = seededRandom(20261118);
  const placements: TreePlacement[] = [];
  for (let i = 0; i < count; i++) {
    const zone = random();
    let x: number;
    let z: number;
    if (zone < 0.62) {
      // Tree lines down both sides
      const side = random() < 0.5 ? -1 : 1;
      x = side * (56 + Math.pow(random(), 1.6) * 190);
      z = 70 - random() * 640;
    } else if (zone < 0.9) {
      // Backdrop behind the far end
      x = (random() - 0.5) * 620;
      z = -(448 + Math.pow(random(), 1.3) * 240);
    } else {
      // Behind the tee, visible from the side and overview cameras
      const side = random() < 0.5 ? -1 : 1;
      x = side * (18 + random() * 200);
      z = 42 + random() * 110;
    }
    placements.push({ x, y: terrainHeight(x, z), z, seed: random() });
  }
  return placements;
}

function createGround(segments: number) {
  const width = 1700;
  const depth = 1500;
  const geometry = new THREE.PlaneGeometry(
    width,
    depth,
    segments,
    Math.round((segments * depth) / width)
  );
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -470);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    position.setY(i, terrainHeight(position.getX(i), position.getZ(i)));
  }
  geometry.computeVertexNormals();
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) * TURF_DETAIL_SCALE, position.getZ(i) * TURF_DETAIL_SCALE);
  }
  const material = createGroundMaterial({
    greenX: 0,
    greenZ: -GREEN_DISTANCE,
    greenRadius: GREEN_RADIUS,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return { mesh, material };
}

function createTeeArea() {
  const group = new THREE.Group();
  const peg = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0085, 0.0035, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: 0xf4f2ea, roughness: 0.6 })
  );
  peg.position.set(0, 0.021, 0);
  peg.castShadow = true;
  group.add(peg);

  const markerMat = new THREE.MeshStandardMaterial({ color: 0xf4f2ea, roughness: 0.55 });
  const markerGeo = new THREE.BoxGeometry(0.34, 0.16, 0.2);
  [-3.2, 3.2].forEach((x) => {
    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.set(x, 0.08, -0.6);
    marker.castShadow = true;
    group.add(marker);
  });
  return group;
}

function createFlag() {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.07, 4.4, 8),
    new THREE.MeshStandardMaterial({ color: 0xf6f4ec, roughness: 0.5 })
  );
  pole.position.y = 2.2;
  pole.castShadow = true;
  group.add(pole);

  const flagShape = new THREE.Shape();
  flagShape.moveTo(0, 0);
  flagShape.lineTo(1.9, -0.55);
  flagShape.lineTo(0, -1.1);
  flagShape.closePath();
  const flag = new THREE.Mesh(
    new THREE.ShapeGeometry(flagShape),
    new THREE.MeshStandardMaterial({
      color: SIGNAL_ORANGE,
      roughness: 0.7,
      side: THREE.DoubleSide,
    })
  );
  flag.position.set(0.07, 4.36, 0);
  flag.rotation.y = -0.5;
  flag.castShadow = true;
  flag.name = "flag-cloth";
  group.add(flag);

  const cup = new THREE.Mesh(
    new THREE.CircleGeometry(0.2, 20),
    new THREE.MeshBasicMaterial({ color: 0x0c120e })
  );
  cup.rotation.x = -Math.PI / 2;
  cup.position.y = 0.02;
  group.add(cup);

  group.position.set(0, 0, -GREEN_DISTANCE);
  return group;
}

function createMarkerBoards(isMetric: boolean) {
  const group = new THREE.Group();
  const unit = isMetric ? 1 : YARD_IN_METERS;
  const unitLabel = isMetric ? "m" : "yd";
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2c3330, roughness: 0.9 });

  for (let value = 50; value <= 350; value += 50) {
    const d = value * unit;
    const canvas = document.createElement("canvas");
    canvas.width = 384;
    canvas.height = 192;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#f7f6f1";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#14181a";
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    ctx.fillStyle = "#14181a";
    ctx.textBaseline = "alphabetic";
    ctx.font = "700 132px 'Pretendard Variable', Pretendard, system-ui, sans-serif";
    const numberWidth = ctx.measureText(String(value)).width;
    ctx.font = "600 52px 'Pretendard Variable', Pretendard, system-ui, sans-serif";
    const unitWidth = ctx.measureText(unitLabel).width;
    const startX = (canvas.width - numberWidth - unitWidth - 10) / 2;
    ctx.font = "700 132px 'Pretendard Variable', Pretendard, system-ui, sans-serif";
    ctx.fillText(String(value), startX, 142);
    ctx.font = "600 52px 'Pretendard Variable', Pretendard, system-ui, sans-serif";
    ctx.fillText(unitLabel, startX + numberWidth + 10, 142);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;

    // Boards grow with distance so far markers stay readable from the tee
    const boardWidth = 2.6 + d * 0.021;
    const boardHeight = boardWidth * 0.5;
    const board = new THREE.Group();
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(boardWidth, boardHeight),
      new THREE.MeshStandardMaterial({ map: texture, roughness: 0.75 })
    );
    face.position.y = 0.55 + boardHeight / 2;
    face.castShadow = true;
    board.add(face);
    const backing = new THREE.Mesh(
      new THREE.PlaneGeometry(boardWidth, boardHeight),
      postMat
    );
    backing.position.set(0, face.position.y, -0.02);
    backing.rotation.y = Math.PI;
    board.add(backing);
    [-0.36, 0.36].forEach((offset) => {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(boardWidth * 0.035, 0.6, boardWidth * 0.035),
        postMat
      );
      post.position.set(offset * boardWidth, 0.3, -0.03);
      board.add(post);
    });

    const x = -(fairwayHalfWidth(d) + 5 + boardWidth * 0.5);
    board.position.set(x, 0, -d);
    board.lookAt(0, 0, 14);
    group.add(board);
  }
  return group;
}

export function createRangeScene(
  container: HTMLElement,
  options: RangeSceneOptions
): RangeScene {
  const config = QUALITY[options.quality];
  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);

  // Throws when WebGL is unavailable; callers show the fallback panel.
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, config.pixelRatioCap));
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.62;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = config.shadowMapSize > 0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(FOG_COLOR, 140, 1250);

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.1, 4000);

  // --- Sky and image-based lighting -------------------------------------
  // A computed sky lights the scene until the photographed sky has loaded.
  const sunDirection = new THREE.Vector3(
    Math.cos(SUN_ELEVATION) * SUN_HEADING.x,
    Math.sin(SUN_ELEVATION),
    Math.cos(SUN_ELEVATION) * SUN_HEADING.y
  );
  const sky = new Sky();
  sky.scale.setScalar(10000);
  const skyUniforms = sky.material.uniforms;
  skyUniforms.turbidity.value = 3.2;
  skyUniforms.rayleigh.value = 1.4;
  skyUniforms.mieCoefficient.value = 0.004;
  skyUniforms.mieDirectionalG.value = 0.82;
  skyUniforms.sunPosition.value.copy(sunDirection);
  (sky.material as THREE.ShaderMaterial).fog = false;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(sky);
  let envTarget: THREE.WebGLRenderTarget | null = pmrem.fromScene(envScene);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.5;
  scene.add(sky);

  const sunColor = new THREE.Color(0xfff1dc);
  const sunIntensity = 3.4;
  const sun = new THREE.DirectionalLight(sunColor, sunIntensity);
  const shadowFocus = new THREE.Vector3(0, 0, -60);
  const shadowExtent = options.quality === "ultra" ? 150 : 120;
  sun.position.copy(sunDirection).multiplyScalar(420).add(shadowFocus);
  sun.target.position.copy(shadowFocus);
  scene.add(sun.target);
  if (config.shadowMapSize > 0) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(config.shadowMapSize, config.shadowMapSize);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 900;
    sun.shadow.camera.left = -shadowExtent;
    sun.shadow.camera.right = shadowExtent;
    sun.shadow.camera.top = shadowExtent;
    sun.shadow.camera.bottom = -shadowExtent;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.35;
    sun.shadow.radius = 2.5;
  }
  scene.add(sun);

  // --- Range ---------------------------------------------------------------
  const ground = createGround(config.groundSegments);
  scene.add(ground.mesh);
  scene.add(createTeeArea());
  const flag = createFlag();
  scene.add(flag);
  const flagCloth = flag.getObjectByName("flag-cloth");

  const turfUniforms = ground.material.userData.turfUniforms as TurfUniforms;
  // A dense ring right under the camera and a sparser, wider-bladed one beyond it
  const grassLayers: RangeGrass[] = [];
  if (config.grassNear > 0) {
    grassLayers.push(
      createRangeGrass(config.grassNear, 5.5, turfUniforms, scene.fog as THREE.Fog, 1),
      createRangeGrass(config.grassFar, 20, turfUniforms, scene.fog as THREE.Fog, 2.4)
    );
    grassLayers.forEach((layer) => scene.add(layer.mesh));
  }
  let trees: RangeTrees | null = null;

  let markers = createMarkerBoards(options.isMetric);
  scene.add(markers);
  const applyMarkSpacing = (isMetric: boolean) => {
    const spacing = 50 * (isMetric ? 1 : YARD_IN_METERS);
    turfUniforms.uMarkSpacing.value = spacing;
    turfUniforms.uMarkMax.value = spacing * 7;
  };
  applyMarkSpacing(options.isMetric);

  const setUnit = (isMetric: boolean) => {
    scene.remove(markers);
    disposeObject(markers);
    markers = createMarkerBoards(isMetric);
    scene.add(markers);
    applyMarkSpacing(isMetric);
  };

  // --- Downloaded assets ------------------------------------------------------
  let disposed = false;
  const loadedTextures: THREE.Texture[] = [];
  const textureLoader = new THREE.TextureLoader();
  const loadTexture = (file: string, srgb: boolean) =>
    textureLoader.loadAsync(`${ASSET_BASE}/${file}`).then((texture) => {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      loadedTextures.push(texture);
      return texture;
    });

  const loadSky = async () => {
    const [hdr, backdrop] = await Promise.all([
      new HDRLoader().loadAsync(`${ASSET_BASE}/sky_1k.hdr`),
      textureLoader.loadAsync(`${ASSET_BASE}/sky_4k.jpg`),
    ]);
    if (disposed) {
      hdr.dispose();
      backdrop.dispose();
      return;
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const nextEnv = pmrem.fromEquirectangular(hdr);
    hdr.dispose();
    envTarget?.dispose();
    envTarget = nextEnv;
    scene.environment = nextEnv.texture;
    scene.environmentRotation.set(0, SKY_ROTATION, 0);
    scene.environmentIntensity = 0.9;

    backdrop.mapping = THREE.EquirectangularReflectionMapping;
    backdrop.colorSpace = THREE.SRGBColorSpace;
    loadedTextures.push(backdrop);
    scene.background = backdrop;
    scene.backgroundRotation.set(0, SKY_ROTATION, 0);
    scene.backgroundIntensity = 1.35;
    scene.remove(sky);
    sky.geometry.dispose();
    sky.material.dispose();
  };

  const loadTurf = async () => {
    const [albedo, normal, roughness] = await Promise.all([
      loadTexture("turf_diff.jpg", true),
      loadTexture("turf_nor_gl.jpg", false),
      loadTexture("turf_rough.jpg", false),
    ]);
    if (disposed) return;
    applyTurfTextures(ground.material, { albedo, normal, roughness });
  };

  const loadTrees = async () => {
    const built = await createRangeTrees({
      renderer,
      placements: createTreePlacements(config.trees),
      detailedCount: config.detailedTrees,
      castShadow: config.shadowMapSize > 0,
      sunDirection,
      sunColor,
      sunIntensity,
      environment: scene.environment,
      environmentIntensity: scene.environmentIntensity,
    });
    if (disposed) {
      built.dispose();
      return;
    }
    trees = built;
    scene.add(built.group);
  };

  const ready = (async () => {
    // Trees are lit by the sky, so the sky goes first
    const results = await Promise.allSettled([loadSky(), loadTurf()]);
    results.forEach((result) => {
      if (result.status === "rejected") console.error("Range asset failed to load", result.reason);
    });
    try {
      await loadTrees();
    } catch (error) {
      console.error("Range trees failed to build", error);
    }
    pmrem.dispose();
    if (disposed) return;
    renderer.domElement.style.opacity = "1";
    options.onReady?.();
  })();
  renderer.domElement.style.opacity = "0";
  renderer.domElement.style.transition = "opacity 500ms ease";

  // --- Turf and sand spray ---------------------------------------------------
  const SPRAY_COUNT = 90;
  const sprayPositions = new Float32Array(SPRAY_COUNT * 3);
  const sprayVelocity = new Float32Array(SPRAY_COUNT * 3);
  const sprayGeometry = new THREE.BufferGeometry();
  sprayGeometry.setAttribute("position", new THREE.BufferAttribute(sprayPositions, 3));
  const sprayDot = document.createElement("canvas");
  sprayDot.width = 32;
  sprayDot.height = 32;
  const sprayCtx = sprayDot.getContext("2d")!;
  const sprayFill = sprayCtx.createRadialGradient(16, 16, 2, 16, 16, 15);
  sprayFill.addColorStop(0, "rgba(255,255,255,1)");
  sprayFill.addColorStop(0.7, "rgba(255,255,255,0.9)");
  sprayFill.addColorStop(1, "rgba(255,255,255,0)");
  sprayCtx.fillStyle = sprayFill;
  sprayCtx.fillRect(0, 0, 32, 32);
  const sprayTexture = new THREE.CanvasTexture(sprayDot);
  const sprayMaterial = new THREE.PointsMaterial({
    color: 0x55703a,
    map: sprayTexture,
    alphaTest: 0.2,
    size: 0.006,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const spray = new THREE.Points(sprayGeometry, sprayMaterial);
  spray.frustumCulled = false;
  spray.visible = false;
  scene.add(spray);
  let sprayLife = 0;

  const burst = (origin: THREE.Vector3, direction: THREE.Vector3, strength: number) => {
    const random = seededRandom(Math.floor(performance.now()));
    for (let i = 0; i < SPRAY_COUNT; i++) {
      sprayPositions[i * 3] = origin.x + (random() - 0.5) * 0.06;
      sprayPositions[i * 3 + 1] = Math.max(origin.y, 0.01) + random() * 0.03;
      sprayPositions[i * 3 + 2] = origin.z + (random() - 0.5) * 0.06;
      const speed = strength * (0.35 + random() * 0.9);
      sprayVelocity[i * 3] = direction.x * speed * 0.6 + (random() - 0.5) * strength * 0.7;
      sprayVelocity[i * 3 + 1] = strength * (0.5 + random() * 1.1);
      sprayVelocity[i * 3 + 2] = direction.z * speed * 0.6 + (random() - 0.5) * strength * 0.7;
    }
    sprayMaterial.size = 0.004 + strength * 0.0035;
    sprayGeometry.attributes.position.needsUpdate = true;
    sprayLife = 1;
    spray.visible = true;
  };

  const updateSpray = (dt: number) => {
    if (sprayLife <= 0) return;
    sprayLife -= dt / 1.3;
    for (let i = 0; i < SPRAY_COUNT; i++) {
      sprayVelocity[i * 3 + 1] -= 9.81 * dt;
      sprayPositions[i * 3] += sprayVelocity[i * 3] * dt;
      sprayPositions[i * 3 + 1] = Math.max(0.01, sprayPositions[i * 3 + 1] + sprayVelocity[i * 3 + 1] * dt);
      sprayPositions[i * 3 + 2] += sprayVelocity[i * 3 + 2] * dt;
    }
    sprayGeometry.attributes.position.needsUpdate = true;
    sprayMaterial.opacity = Math.max(0, Math.min(1, sprayLife * 1.6));
    if (sprayLife <= 0) spray.visible = false;
  };

  // --- Depth of field for close-ups (highest quality tier only) ---------------
  let composer: EffectComposer | null = null;
  let bokeh: BokehPass | null = null;
  let closeUpFocus: number | null = null;
  let closeUpAmount = 0;
  if (config.depthOfField) {
    const pixelRatio = renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(width * pixelRatio, height * pixelRatio, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(scene, camera));
    bokeh = new BokehPass(scene, camera, { focus: 6, aperture: 0.0006, maxblur: 0.006 });
    // The pass draws depth with one material for everything, which ignores the
    // blade shader and would stack every blade at the origin. Skip the grass.
    const renderBokeh = bokeh.render.bind(bokeh);
    bokeh.render = (...args: Parameters<BokehPass["render"]>) => {
      grassLayers.forEach((layer) => (layer.mesh.userData.wasVisible = layer.mesh.visible));
      grassLayers.forEach((layer) => (layer.mesh.visible = false));
      renderBokeh(...args);
      grassLayers.forEach((layer) => (layer.mesh.visible = layer.mesh.userData.wasVisible));
    };
    composer.addPass(bokeh);
    composer.addPass(new OutputPass());
  }

  const setWind = (x: number, z: number) => {
    const speed = Math.hypot(x, z);
    grassLayers.forEach((layer) =>
      layer.setWind(
        speed > 0.01 ? (x / speed) * Math.min(speed / 9, 1) : 0.12,
        speed > 0.01 ? (z / speed) * Math.min(speed / 9, 1) : 0.05
      )
    );
    if (flagCloth) {
      flagCloth.rotation.y = speed > 0.3 ? Math.atan2(-z, x) : -0.5;
      flagCloth.userData.wind = speed;
    }
  };

  // --- Camera rig ----------------------------------------------------------
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // Allow a slight upward tilt so the camera can track a climbing ball
  controls.maxPolarAngle = Math.PI * 0.6;
  controls.minDistance = 0.5;
  controls.maxDistance = 760;
  controls.zoomSpeed = 0.7;

  const presetView = (preset: CameraPreset, frame?: ShotFrame): CameraView => {
    const carry = Math.max(frame?.carry ?? 200, 60);
    const apex = Math.max(frame?.apex ?? 25, 8);
    const offline = frame?.offline ?? 0;
    const mid = new THREE.Vector3(offline * 0.5, apex * 0.35, -carry * 0.5);
    // Narrow (portrait) canvases need more distance to keep the shot in frame
    const portrait = camera.aspect < 1;
    const fit = Math.max(1, 1.25 / Math.max(camera.aspect, 0.4));
    switch (preset) {
      case "side":
        // High enough to see over the tree line
        return {
          position: mid
            .clone()
            .add(new THREE.Vector3(-carry * 0.84 * fit, carry * 0.2 + apex * 0.3 + 6, carry * 0.06)),
          target: mid,
        };
      case "top":
        return {
          position: new THREE.Vector3(mid.x, carry * (portrait ? 1.5 : 1.42), mid.z + 0.5),
          target: new THREE.Vector3(mid.x, 0, mid.z),
        };
      case "overview":
        if (portrait) {
          // Tall canvases: look down range so the flight runs up the screen
          return {
            position: mid
              .clone()
              .add(new THREE.Vector3(-carry * 0.3, carry * 0.34 + 10, carry * 1.02)),
            target: mid.clone().setY(apex * 0.2),
          };
        }
        return {
          position: mid
            .clone()
            .add(new THREE.Vector3(-carry * 0.6 * fit, carry * 0.26 * fit + 10, carry * 0.8 * fit)),
          target: mid.clone().setY(apex * 0.22),
        };
      case "tee":
      default:
        return {
          position: new THREE.Vector3(0.9, 2.15, 7.6),
          target: new THREE.Vector3(0, 3.2, -70),
        };
    }
  };

  const initial = presetView("tee");
  camera.position.copy(initial.position);
  controls.target.copy(initial.target);
  controls.update();

  let follow: ((dt: number) => void) | null = null;
  let tween: {
    fromPosition: THREE.Vector3;
    fromTarget: THREE.Vector3;
    to: CameraView;
    startedAt: number;
    duration: number;
  } | null = null;

  const flyTo = (view: CameraView, durationMs = 1100) => {
    if (durationMs <= 0) {
      tween = null;
      camera.position.copy(view.position);
      controls.target.copy(view.target);
      return;
    }
    tween = {
      fromPosition: camera.position.clone(),
      fromTarget: controls.target.clone(),
      to: { position: view.position.clone(), target: view.target.clone() },
      startedAt: performance.now(),
      duration: durationMs,
    };
  };

  const handleUserStart = () => {
    tween = null;
    follow = null;
  };
  controls.addEventListener("start", handleUserStart);

  // --- Screen-space labels -------------------------------------------------
  const labels = new Set<{ sprite: THREE.Sprite; widthPx: number; heightPx: number }>();
  const labelScaleFactor = 2 * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));

  const createLabel = (caption: string, value: string, accent = 0xffffff): RangeLabel => {
    const scale = 2;
    const font = "'Pretendard Variable', Pretendard, system-ui, -apple-system, sans-serif";
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const captionFont = `500 ${11 * scale}px ${font}`;
    const valueFont = `700 ${15 * scale}px ${font}`;
    ctx.font = captionFont;
    const captionWidth = ctx.measureText(caption).width;
    ctx.font = valueFont;
    const valueWidth = ctx.measureText(value).width;
    const padX = 9 * scale;
    const gap = 7 * scale;
    const w = Math.ceil(captionWidth + valueWidth + gap + padX * 2 + 4 * scale);
    const h = 26 * scale;
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = "rgba(20, 24, 26, 0.9)";
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 4 * scale);
    ctx.fill();
    ctx.fillStyle = `#${accent.toString(16).padStart(6, "0")}`;
    ctx.fillRect(0, 0, 3 * scale, h);
    ctx.textBaseline = "middle";
    ctx.font = captionFont;
    ctx.fillStyle = "rgba(255, 255, 255, 0.68)";
    ctx.fillText(caption, padX + 2 * scale, h / 2 + scale);
    ctx.font = valueFont;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(value, padX + 2 * scale + captionWidth + gap, h / 2 + scale);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    const material = new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
      fog: false,
      toneMapped: false,
      transparent: true,
    });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(0.5, -0.45);
    sprite.renderOrder = 20;
    const entry = { sprite, widthPx: w / scale, heightPx: h / scale };
    labels.add(entry);
    return {
      sprite,
      dispose: () => {
        labels.delete(entry);
        sprite.removeFromParent();
        texture.dispose();
        material.dispose();
      },
    };
  };

  // --- Paths ---------------------------------------------------------------
  const flatten = (points: THREE.Vector3[], y?: number) => {
    const out = new Float32Array(points.length * 3);
    points.forEach((p, i) => {
      out[i * 3] = p.x;
      out[i * 3 + 1] = y ?? p.y;
      out[i * 3 + 2] = p.z;
    });
    return out;
  };

  const buildLine = (
    positions: Float32Array,
    params: {
      color: number;
      linewidth: number;
      opacity?: number;
      dashed?: boolean;
      renderOrder: number;
      depthWrite?: boolean;
    }
  ) => {
    const geometry = new LineGeometry();
    geometry.setPositions(positions);
    const material = new LineMaterial({
      color: params.color,
      linewidth: params.linewidth,
      transparent: true,
      opacity: params.opacity ?? 1,
      dashed: params.dashed ?? false,
      dashSize: 3.2,
      gapSize: 2.6,
      depthWrite: params.depthWrite ?? false,
      fog: false,
      toneMapped: false,
    });
    const line = new Line2(geometry, material);
    if (params.dashed) line.computeLineDistances();
    line.renderOrder = params.renderOrder;
    line.frustumCulled = false;
    return line;
  };

  const wrapLines = (lines: Line2[], segmentCount: number): Tracer => {
    const group = new THREE.Group();
    lines.forEach((line) => group.add(line));
    return {
      group,
      segmentCount,
      setProgress: (segments) => {
        const count = Math.max(0, Math.min(segmentCount, Math.floor(segments)));
        lines.forEach((line) => {
          line.geometry.instanceCount = count;
          line.visible = count > 0;
        });
      },
      dispose: () => {
        group.removeFromParent();
        lines.forEach((line) => {
          line.geometry.dispose();
          line.material.dispose();
        });
      },
    };
  };

  const createTracer = (points: THREE.Vector3[], tracerOptions: TracerOptions = {}): Tracer => {
    const positions = flatten(points);
    const lines: Line2[] = [];
    if (tracerOptions.groundShadow !== false) {
      lines.push(
        buildLine(flatten(points, 0.05), {
          color: 0x0b1a10,
          linewidth: 2.2,
          opacity: 0.3,
          renderOrder: 4,
        })
      );
    }
    lines.push(
      buildLine(positions, {
        color: tracerOptions.edgeColor ?? SIGNAL_ORANGE,
        linewidth: tracerOptions.edgeWidth ?? 5,
        opacity: 0.95,
        renderOrder: 6,
      }),
      buildLine(positions, {
        color: tracerOptions.coreColor ?? 0xffffff,
        linewidth: tracerOptions.coreWidth ?? 2.2,
        renderOrder: 7,
      })
    );
    return wrapLines(lines, Math.max(points.length - 1, 0));
  };

  const createDashedPath = (points: THREE.Vector3[]): Tracer =>
    wrapLines(
      [
        buildLine(flatten(points), {
          color: 0xffffff,
          linewidth: 1.6,
          opacity: 0.62,
          dashed: true,
          renderOrder: 5,
        }),
      ],
      Math.max(points.length - 1, 0)
    );

  // --- Frame loop ----------------------------------------------------------
  const frameListeners = new Set<(dt: number, now: number) => void>();
  let animationId = 0;
  let lastFrameAt = performance.now();
  let sampleStartAt = lastFrameAt;
  let frameCount = 0;
  let droppedFrames = 0;
  const frameBudgetMs = options.quality === "ultra" ? 21 : options.quality === "balanced" ? 26 : 31;
  const lowFpsThreshold = options.quality === "ultra" ? 45 : options.quality === "balanced" ? 36 : 28;

  const renderFrame = () => {
    if (disposed) return;
    animationId = requestAnimationFrame(renderFrame);
    const now = performance.now();
    const deltaMs = now - lastFrameAt;
    lastFrameAt = now;
    const dt = Math.min(deltaMs / 1000, 0.1);

    frameCount += 1;
    if (deltaMs > frameBudgetMs) droppedFrames += 1;
    const elapsed = now - sampleStartAt;
    if (elapsed >= 1600) {
      options.onPerformanceSample?.({
        source: options.source,
        quality: options.quality,
        fps: (frameCount * 1000) / elapsed,
        frameTimeMs: elapsed / Math.max(frameCount, 1),
        droppedFrameRatio: droppedFrames / Math.max(frameCount, 1),
        lowFps: (frameCount * 1000) / elapsed < lowFpsThreshold,
      });
      sampleStartAt = now;
      frameCount = 0;
      droppedFrames = 0;
    }

    frameListeners.forEach((listener) => listener(dt, now));
    updateSpray(dt);

    if (tween) {
      const raw = Math.min(1, (now - tween.startedAt) / tween.duration);
      const eased = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      camera.position.lerpVectors(tween.fromPosition, tween.to.position, eased);
      controls.target.lerpVectors(tween.fromTarget, tween.to.target, eased);
      if (raw >= 1) tween = null;
    } else if (follow) {
      follow(dt);
    }
    controls.update();
    const floor = terrainHeight(camera.position.x, camera.position.z) + 0.12;
    if (camera.position.y < floor) {
      camera.position.y = floor;
      camera.lookAt(controls.target);
    }

    const viewHeight = renderer.domElement.clientHeight || 1;
    labels.forEach(({ sprite, widthPx, heightPx }) => {
      sprite.scale.set(
        (widthPx / viewHeight) * labelScaleFactor,
        (heightPx / viewHeight) * labelScaleFactor,
        1
      );
    });

    const seconds = now / 1000;
    grassLayers.forEach((layer) => layer.update(camera, controls.target, seconds));
    trees?.update(seconds);
    if (flagCloth) {
      const wind: number = flagCloth.userData.wind ?? 1.5;
      flagCloth.scale.x = 0.94 + 0.06 * Math.sin(seconds * (2.2 + wind * 0.5));
    }

    // Keep the shadow map centred on what the camera is looking at
    if (sun.castShadow) {
      const snap = 8;
      const fx = Math.round((camera.position.x * 0.35 + controls.target.x * 0.65) / snap) * snap;
      const fz = Math.round((camera.position.z * 0.35 + controls.target.z * 0.65) / snap) * snap;
      if (fx !== shadowFocus.x || fz !== shadowFocus.z) {
        shadowFocus.set(fx, 0, fz);
        sun.target.position.copy(shadowFocus);
        sun.position.copy(sunDirection).multiplyScalar(420).add(shadowFocus);
      }
    }

    closeUpAmount += ((closeUpFocus === null ? 0 : 1) - closeUpAmount) * Math.min(1, dt * 7);
    if (composer && bokeh && closeUpAmount > 0.02) {
      const uniforms = bokeh.uniforms as Record<string, { value: number }>;
      uniforms.focus.value = closeUpFocus ?? uniforms.focus.value;
      uniforms.aperture.value = 0.0007 * closeUpAmount;
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };
  renderFrame();

  const resizeObserver = new ResizeObserver(() => {
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer?.setSize(w, h);
  });
  resizeObserver.observe(container);

  return {
    scene,
    camera,
    controls,
    setUnit,
    addFrameListener: (listener) => {
      frameListeners.add(listener);
      return () => frameListeners.delete(listener);
    },
    setFollow: (next) => {
      follow = next;
      if (next) tween = null;
    },
    flyTo,
    presetView,
    setView: (preset, frame, durationMs) => {
      follow = null;
      flyTo(presetView(preset, frame), durationMs);
      options.onViewChange?.(preset);
    },
    createTracer,
    createDashedPath,
    createLabel,
    ready,
    setCloseUp: (focusDistance) => {
      closeUpFocus = focusDistance;
    },
    burst,
    setWind,
    dispose: () => {
      disposed = true;
      grassLayers.forEach((layer) => layer.dispose());
      trees?.dispose();
      composer?.dispose();
      sprayGeometry.dispose();
      sprayTexture.dispose();
      sprayMaterial.dispose();
      (ground.material.userData.placeholder as THREE.Texture | undefined)?.dispose();
      cancelAnimationFrame(animationId);
      resizeObserver.disconnect();
      frameListeners.clear();
      controls.removeEventListener("start", handleUserStart);
      controls.dispose();
      labels.clear();
      disposeObject(scene);
      loadedTextures.forEach((texture) => texture.dispose());
      envTarget?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
