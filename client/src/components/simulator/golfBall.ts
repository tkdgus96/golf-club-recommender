import * as THREE from "three";

/**
 * Golf ball with a dimple pattern.
 *
 * The dimples are a normal map baked once from points spread evenly over the
 * sphere, so no model or texture download is needed for the ball.
 */

const MAP_WIDTH = 1024;
const MAP_HEIGHT = 512;
const DIMPLE_COUNT = 336;

function bakeDimpleNormalMap() {
  const height = new Float32Array(MAP_WIDTH * MAP_HEIGHT).fill(1);
  const golden = Math.PI * (3 - Math.sqrt(5));
  // Angular radius of one dimple, slightly under half the mean spacing
  const radius = Math.sqrt((4 * Math.PI) / DIMPLE_COUNT) * 0.44;

  for (let i = 0; i < DIMPLE_COUNT; i++) {
    const y = 1 - ((i + 0.5) / DIMPLE_COUNT) * 2;
    const lat = Math.asin(y);
    const lon = (i * golden) % (Math.PI * 2);
    const cx = Math.cos(lat) * Math.cos(lon);
    const cz = Math.cos(lat) * Math.sin(lon);

    const v0 = Math.max(0, Math.floor(((0.5 - (lat + radius) / Math.PI) * MAP_HEIGHT)));
    const v1 = Math.min(MAP_HEIGHT - 1, Math.ceil((0.5 - (lat - radius) / Math.PI) * MAP_HEIGHT));
    for (let py = v0; py <= v1; py++) {
      const pLat = (0.5 - (py + 0.5) / MAP_HEIGHT) * Math.PI;
      const cosLat = Math.max(Math.cos(pLat), 0.02);
      const lonSpan = Math.min(Math.PI, radius / cosLat);
      const u0 = Math.floor(((lon - lonSpan) / (Math.PI * 2)) * MAP_WIDTH);
      const u1 = Math.ceil(((lon + lonSpan) / (Math.PI * 2)) * MAP_WIDTH);
      for (let px = u0; px <= u1; px++) {
        const pLon = ((px + 0.5) / MAP_WIDTH) * Math.PI * 2;
        const dot =
          Math.cos(pLat) * Math.cos(pLon) * cx + Math.sin(pLat) * y + Math.cos(pLat) * Math.sin(pLon) * cz;
        const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
        if (angle >= radius) continue;
        const t = angle / radius;
        // Spherical-cap depth profile with a soft rim
        const depth = 1 - Math.sqrt(Math.max(0, 1 - (1 - t * t) * 0.9));
        const wrapped = ((px % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
        const index = py * MAP_WIDTH + wrapped;
        height[index] = Math.min(height[index], 1 - depth);
      }
    }
  }

  const data = new Uint8Array(MAP_WIDTH * MAP_HEIGHT * 4);
  const sample = (x: number, y: number) => {
    const sx = ((x % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH;
    const sy = Math.min(MAP_HEIGHT - 1, Math.max(0, y));
    return height[sy * MAP_WIDTH + sx];
  };
  const strength = 5.5;
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * MAP_WIDTH + x) * 4;
      data[index] = Math.round((-dx / length) * 127.5 + 127.5);
      data[index + 1] = Math.round((dy / length) * 127.5 + 127.5);
      data[index + 2] = Math.round((1 / length) * 127.5 + 127.5);
      data[index + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, MAP_WIDTH, MAP_HEIGHT);
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.flipY = true;
  texture.needsUpdate = true;
  return texture;
}

export function createGolfBall() {
  const normalMap = bakeDimpleNormalMap();
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xf7f7f4,
    roughness: 0.3,
    metalness: 0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
    normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), material);
  mesh.castShadow = true;
  return {
    mesh,
    dispose: () => {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
      normalMap.dispose();
    },
  };
}
