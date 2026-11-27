import type {
  BallFlightInput,
  BallFlightResult,
  DispersionEllipse,
  DispersionLevel,
  DispersionResult,
  FlightConditions,
  GroundFirmness,
} from "../types";

/**
 * Golf ball flight model.
 *
 * Air phase: drag and Magnus lift from one spin vector whose axis is tilted by
 * the face-to-path difference (D-plane), integrated with RK4 on the
 * air-relative velocity so wind, altitude and temperature all act through the
 * same forces. Ground phase: Penner's turf bounce model followed by rolling.
 *
 * Axes: x = down range, y = up, z = lateral (+ right).
 */

const GRAVITY = 9.81; // m/s^2
const BALL_MASS = 0.04593; // kg
const BALL_RADIUS = 0.02135; // m
const BALL_DIAMETER = BALL_RADIUS * 2;
const BALL_AREA = Math.PI * BALL_RADIUS * BALL_RADIUS;
const SEA_LEVEL_DENSITY = 1.225; // kg/m^3 at 15 °C

/** Spin decays roughly 4% per second in flight. */
const SPIN_DECAY_TIME = 26; // s
const AIR_STEP = 0.01; // s, RK4 step
const SAMPLE_EVERY = 2; // trajectory sample = 0.02 s
const MAX_AIR_TIME = 20; // s
const GROUND_STEP = 1 / 60; // s
// Height at which the wind input is measured. Wind is given as a golfer would
// judge it near the ground, not as a 10 m weather-station reading.
const WIND_REFERENCE_HEIGHT = 5; // m

// Aerodynamic fit. The shape follows wind-tunnel data for dimpled balls
// (Bearman & Harvey 1976; Smits & Smith 1994): lift and drag both rise with
// spin ratio and flatten out, and drag falls slightly as speed goes up.
// The constants are fitted to TrackMan PGA Tour averages (carry within 3%,
// apex within 10%, driver through pitching wedge). Check with
// scripts/validate-ball-flight.ts.
const AERO = { cdA: 0.0864, cdB: 0.2947, cdP: 0.296, cdRe: 0.0374, clC: 0.5504, clP: 0.5205, clMax: 0.3073 };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function getDragCoefficient(spinRatio: number, speed: number, reynolds: number) {
  const turbulent =
    AERO.cdA +
    AERO.cdB * Math.pow(spinRatio, AERO.cdP) -
    AERO.cdRe * clamp((speed - 51.5) / 34.3, -1, 1);
  // Below the critical Reynolds number the dimples stop tripping the boundary
  // layer and drag rises sharply. Only matters for slow, late-flight speeds.
  const subcritical = 1 - smoothstep(35000, 65000, reynolds);
  return turbulent + subcritical * 0.22;
}

function getLiftCoefficient(spinRatio: number) {
  if (spinRatio <= 0) return 0;
  return Math.min(AERO.clC * Math.pow(spinRatio, AERO.clP), AERO.clMax);
}

// Unit conversions
function mphToMs(mph: number): number {
  return mph * 0.44704;
}

function msToMph(ms: number): number {
  return ms / 0.44704;
}

function metersToYards(m: number): number {
  return m * 1.09361;
}

function yardsToMeters(yards: number): number {
  return yards / 1.09361;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function getDefaultConditions(): FlightConditions {
  return {
    windSpeed: 0,
    windDirection: 0,
    altitude: 0,
    temperature: 15,
    firmness: "normal",
  };
}

/** ISA pressure at altitude with the given air temperature, ideal gas. */
export function getAirDensity(altitudeMeters: number, temperatureC: number) {
  const pressure = 101325 * Math.pow(1 - 2.25577e-5 * clamp(altitudeMeters, -400, 9000), 5.25588);
  return pressure / (287.05 * (temperatureC + 273.15));
}

/** Kinematic viscosity of air (Sutherland), m^2/s. */
function getKinematicViscosity(temperatureC: number, density: number) {
  const kelvin = temperatureC + 273.15;
  const dynamic = (1.458e-6 * Math.pow(kelvin, 1.5)) / (kelvin + 110.4);
  return dynamic / density;
}

/**
 * Spin loft is not an input, so it is estimated from launch angle: about 14°
 * for a driver launching at 11°, about 36° for a wedge launching at 24°.
 */
function estimateSpinLoft(launchAngleDeg: number) {
  const launch = Math.max(launchAngleDeg, 0);
  return clamp(launch * (1.05 + launch * 0.018) + 2, 8, 55);
}

/** Share of the start direction that comes from the face (rest from path). */
function getFaceWeight(launchAngleDeg: number) {
  return 0.85 - 0.1 * smoothstep(12, 30, launchAngleDeg);
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface LaunchState {
  velocity: Vec3;
  /** Unit spin axis, fixed in space during flight. */
  axis: Vec3;
  /** rad/s */
  spin: number;
  spinAxisDeg: number;
  totalSpinRpm: number;
  sideSpinRpm: number;
}

function getLaunchState(input: BallFlightInput): LaunchState {
  const speed = mphToMs(input.ballSpeed);
  const launch = degToRad(input.launchAngle);
  const faceToPath = input.clubFaceAngle - input.clubPathAngle;
  const faceWeight = getFaceWeight(input.launchAngle);
  const startDirection = degToRad(
    input.clubFaceAngle * faceWeight + input.clubPathAngle * (1 - faceWeight)
  );

  const velocity = {
    x: speed * Math.cos(launch) * Math.cos(startDirection),
    y: speed * Math.sin(launch),
    z: speed * Math.cos(launch) * Math.sin(startDirection),
  };

  // D-plane: the spin axis tilts by the angle between the face normal and the
  // club path, seen in the plane perpendicular to the path.
  const spinLoft = degToRad(estimateSpinLoft(input.launchAngle));
  const tilt = clamp(
    Math.atan2(Math.sin(degToRad(faceToPath)), Math.sin(spinLoft)),
    degToRad(-60),
    degToRad(60)
  );

  const backspinRpm = Math.max(input.backspin, 0);
  const totalSpinRpm = backspinRpm / Math.cos(tilt);
  const sideSpinRpm = backspinRpm * Math.tan(tilt);

  // Pure backspin spins about the axis pointing to the player's right of the
  // start line. A fade tilts that axis so its right end drops.
  const rightX = -Math.sin(startDirection);
  const rightZ = Math.cos(startDirection);
  const axis = {
    x: rightX * Math.cos(tilt),
    y: -Math.sin(tilt),
    z: rightZ * Math.cos(tilt),
  };

  return {
    velocity,
    axis,
    spin: (totalSpinRpm * 2 * Math.PI) / 60,
    spinAxisDeg: radToDeg(tilt),
    totalSpinRpm,
    sideSpinRpm,
  };
}

interface Air {
  density: number;
  viscosity: number;
  windX: number;
  windZ: number;
}

function getAir(conditions: FlightConditions): Air {
  const density = getAirDensity(conditions.altitude, conditions.temperature);
  const direction = degToRad(conditions.windDirection);
  return {
    density,
    viscosity: getKinematicViscosity(conditions.temperature, density),
    windX: -conditions.windSpeed * Math.cos(direction),
    windZ: conditions.windSpeed * Math.sin(direction),
  };
}

/** Wind is slower near the ground and faster aloft (1/7 power law). */
function windProfile(height: number) {
  return Math.pow(clamp(height, 0.5, 60) / WIND_REFERENCE_HEIGHT, 1 / 7);
}

function acceleration(
  position: Vec3,
  velocity: Vec3,
  axis: Vec3,
  spin: number,
  air: Air
): Vec3 {
  const profile = air.windX !== 0 || air.windZ !== 0 ? windProfile(position.y) : 0;
  const rx = velocity.x - air.windX * profile;
  const ry = velocity.y;
  const rz = velocity.z - air.windZ * profile;
  const speed = Math.sqrt(rx * rx + ry * ry + rz * rz);
  if (speed < 0.01) return { x: 0, y: -GRAVITY, z: 0 };

  const spinRatio = (spin * BALL_RADIUS) / speed;
  const reynolds = (speed * BALL_DIAMETER) / air.viscosity;
  const cd = getDragCoefficient(spinRatio, speed, reynolds);
  const cl = getLiftCoefficient(spinRatio);
  const k = (0.5 * air.density * BALL_AREA * speed) / BALL_MASS;

  // Magnus force direction: spin axis x air-relative velocity.
  const mx = axis.y * rz - axis.z * ry;
  const my = axis.z * rx - axis.x * rz;
  const mz = axis.x * ry - axis.y * rx;

  return {
    x: k * (-cd * rx + cl * mx),
    y: k * (-cd * ry + cl * my) - GRAVITY,
    z: k * (-cd * rz + cl * mz),
  };
}

interface AirPhase {
  /** Sampled every AIR_STEP * SAMPLE_EVERY, last point is the landing. */
  points: Vec3[];
  landing: Vec3;
  velocity: Vec3;
  spin: number;
  flightTime: number;
  maxHeight: number;
}

function simulateAir(launch: LaunchState, air: Air): AirPhase {
  let p: Vec3 = { x: 0, y: 0, z: 0 };
  let v: Vec3 = { ...launch.velocity };
  let time = 0;
  let step = 0;
  let maxHeight = 0;
  const points: Vec3[] = [{ ...p }];

  const advance = (pos: Vec3, vel: Vec3, t: number, dt: number) => {
    const spinAt = (offset: number) => launch.spin * Math.exp(-(t + offset) / SPIN_DECAY_TIME);
    const a1 = acceleration(pos, vel, launch.axis, spinAt(0), air);
    const p2 = { x: pos.x + (vel.x * dt) / 2, y: pos.y + (vel.y * dt) / 2, z: pos.z + (vel.z * dt) / 2 };
    const v2 = { x: vel.x + (a1.x * dt) / 2, y: vel.y + (a1.y * dt) / 2, z: vel.z + (a1.z * dt) / 2 };
    const a2 = acceleration(p2, v2, launch.axis, spinAt(dt / 2), air);
    const p3 = { x: pos.x + (v2.x * dt) / 2, y: pos.y + (v2.y * dt) / 2, z: pos.z + (v2.z * dt) / 2 };
    const v3 = { x: vel.x + (a2.x * dt) / 2, y: vel.y + (a2.y * dt) / 2, z: vel.z + (a2.z * dt) / 2 };
    const a3 = acceleration(p3, v3, launch.axis, spinAt(dt / 2), air);
    const p4 = { x: pos.x + v3.x * dt, y: pos.y + v3.y * dt, z: pos.z + v3.z * dt };
    const v4 = { x: vel.x + a3.x * dt, y: vel.y + a3.y * dt, z: vel.z + a3.z * dt };
    const a4 = acceleration(p4, v4, launch.axis, spinAt(dt), air);
    return {
      position: {
        x: pos.x + (dt / 6) * (vel.x + 2 * v2.x + 2 * v3.x + v4.x),
        y: pos.y + (dt / 6) * (vel.y + 2 * v2.y + 2 * v3.y + v4.y),
        z: pos.z + (dt / 6) * (vel.z + 2 * v2.z + 2 * v3.z + v4.z),
      },
      velocity: {
        x: vel.x + (dt / 6) * (a1.x + 2 * a2.x + 2 * a3.x + a4.x),
        y: vel.y + (dt / 6) * (a1.y + 2 * a2.y + 2 * a3.y + a4.y),
        z: vel.z + (dt / 6) * (a1.z + 2 * a2.z + 2 * a3.z + a4.z),
      },
    };
  };

  while (time < MAX_AIR_TIME) {
    const next = advance(p, v, time, AIR_STEP);

    if (next.position.y <= 0 && (next.velocity.y < 0 || time > 0)) {
      // Interpolate the last step so the path ends exactly on the ground.
      const fraction = p.y > 0 ? p.y / (p.y - next.position.y) : 0;
      const last = fraction > 0 ? advance(p, v, time, AIR_STEP * fraction) : { position: p, velocity: v };
      const landing = { x: last.position.x, y: 0, z: last.position.z };
      time += AIR_STEP * fraction;
      points.push(landing);
      return {
        points,
        landing,
        velocity: last.velocity,
        spin: launch.spin * Math.exp(-time / SPIN_DECAY_TIME),
        flightTime: time,
        maxHeight,
      };
    }

    p = next.position;
    v = next.velocity;
    time += AIR_STEP;
    step += 1;
    if (p.y > maxHeight) maxHeight = p.y;
    if (step % SAMPLE_EVERY === 0) points.push({ ...p });
  }

  const landing = { x: p.x, y: 0, z: p.z };
  points.push(landing);
  return {
    points,
    landing,
    velocity: v,
    spin: launch.spin * Math.exp(-time / SPIN_DECAY_TIME),
    flightTime: time,
    maxHeight,
  };
}

const TURF: Record<
  GroundFirmness,
  { restitution: number; compliance: number; friction: number; rollDeceleration: number }
> = {
  soft: { restitution: 0.8, compliance: 1.3, friction: 0.45, rollDeceleration: 3.2 },
  normal: { restitution: 1, compliance: 1, friction: 0.4, rollDeceleration: 2.4 },
  firm: { restitution: 1.12, compliance: 0.8, friction: 0.37, rollDeceleration: 1.8 },
};

interface GroundPoint extends Vec3 {
  t: number;
}

/**
 * Bounces then roll, in the vertical plane of the landing direction.
 * Bounce follows Penner, "The run of a golf ball" (Can. J. Phys. 2002): the
 * turf deforms, so the ball rebounds as if from a surface tilted towards it by
 * an angle that grows with impact speed and steepness. Backspin then either
 * slides (checks, can back up) or grips into rolling.
 */
function simulateGround(
  landing: Vec3,
  velocity: Vec3,
  backspin: number,
  firmness: GroundFirmness
): GroundPoint[] {
  const turf = TURF[firmness];
  const points: GroundPoint[] = [{ ...landing, t: 0 }];

  const horizontal = Math.hypot(velocity.x, velocity.z);
  if (horizontal < 0.01 && Math.abs(velocity.y) < 0.01) return points;
  const dirX = horizontal > 0.01 ? velocity.x / horizontal : 1;
  const dirZ = horizontal > 0.01 ? velocity.z / horizontal : 0;

  // 1D along the landing direction (s) plus height (h).
  let s = 0;
  let time = 0;
  let forward = horizontal; // m/s along the landing direction, can go negative
  let down = Math.max(-velocity.y, 0); // m/s into the ground
  let omega = backspin; // rad/s, + = backspin

  const push = (distance: number, height: number) =>
    points.push({
      x: landing.x + dirX * distance,
      y: height,
      z: landing.z + dirZ * distance,
      t: time,
    });

  for (let bounce = 0; bounce < 8; bounce += 1) {
    const impactSpeed = Math.hypot(forward, down);
    const impactAngle = Math.atan2(down, Math.abs(forward));
    const tilt =
      degToRad(15.4) * (impactSpeed / 18.6) * (impactAngle / degToRad(44.4)) * turf.compliance;
    const direction = forward >= 0 ? 1 : -1;
    const along = Math.abs(forward);

    // Velocity relative to the tilted turf surface.
    const tangential = along * Math.cos(tilt) - down * Math.sin(tilt);
    const normal = along * Math.sin(tilt) + down * Math.cos(tilt);
    const restitution =
      clamp(0.51 - 0.0375 * normal + 0.000903 * normal * normal, 0.12, 0.51) * turf.restitution;
    const spin = omega * direction; // backspin relative to travel direction

    const criticalFriction =
      (2 * (tangential + BALL_RADIUS * spin)) / (7 * (1 + restitution) * Math.max(normal, 0.001));
    let outTangential: number;
    let outSpin: number;
    if (turf.friction < criticalFriction) {
      // Slides for the whole contact.
      outTangential = tangential - turf.friction * normal * (1 + restitution);
      outSpin = spin - ((5 * turf.friction) / (2 * BALL_RADIUS)) * normal * (1 + restitution);
    } else {
      // Grips and leaves rolling.
      outTangential = (5 * tangential - 2 * BALL_RADIUS * spin) / 7;
      outSpin = -outTangential / BALL_RADIUS;
    }
    const outNormal = restitution * normal;

    forward = direction * (outTangential * Math.cos(tilt) - outNormal * Math.sin(tilt));
    const up = outTangential * Math.sin(tilt) + outNormal * Math.cos(tilt);
    omega = outSpin * direction;

    if (up < 0.7) break;

    // Ballistic hop. Speeds are low enough that drag is negligible.
    const hopTime = (2 * up) / GRAVITY;
    const steps = Math.max(2, Math.ceil(hopTime / GROUND_STEP));
    for (let i = 1; i <= steps; i += 1) {
      const t = (hopTime * i) / steps;
      time += hopTime / steps;
      push(s + forward * t, Math.max(up * t - 0.5 * GRAVITY * t * t, 0));
    }
    s += forward * hopTime;
    down = up;
  }

  // Roll out. Remaining backspin (or topspin) settles into rolling first.
  let rollSpeed = (5 * forward - 2 * BALL_RADIUS * omega) / 7;
  const sign = rollSpeed >= 0 ? 1 : -1;
  rollSpeed = Math.abs(rollSpeed);
  while (rollSpeed > 0.05 && time < 60) {
    const dt = Math.min(GROUND_STEP, rollSpeed / turf.rollDeceleration);
    s += sign * (rollSpeed * dt - 0.5 * turf.rollDeceleration * dt * dt);
    rollSpeed -= turf.rollDeceleration * dt;
    time += dt;
    push(s, 0);
  }

  if (points.length === 1) push(s, 0);
  return points;
}

interface MetricFlight {
  air: AirPhase;
  ground: GroundPoint[];
  launch: LaunchState;
  landingAngle: number;
  landingSpeed: number;
}

function simulateMetric(input: BallFlightInput): MetricFlight {
  const conditions = { ...getDefaultConditions(), ...input.conditions };
  const launch = getLaunchState(input);
  const air = simulateAir(launch, getAir(conditions));

  const horizontal = Math.hypot(air.velocity.x, air.velocity.z);
  const landingAngle = radToDeg(Math.atan2(-air.velocity.y, horizontal));
  const landingSpeed = Math.hypot(horizontal, air.velocity.y);

  // Backspin component about the horizontal axis across the landing direction.
  const dirX = horizontal > 0.01 ? air.velocity.x / horizontal : 1;
  const dirZ = horizontal > 0.01 ? air.velocity.z / horizontal : 0;
  const backspin = air.spin * (launch.axis.x * -dirZ + launch.axis.z * dirX);

  const ground = simulateGround(air.landing, air.velocity, backspin, conditions.firmness);
  return { air, ground, launch, landingAngle, landingSpeed };
}

export function calculateBallFlight(
  input: BallFlightInput,
  useMetric: boolean = false
): BallFlightResult {
  const { air, ground, launch, landingAngle, landingSpeed } = simulateMetric(input);
  const length = (meters: number) => (useMetric ? meters : metersToYards(meters));
  const rest = ground[ground.length - 1];

  return {
    carry: length(Math.max(0, air.landing.x)),
    total: length(rest.x),
    maxHeight: length(air.maxHeight),
    landingAngle: Math.round(landingAngle),
    offline: length(rest.z),
    carryOffline: length(air.landing.z),
    flightTime: Math.round(air.flightTime * 10) / 10,
    trajectory: air.points.map((p) => ({ x: length(p.x), y: length(p.y), z: length(p.z) })),
    ground: ground.map((p) => ({ x: length(p.x), y: length(p.y), z: length(p.z), t: p.t })),
    spinAxis: Math.round(launch.spinAxisDeg * 10) / 10,
    totalSpin: Math.round(launch.totalSpinRpm),
    sideSpin: Math.round(launch.sideSpinRpm),
    landingSpeed: useMetric ? landingSpeed : msToMph(landingSpeed),
  };
}

/** One standard deviation of shot-to-shot variation by player level. */
const DISPERSION_SIGMA: Record<
  DispersionLevel,
  { ballSpeed: number; launchAngle: number; face: number; path: number; spin: number }
> = {
  // ballSpeed and spin are fractions of the input, angles are degrees.
  tour: { ballSpeed: 0.01, launchAngle: 0.8, face: 1.0, path: 1.2, spin: 0.06 },
  low: { ballSpeed: 0.016, launchAngle: 1.2, face: 1.6, path: 1.8, spin: 0.09 },
  mid: { ballSpeed: 0.025, launchAngle: 1.8, face: 2.4, path: 2.6, spin: 0.12 },
  high: { ballSpeed: 0.035, launchAngle: 2.5, face: 3.4, path: 3.5, spin: 0.16 },
};

function createRandom(seed: number) {
  let state = seed >>> 0 || 1;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Box-Muller
  return () => {
    const u = Math.max(uniform(), 1e-9);
    const v = uniform();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

function fitEllipses(points: { x: number; z: number }[]): DispersionEllipse[] {
  const n = points.length;
  if (n === 0) return [];
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const meanZ = points.reduce((sum, p) => sum + p.z, 0) / n;
  let sxx = 0;
  let szz = 0;
  let sxz = 0;
  for (const p of points) {
    sxx += (p.x - meanX) ** 2;
    szz += (p.z - meanZ) ** 2;
    sxz += (p.x - meanX) * (p.z - meanZ);
  }
  const divisor = Math.max(n - 1, 1);
  sxx /= divisor;
  szz /= divisor;
  sxz /= divisor;

  // Principal axes of the 2x2 covariance matrix.
  const rotation = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const mean = (sxx + szz) / 2;
  const spread = Math.sqrt(((sxx - szz) / 2) ** 2 + sxz * sxz);
  const alongX = Math.sqrt(Math.max(mean + spread, 0));
  const alongZ = Math.sqrt(Math.max(mean - spread, 0));

  return ([1, 2] as const).map((sigma) => ({
    sigma,
    centerX: meanX,
    centerZ: meanZ,
    semiX: alongX * sigma,
    semiZ: alongZ * sigma,
    rotation,
  }));
}

export interface DispersionOptions {
  count?: number;
  seed?: number;
  level?: DispersionLevel;
}

/**
 * Landing pattern for repeated attempts at the same shot. The noise is seeded,
 * so the same inputs always give the same pattern.
 */
export function simulateDispersion(
  input: BallFlightInput,
  useMetric: boolean = false,
  { count = 40, seed = 20260101, level = "mid" }: DispersionOptions = {}
): DispersionResult {
  const sigma = DISPERSION_SIGMA[level];
  const gaussian = createRandom(seed);
  const length = (meters: number) => (useMetric ? meters : metersToYards(meters));
  const points: DispersionResult["points"] = [];

  for (let i = 0; i < count; i += 1) {
    const shot: BallFlightInput = {
      ...input,
      ballSpeed: input.ballSpeed * (1 + gaussian() * sigma.ballSpeed),
      launchAngle: Math.max(input.launchAngle + gaussian() * sigma.launchAngle, 0.5),
      clubFaceAngle: input.clubFaceAngle + gaussian() * sigma.face,
      clubPathAngle: input.clubPathAngle + gaussian() * sigma.path,
      backspin: Math.max(input.backspin * (1 + gaussian() * sigma.spin), 300),
    };
    const { air, ground } = simulateMetric(shot);
    const rest = ground[ground.length - 1];
    points.push({
      carry: length(air.landing.x),
      offline: length(air.landing.z),
      total: length(rest.x),
      totalOffline: length(rest.z),
    });
  }

  return {
    points,
    ellipses: fitEllipses(points.map((p) => ({ x: p.carry, z: p.offline }))),
  };
}

export function getDefaultInputs(): BallFlightInput {
  return {
    ballSpeed: 150,
    clubSpeed: 100,
    launchAngle: 12,
    clubFaceAngle: 0,
    clubPathAngle: 0,
    backspin: 2500,
  };
}

export function getInputRanges() {
  return {
    ballSpeed: { min: 80, max: 200, step: 1 },
    clubSpeed: { min: 50, max: 140, step: 1 },
    launchAngle: { min: 0, max: 30, step: 0.5 },
    clubFaceAngle: { min: -10, max: 10, step: 0.5 },
    clubPathAngle: { min: -10, max: 10, step: 0.5 },
    backspin: { min: 1000, max: 10000, step: 100 },
  };
}

export function getConditionRanges() {
  return {
    windSpeed: { min: 0, max: 15, step: 0.5 }, // m/s
    windDirection: { min: 0, max: 345, step: 15 }, // degrees
    altitude: { min: 0, max: 3000, step: 50 }, // m
    temperature: { min: -5, max: 40, step: 1 }, // °C
  };
}

export { metersToYards, yardsToMeters, mphToMs, msToMph, SEA_LEVEL_DENSITY };
