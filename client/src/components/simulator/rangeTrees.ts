import * as THREE from "three";

/**
 * Tree lines for the range.
 *
 * Tree meshes are generated with ez-tree (MIT) from its oak, ash, aspen and
 * pine presets. Trees close to the playing corridor are drawn as instanced
 * meshes; everything further away is drawn as cross-plane impostors that are
 * rendered once from those same meshes, so both share one look.
 */

export interface TreePlacement {
  x: number;
  y: number;
  z: number;
  /** 0..1, picks variant, size and tint */
  seed: number;
}

interface TreeVariant {
  name: string;
  bark: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
  barkMaterial: THREE.MeshStandardMaterial;
  leafMaterial: THREE.MeshStandardMaterial;
  /** Model-space size after normalising the height to 1 */
  width: number;
  minHeight: number;
  maxHeight: number;
}

export interface RangeTrees {
  group: THREE.Group;
  update: (time: number) => void;
  dispose: () => void;
}

interface TreeOptions {
  renderer: THREE.WebGLRenderer;
  placements: TreePlacement[];
  /** How many of the placements (nearest the corridor first) get full meshes */
  detailedCount: number;
  castShadow: boolean;
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  environment: THREE.Texture | null;
  environmentIntensity: number;
}

const PRESETS: { name: string; seed: number; min: number; max: number; weight: number }[] = [
  { name: "Oak Medium", seed: 4127, min: 14, max: 19, weight: 0.24 },
  { name: "Oak Large", seed: 911, min: 18, max: 25, weight: 0.16 },
  { name: "Ash Medium", seed: 2718, min: 15, max: 21, weight: 0.2 },
  { name: "Aspen Medium", seed: 1618, min: 14, max: 19, weight: 0.12 },
  { name: "Pine Medium", seed: 3141, min: 17, max: 24, weight: 0.18 },
  { name: "Pine Large", seed: 5772, min: 22, max: 30, weight: 0.1 },
];

function normaliseTree(bark: THREE.BufferGeometry, leaves: THREE.BufferGeometry) {
  bark.computeBoundingBox();
  leaves.computeBoundingBox();
  const box = bark.boundingBox!.clone().union(leaves.boundingBox!);
  const height = Math.max(box.max.y - box.min.y, 0.001);
  const scale = 1 / height;
  const centreX = (box.min.x + box.max.x) / 2;
  const centreZ = (box.min.z + box.max.z) / 2;
  [bark, leaves].forEach((geometry) => {
    geometry.translate(-centreX, -box.min.y, -centreZ);
    geometry.scale(scale, scale, scale);
  });

  // Leaf cards get rounded, crown-centred normals so the canopy shades as a
  // volume instead of as thousands of randomly facing quads.
  leaves.computeBoundingBox();
  const crown = leaves.boundingBox!.getCenter(new THREE.Vector3());
  const position = leaves.getAttribute("position");
  const normals = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).sub(crown);
    v.y = v.y * 0.8 + 0.18;
    v.normalize();
    normals.set([v.x, v.y, v.z], i * 3);
  }
  leaves.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  bark.computeBoundingSphere();
  leaves.computeBoundingSphere();

  const width =
    Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * scale;
  return width;
}

function addLeafSway(material: THREE.MeshStandardMaterial, time: { value: number }) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSwayTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uSwayTime;")
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float swayPhase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
        #else
          float swayPhase = 0.0;
        #endif
        float swayAmount = smoothstep(0.25, 1.0, position.y) * 0.012;
        transformed.x += sin(uSwayTime * 1.3 + swayPhase + position.y * 9.0) * swayAmount;
        transformed.z += cos(uSwayTime * 1.1 + swayPhase * 1.7 + position.x * 11.0) * swayAmount;`
      );
  };
  material.customProgramCacheKey = () => "range-leaf-sway";
}

/** ez-tree starts its texture downloads without telling anyone when they finish. */
function textureLoaded(texture: THREE.Texture | null) {
  if (!texture) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const startedAt = performance.now();
    const check = () => {
      const image = texture.image as { width?: number; complete?: boolean } | null;
      const done = image && (image.width ?? 0) > 0 && image.complete !== false;
      if (done || performance.now() - startedAt > 8000) resolve();
      else setTimeout(check, 30);
    };
    check();
  });
}

async function buildVariants(swayTime: { value: number }): Promise<TreeVariant[]> {
  const { Tree } = await import("@dgreenheck/ez-tree");
  const variants: TreeVariant[] = [];
  for (const preset of PRESETS) {
    const tree = new Tree();
    tree.loadPreset(preset.name);
    tree.options.seed = preset.seed;
    // Fuller crowns than the presets, which are tuned for a single hero tree
    tree.options.leaves.count = Math.round(tree.options.leaves.count * 1.7);
    tree.options.leaves.size *= 1.3;
    tree.generate();

    const sourceBark = tree.branchesMesh.material as THREE.MeshPhongMaterial;
    const sourceLeaf = tree.leavesMesh.material as THREE.MeshPhongMaterial;
    const bark = tree.branchesMesh.geometry;
    const leaves = tree.leavesMesh.geometry;
    const width = normaliseTree(bark, leaves);

    const barkMaterial = new THREE.MeshStandardMaterial({
      map: sourceBark.map,
      normalMap: sourceBark.normalMap,
      color: new THREE.Color(sourceBark.color).multiplyScalar(0.82),
      roughness: 1,
      metalness: 0,
    });
    const leafMaterial = new THREE.MeshStandardMaterial({
      map: sourceLeaf.map,
      color: new THREE.Color(sourceLeaf.color).multiplyScalar(1.5),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.82,
      metalness: 0,
    });
    addLeafSway(leafMaterial, swayTime);
    sourceBark.dispose();
    sourceLeaf.dispose();

    variants.push({
      name: preset.name,
      bark,
      leaves,
      barkMaterial,
      leafMaterial,
      width,
      minHeight: preset.min,
      maxHeight: preset.max,
    });
  }
  // Impostors are rendered from these materials, so their maps must be in
  await Promise.all(
    variants.flatMap((variant) => [
      textureLoaded(variant.barkMaterial.map),
      textureLoaded(variant.barkMaterial.normalMap),
      textureLoaded(variant.leafMaterial.map),
    ])
  );
  return variants;
}

/** Render one variant to an alpha texture, from the tee side or from above. */
function renderImpostor(variant: TreeVariant, options: TreeOptions, view: "side" | "top") {
  const { renderer } = options;
  const aspect = Math.min(Math.max(variant.width, 0.35), 1.2);
  const height = view === "side" ? 512 : 256;
  const widthPx = view === "side" ? Math.max(128, Math.round((height * aspect) / 64) * 64) : 256;
  const target = new THREE.WebGLRenderTarget(widthPx, height, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    samples: 4,
  });

  const scene = new THREE.Scene();
  scene.environment = options.environment;
  scene.environmentIntensity = options.environmentIntensity;
  scene.add(new THREE.HemisphereLight(0xd6e6f5, 0x55653a, 0.7));
  const sun = new THREE.DirectionalLight(options.sunColor, options.sunIntensity);
  sun.position.copy(options.sunDirection);
  scene.add(sun);
  scene.add(new THREE.Mesh(variant.bark, variant.barkMaterial));
  scene.add(new THREE.Mesh(variant.leaves, variant.leafMaterial));

  const halfW = aspect / 2;
  let camera: THREE.OrthographicCamera;
  if (view === "side") {
    camera = new THREE.OrthographicCamera(-halfW, halfW, 1, 0, 0.1, 10);
    camera.position.set(0, 0, 4);
  } else {
    camera = new THREE.OrthographicCamera(-halfW, halfW, halfW, -halfW, 0.1, 10);
    camera.position.set(0, 4, 0);
    camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
  }
  camera.updateMatrixWorld();

  const previousTarget = renderer.getRenderTarget();
  const previousClear = renderer.getClearColor(new THREE.Color());
  const previousAlpha = renderer.getClearAlpha();
  const previousShadow = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  // Clear to leaf green at zero alpha so filtered edges do not darken
  renderer.setClearColor(0x56803a, 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(previousTarget);
  renderer.setClearColor(previousClear, previousAlpha);
  renderer.shadowMap.enabled = previousShadow;

  return { target, aspect };
}

function crossedQuads(aspect: number) {
  const plane = new THREE.PlaneGeometry(aspect, 1);
  plane.translate(0, 0.5, 0);
  const turned = plane.clone().rotateY(Math.PI / 2);
  const position = new Float32Array([
    ...(plane.getAttribute("position").array as Float32Array),
    ...(turned.getAttribute("position").array as Float32Array),
  ]);
  const uv = new Float32Array([
    ...(plane.getAttribute("uv").array as Float32Array),
    ...(turned.getAttribute("uv").array as Float32Array),
  ]);
  const index = [...(plane.index!.array as Uint16Array)];
  const offset = plane.getAttribute("position").count;
  index.push(...[...(turned.index!.array as Uint16Array)].map((i) => i + offset));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  plane.dispose();
  turned.dispose();
  return geometry;
}

function pickVariant(seed: number) {
  let acc = 0;
  for (let i = 0; i < PRESETS.length; i++) {
    acc += PRESETS[i].weight;
    if (seed <= acc) return i;
  }
  return PRESETS.length - 1;
}

/** Deterministic second random stream from a placement seed. */
function hash(seed: number, salt: number) {
  const x = Math.sin(seed * 9301.17 + salt * 49297.31) * 233280.7;
  return x - Math.floor(x);
}

export async function createRangeTrees(options: TreeOptions): Promise<RangeTrees> {
  const swayTime = { value: 0 };
  const variants = await buildVariants(swayTime);
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  // Nearest to the tee-to-green corridor first
  const ordered = options.placements
    .map((placement) => ({
      placement,
      priority:
        Math.abs(placement.x) * 1.4 +
        Math.max(0, -placement.z - 230) * 1.2 +
        Math.max(0, placement.z - 20) * 2.5,
    }))
    .sort((a, b) => a.priority - b.priority);

  const buckets = variants.map(() => ({
    detailed: [] as TreePlacement[],
    far: [] as TreePlacement[],
  }));
  ordered.forEach(({ placement }, index) => {
    const variantIndex = pickVariant(placement.seed);
    const bucket = buckets[variantIndex];
    (index < options.detailedCount ? bucket.detailed : bucket.far).push(placement);
  });

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const fill = (
    mesh: THREE.InstancedMesh,
    placements: TreePlacement[],
    variant: TreeVariant,
    tint: boolean,
    spin: boolean
  ) => {
    placements.forEach((p, i) => {
      const height =
        variant.minHeight + (variant.maxHeight - variant.minHeight) * hash(p.seed, 1);
      const girth = height * (0.9 + 0.25 * hash(p.seed, 2));
      dummy.position.set(p.x, p.y - 0.25, p.z);
      dummy.rotation.set(0, spin ? hash(p.seed, 3) * Math.PI * 2 : (hash(p.seed, 3) - 0.5) * 0.5, 0);
      dummy.scale.set(girth, height, girth);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (tint) {
        const shade = 0.82 + 0.3 * hash(p.seed, 4);
        color.setRGB(shade * (0.94 + 0.1 * hash(p.seed, 5)), shade, shade * (0.9 + 0.12 * hash(p.seed, 6)));
        mesh.setColorAt(i, color);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
  };

  variants.forEach((variant, index) => {
    const bucket = buckets[index];

    if (bucket.far.length > 0) {
      const { target, aspect } = renderImpostor(variant, options, "side");
      const geometry = crossedQuads(aspect);
      const material = new THREE.MeshBasicMaterial({
        map: target.texture,
        alphaTest: 0.14,
        alphaToCoverage: true,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, bucket.far.length);
      fill(mesh, bucket.far, variant, true, false);
      group.add(mesh);

      // A flat canopy card so the crown reads from the high cameras too
      const top = renderImpostor(variant, options, "top");
      const canopyGeometry = new THREE.PlaneGeometry(aspect, aspect);
      canopyGeometry.rotateX(-Math.PI / 2);
      canopyGeometry.translate(0, 0.66, 0);
      const canopyMaterial = new THREE.MeshBasicMaterial({
        map: top.target.texture,
        alphaTest: 0.14,
        alphaToCoverage: true,
        side: THREE.DoubleSide,
      });
      const canopy = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, bucket.far.length);
      fill(canopy, bucket.far, variant, true, false);
      group.add(canopy);
      disposables.push(geometry, material, target, canopyGeometry, canopyMaterial, top.target);
    }

    if (bucket.detailed.length > 0) {
      const bark = new THREE.InstancedMesh(variant.bark, variant.barkMaterial, bucket.detailed.length);
      const leaves = new THREE.InstancedMesh(variant.leaves, variant.leafMaterial, bucket.detailed.length);
      fill(bark, bucket.detailed, variant, false, true);
      fill(leaves, bucket.detailed, variant, true, true);
      bark.castShadow = options.castShadow;
      leaves.castShadow = options.castShadow;
      leaves.receiveShadow = true;
      bark.receiveShadow = true;
      group.add(bark, leaves);
    }

    disposables.push(variant.bark, variant.leaves, variant.barkMaterial, variant.leafMaterial);
    [variant.barkMaterial.map, variant.barkMaterial.normalMap, variant.leafMaterial.map].forEach(
      (texture) => texture && disposables.push(texture)
    );
  });

  return {
    group,
    update: (time) => {
      swayTime.value = time;
    },
    dispose: () => {
      group.removeFromParent();
      disposables.forEach((item) => item.dispose());
    },
  };
}
