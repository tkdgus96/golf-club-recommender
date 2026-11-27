import type {
  Shaft,
  BallFlightInput,
  ComparisonRanges,
  ComparisonResult,
  ComparisonUncertaintyReason,
  RangeValue,
  ShaftModelCalibration,
} from "../types";
import { calculateBallFlight, metersToYards } from "./ballFlight";

export type { ComparisonResult };

export type ShaftApplication =
  | "driver"
  | "fairway_wood"
  | "hybrid"
  | "iron"
  | "wedge"
  | "putter";

export interface ComparisonOptions {
  application?: ShaftApplication;
  calibration?: Partial<ShaftModelCalibration>;
}

interface ApplicationCoefficients {
  /** Share of the start direction set by the face rather than the path */
  startLineFaceWeight: number;
  /** Target distance for non-tee shots, yards (an assumption, not data) */
  idealCarry: number;
  /** The shaft studies used here were run with this club type */
  studied: boolean;
}

const FLEX_SCALE: Record<string, number> = {
  L: 1,
  A: 1.5,
  R2: 2,
  R: 2.5,
  R1: 2.5,
  SR: 3,
  S: 3.5,
  X: 4,
  TX: 4.5,
};

const LAUNCH_SCALE: Record<string, number> = {
  Low: 1,
  "Low-Mid": 1.5,
  "Mid-Low": 1.5,
  Mid: 2,
  "Mid-High": 2.5,
  High: 3,
};

const SPIN_SCALE: Record<string, number> = {
  Low: 1,
  "Low-Mid": 1.5,
  "Mid-Low": 1.5,
  Mid: 2,
  "Mid-High": 2.5,
  High: 3,
};

/*
 * Start direction: Wood, Henrikson & Broadie 2018 measured the ball starting
 * 0.76 x the face angle for a driver and 0.69 for a 7-iron. Fairway wood and
 * hybrid are interpolated by loft; the wedge value extends the trend and the
 * putter value is not modelled from data.
 * All shaft stiffness and torque studies used drivers; other clubs reuse the
 * driver effects unscaled and say so in the result. The mass effect has its
 * own iron value (Yang et al. 2024, 7-iron).
 */
const APPLICATION_COEFFICIENTS: Record<ShaftApplication, ApplicationCoefficients> = {
  driver: { startLineFaceWeight: 0.76, idealCarry: 255, studied: true },
  fairway_wood: { startLineFaceWeight: 0.74, idealCarry: 225, studied: false },
  hybrid: { startLineFaceWeight: 0.72, idealCarry: 205, studied: false },
  iron: { startLineFaceWeight: 0.69, idealCarry: 175, studied: false },
  wedge: { startLineFaceWeight: 0.66, idealCarry: 115, studied: false },
  putter: { startLineFaceWeight: 0.9, idealCarry: 20, studied: false },
};

const DEFAULT_CALIBRATION: ShaftModelCalibration = {
  ballSpeedBias: 0,
  launchAngleBias: 0,
  spinRateBias: 0,
  faceAngleBias: 0,
  pathAngleBias: 0,
  dispersionBias: 0,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, digits: number = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function getFlexValue(flex: string): number {
  return FLEX_SCALE[flex] ?? 2.5;
}

function getLaunchValue(launch: string): number {
  return LAUNCH_SCALE[launch] ?? 2;
}

function getSpinValue(spin: string): number {
  return SPIN_SCALE[spin] ?? 2;
}

function parseTorque(torque: string): number {
  return Number.parseFloat(torque) || 4.0;
}

function getDataConfidence(shaft: Shaft): number {
  return clamp(
    typeof shaft.dataConfidence === "number" ? Number(shaft.dataConfidence) : 0.75,
    0.2,
    1
  );
}

function normalizeCalibration(
  calibration?: Partial<ShaftModelCalibration>
): ShaftModelCalibration {
  return {
    ballSpeedBias: calibration?.ballSpeedBias ?? DEFAULT_CALIBRATION.ballSpeedBias,
    launchAngleBias:
      calibration?.launchAngleBias ?? DEFAULT_CALIBRATION.launchAngleBias,
    spinRateBias: calibration?.spinRateBias ?? DEFAULT_CALIBRATION.spinRateBias,
    faceAngleBias: calibration?.faceAngleBias ?? DEFAULT_CALIBRATION.faceAngleBias,
    pathAngleBias: calibration?.pathAngleBias ?? DEFAULT_CALIBRATION.pathAngleBias,
    dispersionBias:
      calibration?.dispersionBias ?? DEFAULT_CALIBRATION.dispersionBias,
  };
}

function getStartLineAngle(
  faceAngle: number,
  pathAngle: number,
  faceWeight: number
): number {
  return faceAngle * faceWeight + pathAngle * (1 - faceWeight);
}

/*
 * Typical left-right spread of tee shots (1 standard deviation of the
 * direction angle, measured from the target line to where the ball stops).
 * Broadie 2008 "Assessing Golfer Performance Using Golfmetrics" Table 1,
 * from measured rounds; groups by the golfer's 75th-percentile drive:
 *   PGA Tour 297 yd 4.0 deg, Am1 248 yd 5.4, Am2 237 yd 6.4, Am3 216 yd 8.1.
 * Longer hitters are straighter in angle. Below 216 yd the Am2-Am3 slope is
 * extended and capped at 9 deg; the R&A 2009 amateur driving report (90% of
 * drives within 14 deg) puts a normal SD near 8.5 deg.
 * Shaft specs are deliberately not in here: in controlled studies neither
 * torque (MacKenzie et al. 2018) nor stiffness (Betzler et al. 2012) changed
 * shot-to-shot spread.
 * Sources: server/src/seed/research/dispersion-strokes-evidence.json
 */
const SPREAD_BY_DISTANCE: [number, number][] = [
  [216, 8.1],
  [237, 6.4],
  [248, 5.4],
  [297, 4.0],
];

function spreadDegrees(totalYards: number): number {
  const table = SPREAD_BY_DISTANCE;
  if (totalYards <= table[0][0]) {
    const slope = (table[0][1] - table[1][1]) / (table[1][0] - table[0][0]);
    return Math.min(9, table[0][1] + (table[0][0] - totalYards) * slope);
  }
  for (let i = 1; i < table.length; i++) {
    if (totalYards <= table[i][0]) {
      const [d0, s0] = table[i - 1];
      const [d1, s1] = table[i];
      return s0 + ((totalYards - d0) / (d1 - d0)) * (s1 - s0);
    }
  }
  return table[table.length - 1][1];
}

/** 1-SD left-right spread in yards for a shot that finishes `totalYards` out */
function getDispersionBand(totalYards: number, calibration: ShaftModelCalibration): number {
  const degrees = spreadDegrees(totalYards);
  return Math.max(1, totalYards * Math.tan((degrees * Math.PI) / 180) + calibration.dispersionBias);
}

/*
 * Expected strokes to hole out, PGA Tour, from Broadie 2012 "Assessing
 * Golfer Performance on the PGA TOUR" (Interfaces 42(2)) Table B.1, built
 * from ShotLink 2003-2010. Columns: distance yd, fairway, rough, recovery.
 * These are tour values; the app uses them to compare two shafts for the
 * same golfer, not as that golfer's score.
 */
const STROKES_TABLE: [number, number, number, number][] = [
  [10, 2.18, 2.34, 3.45], [20, 2.4, 2.59, 3.51], [30, 2.52, 2.7, 3.57], [40, 2.6, 2.78, 3.71],
  [50, 2.66, 2.87, 3.79], [60, 2.7, 2.91, 3.83], [70, 2.72, 2.93, 3.84], [80, 2.75, 2.96, 3.84],
  [90, 2.77, 2.99, 3.82], [100, 2.8, 3.02, 3.8], [120, 2.85, 3.08, 3.78], [140, 2.91, 3.15, 3.8],
  [160, 2.98, 3.23, 3.81], [180, 3.08, 3.31, 3.82], [200, 3.19, 3.42, 3.87], [220, 3.32, 3.53, 3.92],
  [240, 3.45, 3.64, 3.97], [260, 3.58, 3.74, 4.03], [280, 3.69, 3.83, 4.1], [300, 3.78, 3.9, 4.2],
  [320, 3.84, 3.95, 4.31], [340, 3.88, 4.02, 4.44], [360, 3.95, 4.11, 4.56], [380, 4.03, 4.21, 4.66],
  [400, 4.11, 4.3, 4.75],
];

type Lie = "fairway" | "rough" | "recovery";

function strokesFrom(distanceYards: number, lie: Lie): number {
  const column = lie === "fairway" ? 1 : lie === "rough" ? 2 : 3;
  const d = clamp(distanceYards, STROKES_TABLE[0][0], STROKES_TABLE[STROKES_TABLE.length - 1][0]);
  for (let i = 1; i < STROKES_TABLE.length; i++) {
    if (d <= STROKES_TABLE[i][0]) {
      const a = STROKES_TABLE[i - 1];
      const b = STROKES_TABLE[i];
      return a[column] + ((d - a[0]) / (b[0] - a[0])) * (b[column] - a[column]);
    }
  }
  return STROKES_TABLE[STROKES_TABLE.length - 1][column];
}

/*
 * Lie by distance from the centre line. Derived here, not published: with a
 * normal miss distribution, these edges reproduce Broadie & Ko 2009's
 * measured lie rates for both their 80-golfer (5.5 deg; 53.7% fairway, 11.6%
 * recovery, 1.8% penalty) and 100-golfer (7.9 deg; 43.9%, 22.5%, 7.8%).
 * Both imply a fairway about 32 yd wide, the usual tour width.
 */
const FAIRWAY_HALF_WIDTH = 16;
const ROUGH_EDGE = 31;
const PENALTY_EDGE = 51;

/** Par-4 length assumed for tee shots (Broadie: 400 yd = 3.99, 450 yd = 4.13 from the tee) */
const TEE_HOLE_YARDS = 420;

// Standard-normal sample points and weights for averaging over the spread
const NORMAL_POINTS = [-2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4];
const NORMAL_WEIGHTS = (() => {
  const raw = NORMAL_POINTS.map((z) => Math.exp((-z * z) / 2));
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((w) => w / sum);
})();

/**
 * Expected strokes to hole out after this shot, averaged over the golfer's
 * left-right spread. Tee shots play a 420 yd par 4; other clubs aim at a
 * green `idealCarry` away, using the fairway column near the green.
 */
function estimateExpectedStrokes(
  application: ShaftApplication,
  totalYards: number,
  offlineYards: number,
  spreadYards: number,
  profile: ApplicationCoefficients
): number {
  const isTeeShot = application === "driver" || application === "fairway_wood";
  const target = isTeeShot ? TEE_HOLE_YARDS : profile.idealCarry;
  let expected = 0;
  NORMAL_POINTS.forEach((z, i) => {
    const lateral = Math.abs(offlineYards + z * spreadYards);
    const remaining = Math.hypot(target - totalYards, lateral);
    let strokes: number;
    if (lateral > PENALTY_EDGE) {
      // Penalty-area drop: the shot, one penalty stroke, then from the rough
      strokes = 2 + strokesFrom(remaining, "rough");
    } else {
      const lie: Lie =
        lateral <= FAIRWAY_HALF_WIDTH ? "fairway" : lateral <= ROUGH_EDGE ? "rough" : "recovery";
      strokes = 1 + strokesFrom(remaining, isTeeShot ? lie : lie === "recovery" ? "rough" : lie);
    }
    expected += strokes * NORMAL_WEIGHTS[i];
  });
  return roundTo(expected, 2);
}

/*
 * Shaft effects. Every number below comes from
 * server/src/seed/research/coefficient-evidence.json (average effects) and
 * server/src/seed/research/response-spread-evidence.json (how much golfers
 * differ). Signs assume a right-handed golfer.
 *
 * Units: per flex step stiffer (L, A, R, S, X are four steps), per degree of
 * torque higher, per gram heavier, per launch-label step higher.
 *
 * Stiffness. Average: Betzler et al. 2012; MacKenzie & Boucher 2015, 2017;
 * Worobets & Stefanyshyn 2012. Between-golfer SD per step: MacKenzie &
 * Boucher 2015/2017 (33 golfers, R vs X counted as 2 steps), SD back-calculated
 * as |mean| x sqrt(n) / t; delivered loft 0.39 +- 2.03 deg is reported directly.
 * Loft converts to launch x0.8 and spin x280 rpm per degree (MacKenzie 2015
 * worked example). Ball speed = clubhead speed x 1.45.
 * Torque. MacKenzie, Henrikson, MacDonald & Hillier 2018: 40 golfers, 2.8 vs
 * 8.8 deg shafts of equal stiffness and mass, divided by the 6 deg gap. Face
 * opens 0.17 deg per degree (34 of 40 golfers the same way).
 * Mass. Driver: Haeufle et al. 2012 (22 g, 10 of 12 golfers unchanged).
 * Irons: Yang et al. 2024 (7-iron, 77 vs 114 g, about -0.06 mph ball speed
 * per gram). Spread: 0.06 mph clubhead per gram from Haeufle's range.
 * Launch label. Joyce et al. 2012/2014/2016 (one lab, mass confounded):
 * +0.5 deg per step, treated as uncertain by +-0.5 deg. Spin labels have no
 * measured meaning: centre 0, SD 150 rpm per step.
 * Swing speed: not scaled. Only a simulation (MacKenzie 2011) shows smaller
 * stiffness effects at slow speeds; torque effects showed no relation to
 * speed or handicap (strongest r = -0.21).
 */
const FLEX_EFFECT = { ballSpeedPct: -0.1, launch: -0.15, spin: -55, face: 0 };
const FLEX_GOLFER_SD = { ballSpeed: 0.6, launch: 0.8, spin: 280, face: 0.7 };
const TORQUE_EFFECT = { ballSpeed: 0, launch: 0.064, spin: 22, face: 0.17 };
const TORQUE_GOLFER_SD = { ballSpeed: 0.4, launch: 0.18, spin: 64, face: 0.21 };
const LABEL_EFFECT = { launch: 0.5, launchSd: 0.5, spinSd: 150 };

const MASS_BALL_SPEED_PER_GRAM: Record<ShaftApplication, number> = {
  driver: 0,
  fairway_wood: 0,
  hybrid: 0,
  iron: -0.06,
  wedge: -0.06,
  putter: 0,
};
/** mph of ball speed per gram, between golfers (0.06 clubhead x 1.45) */
const MASS_GOLFER_SD_PER_GRAM = 0.087;

/** Largest differences the studies tested; beyond these the effects are extrapolated */
const STUDIED_RANGE = { flexSteps: 4, torque: 6, grams: 37 };

/** Share of golfers inside each range: 80%, i.e. +-1.28 standard deviations */
const RANGE_Z = 1.28;

/*
 * Torque by weight class, for shafts whose maker does not publish it.
 * Computed from this app's own data: 883 driver shafts with both weight and
 * torque published (server/src/seed/research/stock-shafts.json and the
 * aftermarket seed files). Stock shafts run 0.3-0.55 deg higher than
 * aftermarket shafts of the same weight.
 */
const TORQUE_BY_WEIGHT: { grams: number; stock: number; aftermarket: number; sd: number }[] = [
  { grams: 30, stock: 6.92, aftermarket: 6.92, sd: 0.52 },
  { grams: 40, stock: 6.37, aftermarket: 7.01, sd: 1.0 },
  { grams: 50, stock: 5.03, aftermarket: 4.48, sd: 0.76 },
  { grams: 60, stock: 3.92, aftermarket: 3.44, sd: 0.57 },
  { grams: 70, stock: 3.34, aftermarket: 3.04, sd: 0.41 },
  { grams: 80, stock: 2.78, aftermarket: 2.76, sd: 0.32 },
];

function estimateTorque(shaft: Shaft): { torque: number; sd: number } {
  const grams = Number(shaft.weight) || 60;
  const row =
    TORQUE_BY_WEIGHT.find((entry) => grams < entry.grams + 10) ??
    TORQUE_BY_WEIGHT[TORQUE_BY_WEIGHT.length - 1];
  return { torque: shaft.isStock ? row.stock : row.aftermarket, sd: row.sd };
}

/*
 * How far apart two flex letters really are. Measured butt frequency
 * (server/src/seed/research/flex-cpm-evidence.json):
 * - One letter step is about 12 cpm (Hireko 2019, 151 models R to S 11.8,
 *   51 models S to X 11.5; Graphite Design 11.8-12.3).
 * - Two different shafts with the same letter and weight class differ by
 *   about 6-7.5 cpm SD, i.e. 0.5-0.6 step; a different maker adds little
 *   (maker means differ by only 4-6 cpm SD).
 * - Japanese-market stock shafts measured in their own heads against
 *   aftermarket shafts of the same letter and weight class (17 pairs):
 *   stock was 12.4 cpm softer on average (SD 5.5), about one step.
 *   PING's Tour stock shafts ran the other way, about one step firmer.
 *   No measured data exists for US-market stock shafts, so for those the
 *   offset is left at zero with a one-step SD.
 * - Stated torque is not comparable either: 16 shafts all listed near 4.0
 *   measured 3.8-6.8 deg (mean +0.53, SD 0.73; Hireko).
 */
const FLEX_LABEL_SD_STEPS = { sameMaker: 0.5, differentMaker: 0.6 };
const STATED_TORQUE_SD = 0.73;

function stockFlexOffset(shaft: Shaft): { steps: number; sd: number } {
  if (!shaft.isStock) return { steps: 0, sd: 0 };
  const market = shaft.stockMarket ?? "";
  const pingTour = /ping/i.test(shaft.stockOem ?? "") && /tour/i.test(shaft.title);
  if (market === "US") return { steps: 0, sd: 1 };
  return pingTour ? { steps: 1, sd: 0.45 } : { steps: -1, sd: 0.45 };
}

/*
 * Within-golfer shot-to-shot variation, used to decide whether a change could
 * be seen in a fitting. MacKenzie 2015 recommends about 10 swings per setup;
 * a change smaller than one standard error of 10 shots cannot be told apart.
 * Ball speed SD about 1 m/s = 2.2 mph (Joyce et al. 2012).
 */
const SHOTS_PER_SETUP = 10;
const BALL_SPEED_SHOT_SD = 2.2;

/** One name per shaft maker, so "Mitsubishi Chemical" and "Mitsubishi" match. */
function shaftMaker(vendor: string): string {
  const name = vendor.toLowerCase();
  if (name.includes("mitsubishi")) return "mitsubishi";
  if (name.includes("project x") || name.includes("true temper")) return "truetemper";
  if (name.includes("ust") || name.includes("mamiya")) return "ust";
  return name.replace(/[^a-z0-9]/g, "");
}

function spansZero(range: RangeValue) {
  return range.low < 0 && range.high > 0;
}

function rangeOf(mid: number, sd: number, digits = 1): RangeValue {
  const half = RANGE_Z * sd;
  return {
    low: roundTo(mid - half, digits),
    mid: roundTo(mid, digits),
    high: roundTo(mid + half, digits),
  };
}

/** Standard deviations by source, so carry can combine them consistently */
interface SourceSd {
  ballSpeed: number;
  launch: number;
  spin: number;
  face: number;
}

const sumSq = (values: number[]) => Math.sqrt(values.reduce((total, v) => total + v * v, 0));

export interface ShotData {
  ballSpeed: number;
  launchAngle: number;
  spinRate: number;
  carry: number;
}

export interface ClubData {
  clubSpeed: number;
  clubFaceAngle: number;
  clubPathAngle: number;
  attackAngle: number;
  backspin: number;
}

const isMissing = (value: string | null | undefined) => value == null || String(value).trim() === "";

interface ResolvedSpecs {
  torque: number;
  /** 1 SD of the torque value itself: estimated from weight class, or catalogue spread */
  torqueSd: number;
  torqueEstimated: boolean;
  launch: number | null;
  spin: number | null;
  /** effective flex on the app's letter scale, after the stock offset */
  flex: number;
  flexSd: number;
}

function resolveSpecs(shaft: Shaft): ResolvedSpecs {
  const estimated = isMissing(shaft.torque) ? estimateTorque(shaft) : null;
  const offset = stockFlexOffset(shaft);
  return {
    torque: estimated ? estimated.torque : parseTorque(shaft.torque),
    torqueSd: estimated ? estimated.sd : STATED_TORQUE_SD,
    torqueEstimated: Boolean(estimated),
    launch: isMissing(shaft.launch) ? null : getLaunchValue(shaft.launch),
    spin: isMissing(shaft.spin) ? null : getSpinValue(shaft.spin),
    flex: getFlexValue(shaft.flex) + offset.steps,
    flexSd: offset.sd,
  };
}

export function compareShafts(
  shotData: ShotData,
  currentShaft: Shaft,
  targetShaft: Shaft,
  isMetric: boolean = false,
  baseDelivery: Pick<ClubData, "clubFaceAngle" | "clubPathAngle"> = {
    clubFaceAngle: 0,
    clubPathAngle: 0,
  },
  options: ComparisonOptions = {}
): ComparisonResult {
  const application = options.application ?? "driver";
  const profile = APPLICATION_COEFFICIENTS[application];
  const calibration = normalizeCalibration(options.calibration);
  const carryYards = isMetric ? metersToYards(shotData.carry) : shotData.carry;

  const current = resolveSpecs(currentShaft);
  const target = resolveSpecs(targetShaft);
  const sameMaker = shaftMaker(currentShaft.vendor) === shaftMaker(targetShaft.vendor);

  const weightDiff = Number(targetShaft.weight) - Number(currentShaft.weight);
  const flexDiff = target.flex - current.flex;
  const torqueDiff = target.torque - current.torque;
  const launchLabelDiff =
    current.launch != null && target.launch != null ? target.launch - current.launch : 0;
  const labelMissing =
    current.launch == null || target.launch == null || current.spin == null || target.spin == null;

  // Uncertainty in the spec differences themselves (1 SD). The same shaft
  // on both sides has no label uncertainty: it is literally the same part.
  const sameShaft = currentShaft.id === targetShaft.id;
  const flexDiffSd = sameShaft ? 0 : Math.hypot(
    sameMaker ? FLEX_LABEL_SD_STEPS.sameMaker : FLEX_LABEL_SD_STEPS.differentMaker,
    current.flexSd,
    target.flexSd
  );
  const torqueDiffSd = sameShaft ? 0 : Math.hypot(current.torqueSd, target.torqueSd);
  // Launch labels are brand-internal; across brands or when missing, a full step either way
  const labelDiffSd = !sameShaft && (!sameMaker || labelMissing) ? 1 : 0;

  // --- Average changes ------------------------------------------------------
  const ballSpeedChange = roundTo(
    weightDiff * MASS_BALL_SPEED_PER_GRAM[application] +
      (flexDiff * FLEX_EFFECT.ballSpeedPct * shotData.ballSpeed) / 100 +
      torqueDiff * TORQUE_EFFECT.ballSpeed +
      calibration.ballSpeedBias,
    1
  );
  const launchAngleChange = roundTo(
    (flexDiff * FLEX_EFFECT.launch +
      torqueDiff * TORQUE_EFFECT.launch +
      launchLabelDiff * (sameMaker ? LABEL_EFFECT.launch : 0)) +
      calibration.launchAngleBias,
    1
  );
  const spinRateChange = Math.round(
    flexDiff * FLEX_EFFECT.spin + torqueDiff * TORQUE_EFFECT.spin + calibration.spinRateBias
  );
  const clubFaceAngleChange = roundTo(
    flexDiff * FLEX_EFFECT.face + torqueDiff * TORQUE_EFFECT.face + calibration.faceAngleBias,
    1
  );
  // No study links shaft specs to club path
  const clubPathAngleChange = roundTo(calibration.pathAngleBias, 1);

  // --- Standard deviations by source ------------------------------------------
  // Golfers respond differently (between-golfer SD per unit), and the spec
  // difference itself is uncertain; both widen the range. A source with an
  // uncertain amount contributes amount^2 x (effect^2 + golferSd^2).
  const varianceFor = (amount: number, amountSd: number, effect: number, golferSd: number) =>
    amount * amount * golferSd * golferSd + amountSd * amountSd * (effect * effect + golferSd * golferSd);
  const sourceSd = (
    amount: number,
    amountSd: number,
    effect: SourceSd,
    golfer: SourceSd,
    scale: SourceSd
  ): SourceSd => ({
    ballSpeed: Math.sqrt(varianceFor(amount, amountSd, effect.ballSpeed, golfer.ballSpeed)) * scale.ballSpeed,
    launch: Math.sqrt(varianceFor(amount, amountSd, effect.launch, golfer.launch)) * scale.launch,
    spin: Math.sqrt(varianceFor(amount, amountSd, effect.spin, golfer.spin)) * scale.spin,
    face: Math.sqrt(varianceFor(amount, amountSd, effect.face, golfer.face)) * scale.face,
  });
  const scale: SourceSd = { ballSpeed: 1, launch: 1, spin: 1, face: 1 };
  const flexBallSpeedEffect = (FLEX_EFFECT.ballSpeedPct * shotData.ballSpeed) / 100;
  const sources: SourceSd[] = [
    sourceSd(
      flexDiff,
      flexDiffSd,
      { ...FLEX_EFFECT, ballSpeed: flexBallSpeedEffect },
      FLEX_GOLFER_SD,
      scale
    ),
    sourceSd(torqueDiff, torqueDiffSd, TORQUE_EFFECT, TORQUE_GOLFER_SD, scale),
    {
      ballSpeed: Math.abs(weightDiff) * MASS_GOLFER_SD_PER_GRAM,
      launch: 0,
      spin: 0,
      face: 0,
    },
    {
      ballSpeed: 0,
      launch: Math.hypot(
        Math.abs(launchLabelDiff) * LABEL_EFFECT.launchSd,
        labelDiffSd * LABEL_EFFECT.launch
      ),
      spin:
        (Math.abs(
          current.spin != null && target.spin != null ? target.spin - current.spin : 0
        ) +
          labelDiffSd) *
        LABEL_EFFECT.spinSd,
      face: 0,
    },
  ];

  // --- Flights -------------------------------------------------------------------
  const predictedClubFaceAngle = roundTo(clamp(baseDelivery.clubFaceAngle + clubFaceAngleChange, -10, 10), 1);
  const predictedClubPathAngle = roundTo(clamp(baseDelivery.clubPathAngle + clubPathAngleChange, -10, 10), 1);
  const predictedBallSpeed = roundTo(clamp(shotData.ballSpeed + ballSpeedChange, 80, 200), 1);
  const predictedLaunchAngle = roundTo(clamp(shotData.launchAngle + launchAngleChange, 0, 30), 1);
  const predictedSpinRate = Math.round(clamp(shotData.spinRate + spinRateChange, 1000, 6500));

  const currentFlightInput: BallFlightInput = {
    ballSpeed: shotData.ballSpeed,
    clubSpeed: shotData.ballSpeed * 0.67,
    launchAngle: shotData.launchAngle,
    clubFaceAngle: baseDelivery.clubFaceAngle,
    clubPathAngle: baseDelivery.clubPathAngle,
    backspin: shotData.spinRate,
  };
  const targetFlightInput: BallFlightInput = {
    ballSpeed: predictedBallSpeed,
    clubSpeed: predictedBallSpeed * 0.67,
    launchAngle: predictedLaunchAngle,
    clubFaceAngle: predictedClubFaceAngle,
    clubPathAngle: predictedClubPathAngle,
    backspin: predictedSpinRate,
  };
  const currentFlight = calculateBallFlight(currentFlightInput, false);
  const targetFlight = calculateBallFlight(targetFlightInput, false);

  // Sensitivities of this shot, from the flight model
  const probe = (patch: Partial<BallFlightInput>) => calculateBallFlight({ ...currentFlightInput, ...patch }, false);
  const carryPerMph = probe({ ballSpeed: shotData.ballSpeed + 1 }).carry - currentFlight.carry;
  const carryPerDegree = probe({ launchAngle: shotData.launchAngle + 1 }).carry - currentFlight.carry;
  const carryPerRpm = (probe({ backspin: shotData.spinRate + 100 }).carry - currentFlight.carry) / 100;
  const yardsPerFaceDegree = Math.abs(
    probe({ clubFaceAngle: baseDelivery.clubFaceAngle + 1 }).offline - currentFlight.offline
  );

  const carryChange = Math.round(targetFlight.carry - currentFlight.carry);
  const predictedCarry = Math.round(carryYards + carryChange);

  const currentOffline = roundTo(currentFlight.offline, 1);
  const predictedOffline = roundTo(targetFlight.offline, 1);
  const offlineChange = roundTo(predictedOffline - currentOffline, 1);
  const offlineAbsChange = roundTo(Math.abs(predictedOffline) - Math.abs(currentOffline), 1);

  const currentStartLineAngle = getStartLineAngle(
    baseDelivery.clubFaceAngle,
    baseDelivery.clubPathAngle,
    profile.startLineFaceWeight
  );
  const predictedStartLineAngle = getStartLineAngle(
    predictedClubFaceAngle,
    predictedClubPathAngle,
    profile.startLineFaceWeight
  );
  const currentStartLineOffline = calculateBallFlight(
    { ...currentFlightInput, clubFaceAngle: currentStartLineAngle, clubPathAngle: currentStartLineAngle },
    false
  ).offline;
  const predictedStartLineOffline = calculateBallFlight(
    { ...targetFlightInput, clubFaceAngle: predictedStartLineAngle, clubPathAngle: predictedStartLineAngle },
    false
  ).offline;
  const startLineOfflineDelta = roundTo(predictedStartLineOffline - currentStartLineOffline, 1);
  const curvatureOfflineDelta = roundTo(
    predictedOffline - predictedStartLineOffline - (currentOffline - currentStartLineOffline),
    1
  );

  const currentFaceToPath = roundTo(baseDelivery.clubFaceAngle - baseDelivery.clubPathAngle, 1);
  const predictedFaceToPath = roundTo(predictedClubFaceAngle - predictedClubPathAngle, 1);
  const faceToPathChange = roundTo(predictedFaceToPath - currentFaceToPath, 1);

  // Spread: shafts did not change it in controlled studies (see getDispersionBand)
  const dispersionBandCurrent = roundTo(getDispersionBand(currentFlight.total, calibration), 1);
  const dispersionBandPredicted = roundTo(getDispersionBand(targetFlight.total, calibration), 1);
  const dispersionBandChange = roundTo(dispersionBandPredicted - dispersionBandCurrent, 1);

  // --- Ranges (80% of golfers) ---------------------------------------------------
  const ballSpeedSd = sumSq(sources.map((s) => s.ballSpeed));
  const launchSd = sumSq(sources.map((s) => s.launch));
  const spinSd = sumSq(sources.map((s) => s.spin));
  const faceSd = sumSq(sources.map((s) => s.face));
  // Within one source, loft drives launch and spin together, so they add
  // before squaring; ball speed varies independently of loft.
  const carrySd = sumSq(
    sources.flatMap((s) => [s.ballSpeed * carryPerMph, s.launch * carryPerDegree + s.spin * carryPerRpm])
  );
  const lateralSd = faceSd * yardsPerFaceDegree;

  const shiftMid = predictedOffline - currentOffline;
  const lateralShift = rangeOf(shiftMid, lateralSd);
  const missFor = (shift: number) => Math.abs(currentOffline + shift) - Math.abs(currentOffline);
  const missCandidates = [missFor(lateralShift.low), missFor(lateralShift.high)];
  if (lateralShift.low < -currentOffline && lateralShift.high > -currentOffline) {
    missCandidates.push(-Math.abs(currentOffline));
  }
  const lateralMiss: RangeValue = {
    low: roundTo(Math.min(...missCandidates), 1),
    mid: roundTo(missFor(shiftMid), 1),
    high: roundTo(Math.max(...missCandidates), 1),
  };

  const carry = rangeOf(carryChange, carrySd, 0);
  const ballSpeed = rangeOf(ballSpeedChange, ballSpeedSd);
  const launch = rangeOf(launchAngleChange, launchSd);
  const spin = rangeOf(spinRateChange, spinSd, 0);
  const noChange: RangeValue = { low: 0, mid: 0, high: 0 };

  // A change smaller than one standard error of a 10-shot fitting session
  // cannot be told apart from shot-to-shot variation
  const sessionSe = (shotSd: number) => shotSd / Math.sqrt(SHOTS_PER_SETUP);
  const carryNoise = sessionSe(BALL_SPEED_SHOT_SD * Math.abs(carryPerMph));
  const lateralNoise = sessionSe(dispersionBandCurrent);

  const reasons: ComparisonUncertaintyReason[] = [];
  if (!sameMaker) reasons.push("differentMakers");
  if (Math.min(getDataConfidence(currentShaft), getDataConfidence(targetShaft)) < 0.6) {
    reasons.push("lowDataConfidence");
  }
  if (
    Math.abs(flexDiff) > STUDIED_RANGE.flexSteps ||
    Math.abs(torqueDiff) > STUDIED_RANGE.torque ||
    Math.abs(weightDiff) > STUDIED_RANGE.grams
  ) {
    reasons.push("largeSpecGap");
  }
  if (Object.values(calibration).some((value) => value !== 0)) reasons.push("calibrated");
  if (!profile.studied) reasons.push("driverStudiesApplied");
  if (current.torqueEstimated || target.torqueEstimated) reasons.push("torqueEstimated");
  if (labelMissing) reasons.push("missingSpecs");
  for (const shaft of [currentShaft, targetShaft]) {
    if (!shaft.isStock) continue;
    const offset = stockFlexOffset(shaft);
    const reason: ComparisonUncertaintyReason =
      offset.steps < 0 ? "stockFlexSofter" : offset.steps > 0 ? "stockFlexFirmer" : "stockFlexUnmeasured";
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  const stockShafts = [currentShaft, targetShaft].filter((shaft) => shaft.isStock);
  if (stockShafts.some((shaft) => shaft.stockType === "made_for")) reasons.push("stockVersion");
  if (stockShafts.some((shaft) => shaft.stockType === "unknown" || shaft.stockType === "real_deal")) {
    reasons.push("stockUnverified");
  }

  const directionKnown = baseDelivery.clubFaceAngle !== 0 || baseDelivery.clubPathAngle !== 0;
  const ranges: ComparisonRanges = {
    ballSpeed,
    launch,
    spin,
    carry,
    lateralShift,
    lateralMiss,
    directionKnown,
    dispersionPct: noChange,
    dispersionBand: {
      current: dispersionBandCurrent,
      predictedLow: dispersionBandPredicted,
      predictedHigh: dispersionBandPredicted,
    },
    withinNoise: {
      ballSpeed: Math.abs(ballSpeedChange) < sessionSe(BALL_SPEED_SHOT_SD),
      carry: spansZero(carry) && Math.abs(carryChange) < carryNoise,
      spin: spansZero(spin),
      dispersion: true,
      lateral: Math.abs(lateralMiss.mid) < lateralNoise,
    },
    uncertaintyReasons: reasons,
  };

  // --- Expected strokes and verdict ------------------------------------------------
  const expectedStrokesCurrent = estimateExpectedStrokes(
    application,
    currentFlight.total,
    currentOffline,
    dispersionBandCurrent,
    profile
  );
  const expectedStrokesPredicted = estimateExpectedStrokes(
    application,
    targetFlight.total,
    predictedOffline,
    dispersionBandPredicted,
    profile
  );
  const expectedStrokesDelta = roundTo(expectedStrokesCurrent - expectedStrokesPredicted, 2);

  // Direction leads (the clearest effect in controlled studies). A side only
  // counts when the whole range points the same way and the average change is
  // larger than a 10-shot session could miss. Without face/path the golfer's
  // usual miss is unknown, so left or right is neither better nor worse.
  const closer = directionKnown && lateralMiss.high < 0 && Math.abs(lateralMiss.mid) >= lateralNoise;
  const farther = directionKnown && lateralMiss.low > 0 && Math.abs(lateralMiss.mid) >= lateralNoise;
  const gainsDistance = carry.low > 0 && Math.abs(carryChange) >= carryNoise;
  const losesDistance = carry.high < 0 && Math.abs(carryChange) >= carryNoise;

  let recommendation: "better" | "neutral" | "worse";
  let recommendationReason: string;
  if ((closer && !losesDistance) || (gainsDistance && !farther)) {
    recommendation = "better";
    recommendationReason = closer && gainsDistance ? "betterOverall" : closer ? "moreAccuracy" : "moreDistance";
  } else if ((farther && !gainsDistance) || (losesDistance && !closer)) {
    recommendation = "worse";
    recommendationReason = farther && losesDistance ? "worseOverall" : farther ? "lessAccuracy" : "lessDistance";
  } else if (closer || farther || gainsDistance || losesDistance) {
    recommendation = "neutral";
    recommendationReason = "tradeOff";
  } else {
    recommendation = "neutral";
    recommendationReason = "withinNoise";
  }

  // Legacy ratings kept for saved history: -1, 0 or +1 from the verdict parts
  const distanceRating = gainsDistance ? 1 : losesDistance ? -1 : 0;
  const accuracyRating = closer ? 1 : farther ? -1 : 0;

  // Source quality of the specs: OEM table 0.9, retailer 0.7, low 0.5 (seed)
  const modelConfidence = roundTo(
    Math.min(getDataConfidence(currentShaft), getDataConfidence(targetShaft)),
    2
  );

  return {
    ranges,
    ballSpeedChange,
    launchAngleChange,
    spinRateChange,
    carryChange,
    predictedBallSpeed,
    predictedLaunchAngle,
    predictedSpinRate,
    predictedCarry,
    clubFaceAngleChange,
    clubPathAngleChange,
    predictedClubFaceAngle,
    predictedClubPathAngle,
    currentFaceToPath,
    predictedFaceToPath,
    faceToPathChange,
    currentOffline,
    predictedOffline,
    offlineChange,
    offlineAbsChange,
    startLineOfflineDelta,
    curvatureOfflineDelta,
    dispersionBandCurrent,
    dispersionBandPredicted,
    dispersionBandChange,
    predictedCarryLow: predictedCarry + (carry.low - carryChange),
    predictedCarryHigh: predictedCarry + (carry.high - carryChange),
    carryP10: predictedCarry + (carry.low - carryChange),
    carryP50: predictedCarry,
    carryP90: predictedCarry + (carry.high - carryChange),
    predictedOfflineLeft: roundTo(predictedOffline - RANGE_Z * dispersionBandPredicted, 1),
    predictedOfflineRight: roundTo(predictedOffline + RANGE_Z * dispersionBandPredicted, 1),
    offlineP10: roundTo(predictedOffline - RANGE_Z * dispersionBandPredicted, 1),
    offlineP50: predictedOffline,
    offlineP90: roundTo(predictedOffline + RANGE_Z * dispersionBandPredicted, 1),
    expectedStrokesCurrent,
    expectedStrokesPredicted,
    expectedStrokesDelta,
    modelConfidence,
    recommendation,
    recommendationReason,
    distanceRating,
    accuracyRating,
  };
}

export function compareShaftsFromClubData(
  clubData: ClubData,
  currentShaft: Shaft,
  targetShaft: Shaft,
  _isMetric: boolean = false,
  options: ComparisonOptions = {}
): ComparisonResult {
  const estimatedBallSpeed = clubData.clubSpeed * 1.5;
  const baseLaunch = 12 + clubData.attackAngle * 0.8;

  const shotData: ShotData = {
    ballSpeed: estimatedBallSpeed,
    launchAngle: clamp(baseLaunch, 6, 20),
    spinRate: clubData.backspin,
    carry: 0,
  };

  const flightInput: BallFlightInput = {
    ballSpeed: estimatedBallSpeed,
    clubSpeed: clubData.clubSpeed,
    launchAngle: shotData.launchAngle,
    clubFaceAngle: clubData.clubFaceAngle,
    clubPathAngle: clubData.clubPathAngle,
    backspin: clubData.backspin,
  };

  const currentFlight = calculateBallFlight(flightInput, false);
  shotData.carry = currentFlight.carry;

  return compareShafts(shotData, currentShaft, targetShaft, false, {
    clubFaceAngle: clubData.clubFaceAngle,
    clubPathAngle: clubData.clubPathAngle,
  }, options);
}

export function getDefaultShotData(): ShotData {
  return {
    ballSpeed: 150,
    launchAngle: 12,
    spinRate: 2500,
    carry: 245,
  };
}

export function getDefaultClubData(): ClubData {
  return {
    clubSpeed: 100,
    clubFaceAngle: 0,
    clubPathAngle: 0,
    attackAngle: 2,
    backspin: 2500,
  };
}

export function getShotDataRanges() {
  return {
    ballSpeed: { min: 100, max: 190, step: 1 },
    launchAngle: { min: 6, max: 20, step: 0.5 },
    spinRate: { min: 1500, max: 4000, step: 50 },
    carry: { min: 150, max: 320, step: 1 },
  };
}

export function getClubDataRanges() {
  return {
    clubSpeed: { min: 70, max: 130, step: 1 },
    clubFaceAngle: { min: -8, max: 8, step: 0.5 },
    clubPathAngle: { min: -8, max: 8, step: 0.5 },
    attackAngle: { min: -5, max: 8, step: 0.5 },
    backspin: { min: 1500, max: 4000, step: 50 },
  };
}
