
export const ClubType = {
  DRIVER: "driver",
  FAIRWAY_WOOD: "fairway_wood",
  HYBRID: "hybrid",
  IRON_SET: "iron_set",
  WEDGE: "wedge",
  PUTTER: "putter",
} as const;

export type ClubType = (typeof ClubType)[keyof typeof ClubType];

export const CLUB_TYPE_LABELS: Record<ClubType, string> = {
  [ClubType.DRIVER]: "Driver",
  [ClubType.FAIRWAY_WOOD]: "Fairway Wood",
  [ClubType.HYBRID]: "Hybrid",
  [ClubType.IRON_SET]: "Iron Set",
  [ClubType.WEDGE]: "Wedge",
  [ClubType.PUTTER]: "Putter",
};

export interface GolfClub {
  id: number;
  name: string;
  brand: string;
  clubType: ClubType;
  price: number;
  skillLevels: string[];
  shaftFlex: string[];
  loft: string;
  description: string;
  descriptions: Record<string, string> | null;
  imageUrl: string;
  swingSpeedRange: string[];
  forgivenessRating: number;
  distanceRating: number;
  accuracyRating: number;
  sourceName?: string | null;
  sourceUrl?: string | null;
  sourceUpdatedAt?: string | null;
  dataConfidence?: number | null;
}

export interface ClubsResponse {
  clubs: GolfClub[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface QuizAnswers {
  focusArea?: string; // Optional for backward compatibility, but used in new flow
  problem?: string;
  fittingGoal?: "distance" | "fairway_hit" | "dispersion" | "scoring_gain";
  skillLevel: string;
  swingSpeed: string;
  currentClub?: string;
  baselineCarry?: number;
  baselineDispersion?: number;
  budgetMin: number;
  budgetMax: number;
  playingFrequency: string;
  height: string;
  strength: string;
  improvementGoals: string[];
}

export interface ReasonItem {
  key: string;
  params?: Record<string, string | number>;
}

export interface ScoredClub {
  club: GolfClub;
  score: number;
  reasons: ReasonItem[];
  scoreBreakdown: {
    focusPenalty: number;
    skill: number;
    budget: number;
    swingSpeed: number;
    goals: number;
    currentClubFit: number;
    baselineFit: number;
  };
  confidence: {
    score: number;
    level: "low" | "medium" | "high";
    components: {
      modelFit: number;
      dataQuality: number;
      signalStrength: number;
    };
  };
}

export interface RecommendationSet {
  driver: ScoredClub | null;
  fairwayWood: ScoredClub | null;
  hybrid: ScoredClub | null;
  ironSet: ScoredClub | null;
  wedge: ScoredClub | null;
  putter: ScoredClub | null;
  totalPrice: number;
  options?: {
    driver: ScoredClub[];
    fairwayWood: ScoredClub[];
    hybrid: ScoredClub[];
    ironSet: ScoredClub[];
    wedge: ScoredClub[];
    putter: ScoredClub[];
  };
}

export interface ClubFilters {
  type?: string;
  brand?: string;
  skillLevel?: string;
  minPrice?: number;
  maxPrice?: number;
  search?: string;
  page?: number;
  limit?: number;
}

export interface Shaft {
  id: string;
  vendor: string;
  title: string;
  category: number;
  applications: string[];
  x: number;
  y: number;
  weight: number;
  flex: string;
  tip: string;
  butt: string;
  torque: string;
  launch: string;
  spin: string;
  type: string;
  imageUrl?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  dataConfidence?: number | null;
  /** Stock (OEM-supplied) driver shafts. Empty torque/launch/spin = not published. */
  isStock?: boolean;
  stockOem?: string | null;
  stockFamily?: string | null;
  stockYear?: number | null;
  stockMarket?: string | null;
  stockHeads?: string[] | null;
  stockType?: "proprietary" | "made_for" | "real_deal" | "unknown" | null;
  stockTypeEvidence?: string | null;
  flexLabel?: string | null;
  kickPoint?: string | null;
}

export interface ShaftsResponse {
  shafts: Shaft[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ShaftFilters {
  vendor?: string;
  flex?: string;
  category?: number;
  application?: string;
  type?: string;
  minWeight?: number;
  maxWeight?: number;
  minTorque?: number;
  maxTorque?: number;
  search?: string;
  page?: number;
  limit?: number;
}

export type GroundFirmness = "soft" | "normal" | "firm";

export interface FlightConditions {
  /** Wind speed near the ground (about 5 m up), m/s. */
  windSpeed: number;
  /** Degrees. 0 = headwind, 90 = from the left blowing right, 180 = tailwind. */
  windDirection: number;
  /** Metres above sea level. */
  altitude: number;
  /** Air temperature, °C. */
  temperature: number;
  firmness: GroundFirmness;
}

export interface BallFlightInput {
  ballSpeed: number;
  clubSpeed: number;
  launchAngle: number;
  clubFaceAngle: number;
  clubPathAngle: number;
  backspin: number;
  conditions?: Partial<FlightConditions>;
}

/**
 * Axes: x = down range, y = up, z = lateral (+ right).
 * Distances are yards or metres, speeds mph or m/s, per the unit system asked for.
 */
export interface BallFlightResult {
  /** Down-range distance at first landing. */
  carry: number;
  /** Down-range distance where the ball comes to rest. */
  total: number;
  maxHeight: number;
  landingAngle: number;
  /** Lateral position at rest. */
  offline: number;
  /** Lateral position at first landing. */
  carryOffline: number;
  /** Air time in seconds. */
  flightTime: number;
  /** Air phase only, uniform time step, last point is the first landing. */
  trajectory: { x: number; y: number; z: number }[];
  /** Bounces and roll after the first landing. t = seconds since landing. Last point = rest. */
  ground: { x: number; y: number; z: number; t: number }[];
  /** Degrees. + = tilted right (fade/slice for a right-hander). */
  spinAxis: number;
  /** rpm at launch. */
  totalSpin: number;
  /** rpm at launch. + = curves right. */
  sideSpin: number;
  landingSpeed: number;
}

export type DispersionLevel = "tour" | "low" | "mid" | "high";

export interface DispersionEllipse {
  sigma: 1 | 2;
  /** Down-range centre. */
  centerX: number;
  /** Lateral centre (+ right). */
  centerZ: number;
  /** Semi-axis along the ellipse's own x axis (down range before rotation). */
  semiX: number;
  /** Semi-axis along the ellipse's own z axis (lateral before rotation). */
  semiZ: number;
  /** Radians. Angle of the ellipse x axis from down range, turning towards +z (right). */
  rotation: number;
}

export interface DispersionResult {
  /** carry/offline = first landing, total/totalOffline = at rest. */
  points: { carry: number; offline: number; total: number; totalOffline: number }[];
  /** Fitted to the first-landing points. */
  ellipses: DispersionEllipse[];
}

export interface ShotData {
  ballSpeed: number;
  launchAngle: number;
  spinRate: number;
  carry: number;
}

export interface RangeValue {
  low: number;
  mid: number;
  high: number;
}

export type ComparisonUncertaintyReason =
  | "differentMakers"
  | "lowDataConfidence"
  | "largeSpecGap"
  | "calibrated"
  | "missingSpecs"
  | "torqueEstimated"
  | "driverStudiesApplied"
  | "stockFlexSofter"
  | "stockFlexFirmer"
  | "stockFlexUnmeasured"
  | "stockUnverified"
  | "stockVersion";

/**
 * Ranges for the change from the current to the target shaft. Centres and
 * widths come from server/src/seed/research/coefficient-evidence.json and
 * stock-vs-aftermarket-evidence.json: shafts mainly move the average
 * direction (torque), distance moves 0-10 yd and spin moves in different
 * directions for different golfers.
 */
export interface ComparisonRanges {
  /** mph */
  ballSpeed: RangeValue;
  /** degrees */
  launch: RangeValue;
  /** rpm */
  spin: RangeValue;
  /** yards */
  carry: RangeValue;
  /** yards, average left-right shift of the shot; + = right */
  lateralShift: RangeValue;
  /** yards, change in distance from the target line; negative = closer */
  lateralMiss: RangeValue;
  /** false when no face/path was given, so lateralMiss assumes a straight shot */
  directionKnown: boolean;
  /** percent change in shot-to-shot spread; negative = tighter */
  dispersionPct: RangeValue;
  /** yards, half-width of the band */
  dispersionBand: { current: number; predictedLow: number; predictedHigh: number };
  withinNoise: {
    ballSpeed: boolean;
    carry: boolean;
    spin: boolean;
    dispersion: boolean;
    lateral: boolean;
  };
  uncertaintyReasons: ComparisonUncertaintyReason[];
}

export interface ComparisonResult {
  ranges: ComparisonRanges;
  ballSpeedChange: number;
  launchAngleChange: number;
  spinRateChange: number;
  carryChange: number;
  predictedBallSpeed: number;
  predictedLaunchAngle: number;
  predictedSpinRate: number;
  predictedCarry: number;
  clubFaceAngleChange: number;
  clubPathAngleChange: number;
  predictedClubFaceAngle: number;
  predictedClubPathAngle: number;
  currentFaceToPath: number;
  predictedFaceToPath: number;
  faceToPathChange: number;
  currentOffline: number;
  predictedOffline: number;
  offlineChange: number;
  offlineAbsChange: number;
  startLineOfflineDelta: number;
  curvatureOfflineDelta: number;
  dispersionBandCurrent: number;
  dispersionBandPredicted: number;
  dispersionBandChange: number;
  predictedCarryLow: number;
  predictedCarryHigh: number;
  carryP10: number;
  carryP50: number;
  carryP90: number;
  predictedOfflineLeft: number;
  predictedOfflineRight: number;
  offlineP10: number;
  offlineP50: number;
  offlineP90: number;
  expectedStrokesCurrent: number;
  expectedStrokesPredicted: number;
  expectedStrokesDelta: number;
  modelConfidence: number;
  recommendation: "better" | "neutral" | "worse";
  recommendationReason: string;
  distanceRating: number;
  accuracyRating: number;
}

export interface ShaftModelCalibration {
  ballSpeedBias: number;
  launchAngleBias: number;
  spinRateBias: number;
  faceAngleBias: number;
  pathAngleBias: number;
  dispersionBias: number;
}

export interface SavedBag {
  id: string;
  label: string;
  createdAt: string;
  answers: QuizAnswers;
  results: RecommendationSet;
}

export interface CompareHistoryEntry {
  id: string;
  createdAt: string;
  application: string;
  currentShaftId: string;
  currentShaftName: string;
  targetShaftId: string;
  targetShaftName: string;
  recommendation: "better" | "neutral" | "worse";
  expectedStrokesDelta: number;
  modelConfidence: number;
  carryChange: number;
  offlineAbsChange: number;
}

export interface RetailOffer {
  retailer: string;
  price: number;
  inStock: boolean;
  availability: "in_stock" | "limited" | "out_of_stock";
  purchaseUrl: string;
  lastCheckedAt: string;
}

export interface ClubOffersResponse {
  clubId: number;
  clubName: string;
  offers: RetailOffer[];
  bestOffer: RetailOffer;
  checkedAt: string;
}

export interface BundleOffersResponse {
  itemCount: number;
  items: Array<{
    clubId: number;
    clubName: string;
    offers: RetailOffer[];
    bestOffer: RetailOffer;
  }>;
  retailerTotals: Array<{
    retailer: string;
    total: number;
    allInStock: boolean;
  }>;
  bestBundle: {
    retailer: string;
    total: number;
    allInStock: boolean;
  };
  checkedAt: string;
}

export interface FitPlanSnapshot {
  id: string;
  title: string;
  totalPrice: number;
  avgConfidence: number;
  expectedCarryDelta: number;
  expectedDispersionDelta: number;
  expectedStrokesDelta: number;
  tradeoff: string;
  avoid: string;
  shaftCue?: string;
  clubPreview: string[];
}

export interface FitChatContext {
  answers?: Partial<QuizAnswers>;
  selectedPlan?: FitPlanSnapshot | null;
  alternatePlan?: FitPlanSnapshot | null;
  intent?: number;
  scenario?: string;
}

export interface FitChatResponse {
  answer: string;
  followUps: string[];
  mode: "llm" | "fallback";
}
