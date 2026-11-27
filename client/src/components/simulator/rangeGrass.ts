import * as THREE from "three";
import { RANGE_TURF_GLSL, type TurfUniforms } from "../../utils/proceduralTextures";

/**
 * Instanced grass blades around the camera.
 *
 * Blades live on a wrapping grid that follows a focus point, so a fixed
 * number of instances always covers the ground the camera is looking at.
 * Height and colour come from the same turf GLSL as the ground: short on the
 * fairway and green, longer in the rough, none in the bunkers.
 */

export interface RangeGrass {
  mesh: THREE.Mesh;
  update: (camera: THREE.Camera, target: THREE.Vector3, time: number) => void;
  setWind: (x: number, z: number) => void;
  dispose: () => void;
}

const VERTEX = /* glsl */ `
${RANGE_TURF_GLSL}
uniform vec3 uFocus;
uniform float uRadius;
uniform float uTime;
uniform vec2 uWind;
uniform float uWidth;
attribute vec2 aCell;
attribute vec3 aRand;
varying vec3 vColor;
varying float vFogDepth;

void main() {
  float span = uRadius * 2.0;
  vec2 rel = mod(aCell * span - uFocus.xz + uRadius, span) - uRadius;
  vec2 root = uFocus.xz + rel;
  float edge = 1.0 - smoothstep(uRadius * 0.62, uRadius * 0.98, length(rel));

  RangeZones z = rangeZones(root);
  float height = mix(0.085, 0.05, z.semi);
  height = mix(height, 0.019, z.fairway);
  height = mix(height, 0.013, z.tee);
  height = mix(height, 0.019, z.collar);
  height = mix(height, 0.008, z.green);
  height *= 0.55 + 0.9 * aRand.x;
  // Nothing in sand or outside the flat playing corridor
  float corridor = (1.0 - smoothstep(44.0, 48.0, abs(root.x))) *
    smoothstep(-21.0, -17.0, -root.y) * (1.0 - smoothstep(330.0, 340.0, -root.y));
  height *= edge * corridor * (1.0 - smoothstep(0.3, 0.5, z.bunker));

  float t = position.y;
  float width = (0.0052 + height * 0.085) * uWidth * (1.0 - t * 0.82);
  float yaw = aRand.y * 6.2831853;
  vec2 facing = vec2(cos(yaw), sin(yaw));
  vec2 side = vec2(-facing.y, facing.x);

  // Lean and wind bend grow with the square of the height along the blade
  float gust = sin(uTime * 1.7 + root.x * 0.35 + root.y * 0.27) * 0.5 +
    sin(uTime * 3.1 + root.x * 1.3 - root.y * 0.9) * 0.25;
  vec2 lean = facing * (aRand.z - 0.5) * 0.9 + uWind * (0.35 + 0.35 * gust);
  vec2 bend = lean * height * t * t;

  vec3 world = vec3(root.x, 0.0, root.y);
  world.xz += side * position.x * width + bend;
  world.y += height * t * (1.0 - 0.18 * dot(lean, lean) * t);

  vec3 base = rangeTurfColor(root, z, 0.08);
  float tip = mix(0.8, 1.16, t);
  vColor = base * tip * (0.88 + 0.24 * aRand.x);

  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  vFogDepth = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uLight;
uniform vec3 fogColor;
uniform float fogNear;
uniform float fogFar;
varying vec3 vColor;
varying float vFogDepth;

void main() {
  vec3 color = vColor * uLight;
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  gl_FragColor = vec4(mix(color, fogColor, fogFactor), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createRangeGrass(
  count: number,
  radius: number,
  turf: TurfUniforms,
  fog: THREE.Fog,
  bladeWidth = 1
): RangeGrass {
  // One blade: a tapered strip of three quads, x in [-0.5, 0.5], y in [0, 1]
  const levels = [0, 0.38, 0.72, 1];
  const positions: number[] = [];
  const indices: number[] = [];
  levels.forEach((y, i) => {
    positions.push(-0.5, y, 0, 0.5, y, 0);
    if (i > 0) {
      const a = (i - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);

  const cells = new Float32Array(count * 2);
  const rand = new Float32Array(count * 3);
  let seed = 987654321;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    cells[i * 2] = next();
    cells[i * 2 + 1] = next();
    rand[i * 3] = next();
    rand[i * 3 + 1] = next();
    rand[i * 3 + 2] = next();
  }
  geometry.setAttribute("aCell", new THREE.InstancedBufferAttribute(cells, 2));
  geometry.setAttribute("aRand", new THREE.InstancedBufferAttribute(rand, 3));
  geometry.instanceCount = count;

  const uniforms = {
    ...turf,
    uFocus: { value: new THREE.Vector3() },
    uRadius: { value: radius },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2(0.25, 0.1) },
    uWidth: { value: bladeWidth },
    // Stands in for the sun and sky that light the ground beneath
    uLight: { value: new THREE.Color(1.5, 1.46, 1.36) },
    fogColor: { value: fog.color },
    fogNear: { value: fog.near },
    fogFar: { value: fog.far },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  const forward = new THREE.Vector3();
  return {
    mesh,
    update: (camera, target, time) => {
      // Blades are sub-pixel from high up; skip the draw entirely
      const visible = camera.position.y < 14;
      mesh.visible = visible;
      if (!visible) return;
      forward.subVectors(target, camera.position).setY(0);
      const reach = Math.min(forward.length(), radius * 0.7);
      if (forward.lengthSq() > 1e-6) forward.normalize();
      uniforms.uFocus.value.set(
        camera.position.x + forward.x * reach,
        0,
        camera.position.z + forward.z * reach
      );
      uniforms.uTime.value = time;
    },
    setWind: (x, z) => uniforms.uWind.value.set(x, z),
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
