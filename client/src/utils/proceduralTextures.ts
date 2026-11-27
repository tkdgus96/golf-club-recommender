import * as THREE from "three";

/**
 * Turf shading for the range scene.
 *
 * The layout (fairway outline, mowing stripes, first cut, rough, tee box,
 * green, bunkers, painted distance lines) is computed in GLSL from world
 * position, so it never tiles. A photographed grass texture adds close-up
 * detail on top. The same GLSL is shared with the grass blades so a blade
 * always matches the ground it stands on.
 * World units are metres with the tee at the origin and -Z down range.
 */

export interface GroundOptions {
  greenX: number;
  greenZ: number;
  greenRadius: number;
}

/** Fairway half-width at a down-range distance; mirrors the shader's shape. */
export function fairwayHalfWidth(distance: number) {
  return 23 + 5 * Math.sin(distance * 0.013 + 0.8);
}

/** World-space tiling of the detail texture (repeats per metre). */
export const TURF_DETAIL_SCALE = 0.42;

export const RANGE_TURF_GLSL = /* glsl */ `
uniform vec3 uFairwayLight;
uniform vec3 uFairwayDark;
uniform vec3 uSemiRough;
uniform vec3 uRough;
uniform vec3 uRoughDeep;
uniform vec3 uGreenTurf;
uniform vec3 uTeeTurf;
uniform vec3 uSand;
uniform vec3 uGreen;
uniform float uMarkSpacing;
uniform float uMarkMax;

struct RangeZones {
  float fairway;
  float semi;
  float tee;
  float green;
  float collar;
  float bunker;
  float broad;
};

float rangeHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float rangeNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rangeHash(i), rangeHash(i + vec2(1.0, 0.0)), f.x),
    mix(rangeHash(i + vec2(0.0, 1.0)), rangeHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float rangeFbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * rangeNoise(p);
    p = p * 2.03 + 11.7;
    amplitude *= 0.5;
  }
  return value;
}

float rangeBunker(vec2 xz, vec2 centre, vec2 radius) {
  vec2 q = (xz - centre) / radius;
  float wobble = (rangeNoise(xz * 0.35 + centre) - 0.5) * 0.42;
  return 1.0 - smoothstep(0.92, 1.0, length(q) + wobble);
}

RangeZones rangeZones(vec2 xz) {
  RangeZones z;
  float d = -xz.y;
  float ax = abs(xz.x);
  z.broad = rangeFbm(xz * 0.011);

  float halfW = 23.0 + 5.0 * sin(d * 0.013 + 0.8) + (z.broad - 0.5) * 5.0;
  float along = smoothstep(9.0, 16.0, d) * (1.0 - smoothstep(402.0, 428.0, d));
  z.fairway = smoothstep(halfW + 0.6, halfW - 0.6, ax) * along;
  z.semi = smoothstep(halfW + 9.0, halfW + 6.5, ax) *
    smoothstep(2.0, 10.0, d) * (1.0 - smoothstep(428.0, 440.0, d));

  z.tee = smoothstep(5.2, 5.05, ax) * smoothstep(-4.8, -4.65, d) * (1.0 - smoothstep(7.4, 7.55, d));

  float gd = distance(xz, uGreen.xy);
  z.collar = smoothstep(uGreen.z + 3.4, uGreen.z + 2.8, gd);
  z.green = smoothstep(uGreen.z + 0.25, uGreen.z - 0.25, gd);

  float b1 = rangeBunker(xz, uGreen.xy + vec2(-uGreen.z - 9.0, 5.0), vec2(6.5, 9.5));
  float b2 = rangeBunker(xz, uGreen.xy + vec2(uGreen.z + 8.0, -7.0), vec2(7.5, 6.0));
  float b3 = rangeBunker(xz, vec2(-33.0, -148.0), vec2(5.5, 11.0));
  z.bunker = max(b1, max(b2, b3)) * (1.0 - z.green);
  return z;
}

/** Turf colour before close-up detail. softness widens stripe edges with distance. */
vec3 rangeTurfColor(vec2 xz, RangeZones z, float softness) {
  float d = -xz.y;
  float patchy = rangeFbm(xz * 0.09 + 17.0);

  float stripe = smoothstep(-softness, softness, sin(d * 3.14159265 / 7.5));
  vec3 fairwayColor = mix(uFairwayDark, uFairwayLight, stripe);

  vec3 roughColor = mix(uRoughDeep, uRough, smoothstep(0.25, 0.75, patchy));
  vec3 color = mix(roughColor, uSemiRough, z.semi);
  color = mix(color, fairwayColor, z.fairway);

  float teeStripe = smoothstep(-0.1, 0.1, sin(xz.x * 3.14159265 / 1.25));
  color = mix(color, uTeeTurf * mix(0.95, 1.05, teeStripe), z.tee);

  color = mix(color, uFairwayLight * 0.97, z.collar);
  float greenStripe = smoothstep(-0.2, 0.2, sin((xz.x + xz.y) * 3.14159265 / 3.2));
  color = mix(color, uGreenTurf * mix(0.96, 1.04, greenStripe), z.green);

  color *= 0.84 + 0.32 * z.broad;
  color *= 0.95 + 0.1 * patchy;
  return color;
}
`;

const GROUND_PARS = /* glsl */ `
${RANGE_TURF_GLSL}
uniform sampler2D uTurfDetail;
uniform float uDetailMean;
uniform float uDetailStrength;
varying vec3 vRangePos;

vec3 rangeGround(vec3 wp, out float sandMask) {
  vec2 xz = wp.xz;
  float d = -xz.y;
  float camDist = length(cameraPosition - wp);
  RangeZones z = rangeZones(xz);

  float softness = 0.06 + smoothstep(120.0, 520.0, camDist) * 0.5;
  vec3 color = rangeTurfColor(xz, z, softness);

  // Photographed grass: fine detail up close, a larger pass to break tiling
  float nearFade = 1.0 - smoothstep(25.0, 140.0, camDist);
  float fine = dot(texture2D(uTurfDetail, xz * ${TURF_DETAIL_SCALE.toFixed(3)}).rgb, vec3(0.299, 0.587, 0.114)) / uDetailMean;
  float coarse = dot(texture2D(uTurfDetail, xz * 0.047 + 0.37).rgb, vec3(0.299, 0.587, 0.114)) / uDetailMean;
  float shortGrass = max(z.fairway, max(z.green, z.tee));
  float detail = mix(1.0, fine, nearFade * uDetailStrength * mix(1.0, 0.45, shortGrass));
  detail *= mix(1.0, coarse, 0.38 * uDetailStrength * (1.0 - smoothstep(200.0, 700.0, camDist)) * mix(1.0, 0.4, shortGrass));
  color *= clamp(detail, 0.55, 1.5);

  // Shade under the tree lines so far trees sit on the ground
  float halfW = 23.0 + 5.0 * sin(d * 0.013 + 0.8);
  float treeShade = smoothstep(halfW + 22.0, halfW + 40.0, abs(xz.x)) * smoothstep(-40.0, 20.0, d);
  treeShade = max(treeShade, smoothstep(432.0, 452.0, d));
  color *= 1.0 - 0.3 * treeShade * (0.6 + 0.4 * rangeNoise(xz * 0.12));

  // Painted distance lines across the fairway
  float nearest = abs(fract(d / uMarkSpacing + 0.5) - 0.5) * uMarkSpacing;
  float lineWidth = 0.14 + d * 0.0011;
  float painted = (1.0 - smoothstep(lineWidth, lineWidth * 1.9, nearest)) *
    z.fairway * (1.0 - z.green) *
    step(uMarkSpacing * 0.5, d) * step(d, uMarkMax + 1.0);
  color = mix(color, vec3(0.86, 0.88, 0.82), painted * 0.42);

  // Bunkers: raked sand with a darker lip
  float rake = 0.94 + 0.06 * sin((xz.x * 0.8 + xz.y * 0.6) * 9.0 + rangeNoise(xz * 2.0) * 3.0);
  vec3 sand = uSand * rake * (0.92 + 0.12 * rangeNoise(xz * 0.7));
  float lip = smoothstep(0.0, 0.5, z.bunker) * (1.0 - smoothstep(0.5, 1.0, z.bunker));
  color = mix(color, color * 0.72, lip);
  color = mix(color, sand, smoothstep(0.45, 0.6, z.bunker));
  sandMask = smoothstep(0.45, 0.6, z.bunker);
  return color;
}
`;

export function createTurfUniforms(options: GroundOptions) {
  return {
    uFairwayLight: { value: new THREE.Color(0x557c33) },
    uFairwayDark: { value: new THREE.Color(0x48692c) },
    uSemiRough: { value: new THREE.Color(0x3f5f29) },
    uRough: { value: new THREE.Color(0x375425) },
    uRoughDeep: { value: new THREE.Color(0x2c4520) },
    uGreenTurf: { value: new THREE.Color(0x5f8a3a) },
    uTeeTurf: { value: new THREE.Color(0x587f36) },
    uSand: { value: new THREE.Color(0xcbbb93) },
    uGreen: {
      value: new THREE.Vector3(options.greenX, options.greenZ, options.greenRadius),
    },
    uMarkSpacing: { value: 50 },
    uMarkMax: { value: 350 },
  };
}

export type TurfUniforms = ReturnType<typeof createTurfUniforms>;

function neutralTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createGroundMaterial(options: GroundOptions) {
  const turf = createTurfUniforms(options);
  const placeholder = neutralTexture();
  const uniforms = {
    ...turf,
    uTurfDetail: { value: placeholder as THREE.Texture },
    // Mean luminance of the detail texture (linear), so it only adds contrast
    uDetailMean: { value: 0.0527 },
    uDetailStrength: { value: 0 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0,
  });
  material.userData.uniforms = uniforms;
  material.userData.turfUniforms = turf;
  material.userData.placeholder = placeholder;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vRangePos;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvRangePos = (modelMatrix * vec4(transformed, 1.0)).xyz;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GROUND_PARS}`)
      .replace(
        "#include <color_fragment>",
        "#include <color_fragment>\nfloat rangeSand = 0.0;\ndiffuseColor.rgb = rangeGround(vRangePos, rangeSand);"
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 1.0, rangeSand);"
      );
  };
  material.customProgramCacheKey = () => "range-turf-v2";
  return material;
}

/** Attach the photographed grass maps once they have loaded. */
export function applyTurfTextures(
  material: THREE.MeshStandardMaterial,
  maps: { albedo: THREE.Texture; normal: THREE.Texture; roughness: THREE.Texture }
) {
  const uniforms = material.userData.uniforms as {
    uTurfDetail: { value: THREE.Texture };
    uDetailStrength: { value: number };
  };
  uniforms.uTurfDetail.value = maps.albedo;
  uniforms.uDetailStrength.value = 1;
  material.normalMap = maps.normal;
  material.normalScale = new THREE.Vector2(0.55, 0.55);
  material.roughnessMap = maps.roughness;
  material.roughness = 1;
  material.needsUpdate = true;
}
