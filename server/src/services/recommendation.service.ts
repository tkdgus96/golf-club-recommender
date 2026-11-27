import { IGolfClub } from "../interfaces/IGolfClub";
import { ClubType } from "../enums/club-enums";

export interface QuizAnswers {
  focusArea: string;
  problem: string;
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

export interface ScoreBreakdown {
  focusPenalty: number;
  skill: number;
  budget: number;
  swingSpeed: number;
  goals: number;
  currentClubFit: number;
  baselineFit: number;
}

export interface RecommendationConfidence {
  score: number;
  level: "low" | "medium" | "high";
  components: {
    modelFit: number;
    dataQuality: number;
    signalStrength: number;
  };
}

export interface ScoredClub {
  club: IGolfClub;
  score: number;
  reasons: ReasonItem[];
  scoreBreakdown: ScoreBreakdown;
  confidence: RecommendationConfidence;
}

export interface RecommendationSet {
  driver: ScoredClub | null;
  fairwayWood: ScoredClub | null;
  hybrid: ScoredClub | null;
  ironSet: ScoredClub | null;
  wedge: ScoredClub | null;
  putter: ScoredClub | null;
  totalPrice: number;
  options: {
    driver: ScoredClub[];
    fairwayWood: ScoredClub[];
    hybrid: ScoredClub[];
    ironSet: ScoredClub[];
    wedge: ScoredClub[];
    putter: ScoredClub[];
  };
}

const SKILL_ORDER = ["beginner", "intermediate", "advanced", "professional"];

const SWING_SPEED_TO_FLEX: Record<string, string[]> = {
  slow: ["ladies", "senior"],
  moderate: ["senior", "regular"],
  fast: ["regular", "stiff"],
  very_fast: ["stiff", "extra_stiff"],
};

interface CarryProfile {
  low: number;
  mid: number;
  high: number;
}

const SWING_SPEED_TO_CARRY_PROFILE: Record<string, CarryProfile> = {
  slow: { low: 165, mid: 190, high: 215 },
  moderate: { low: 190, mid: 225, high: 255 },
  fast: { low: 220, mid: 255, high: 285 },
  very_fast: { low: 245, mid: 282, high: 315 },
};

const SKILL_TARGET_DISPERSION: Record<string, number> = {
  beginner: 34,
  intermediate: 26,
  advanced: 19,
  professional: 14,
};

const BASELINE_ALIGNMENT_SPLIT: Record<
  NonNullable<QuizAnswers["fittingGoal"]>,
  { carry: number; dispersion: number }
> = {
  distance: { carry: 0.7, dispersion: 0.3 },
  fairway_hit: { carry: 0.35, dispersion: 0.65 },
  dispersion: { carry: 0.3, dispersion: 0.7 },
  scoring_gain: { carry: 0.5, dispersion: 0.5 },
};

const GOAL_WEIGHT_PROFILE: Record<
  NonNullable<QuizAnswers["fittingGoal"]>,
  { skill: number; budget: number; swing: number; goals: number; baseline: number }
> = {
  distance: { skill: 18, budget: 14, swing: 18, goals: 30, baseline: 20 },
  fairway_hit: { skill: 22, budget: 12, swing: 18, goals: 28, baseline: 20 },
  dispersion: { skill: 22, budget: 8, swing: 22, goals: 28, baseline: 20 },
  scoring_gain: { skill: 26, budget: 16, swing: 16, goals: 22, baseline: 20 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getConfidenceLevel(score: number): "low" | "medium" | "high" {
  if (score >= 0.78) return "high";
  if (score >= 0.56) return "medium";
  return "low";
}

function skillDistance(a: string, b: string): number {
  const idxA = SKILL_ORDER.indexOf(a);
  const idxB = SKILL_ORDER.indexOf(b);
  if (idxA === -1 || idxB === -1) return 3;
  return Math.abs(idxA - idxB);
}

function toFiniteNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeClubText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const GENERIC_MODEL_TOKENS = new Set([
  "driver",
  "drivers",
  "iron",
  "irons",
  "wedge",
  "wedges",
  "hybrid",
  "putter",
  "set",
  "wood",
  "fairway",
  "club",
  "clubs",
  "golf",
  "my",
  "current",
  "the",
]);

function extractModelTokens(value: string): string[] {
  return normalizeClubText(value)
    .split(" ")
    .filter((token) => token.length >= 3 && !GENERIC_MODEL_TOKENS.has(token));
}

function getCarryProfile(swingSpeed: string): CarryProfile {
  return SWING_SPEED_TO_CARRY_PROFILE[swingSpeed] ?? SWING_SPEED_TO_CARRY_PROFILE.moderate;
}

function getTargetCarry(
  fittingGoal: NonNullable<QuizAnswers["fittingGoal"]>,
  carryProfile: CarryProfile
): number {
  if (fittingGoal === "distance") return carryProfile.high - 2;
  if (fittingGoal === "dispersion" || fittingGoal === "fairway_hit") {
    return carryProfile.mid - 3;
  }
  return carryProfile.mid + 2;
}

function getTargetDispersion(
  skillLevel: string,
  fittingGoal: NonNullable<QuizAnswers["fittingGoal"]>
): number {
  const base = SKILL_TARGET_DISPERSION[skillLevel] ?? 26;
  if (fittingGoal === "distance") return base + 3;
  if (fittingGoal === "dispersion" || fittingGoal === "fairway_hit") {
    return Math.max(8, base - 2);
  }
  return Math.max(8, base - 1);
}

function scoreClub(club: IGolfClub, answers: QuizAnswers): ScoredClub {
  let score = 0;
  const reasons: ReasonItem[] = [];
  const scoreBreakdown: ScoreBreakdown = {
    focusPenalty: 0,
    skill: 0,
    budget: 0,
    swingSpeed: 0,
    goals: 0,
    currentClubFit: 0,
    baselineFit: 0,
  };

  const fittingGoal = answers.fittingGoal || "scoring_gain";
  const weights = GOAL_WEIGHT_PROFILE[fittingGoal];

  // 0. Focus area penalty to strongly discourage irrelevant categories.
  if (answers.focusArea && answers.focusArea !== "full_set") {
    if (answers.focusArea === "driver" && club.clubType !== ClubType.DRIVER) {
      scoreBreakdown.focusPenalty = -100;
      score += scoreBreakdown.focusPenalty;
    }
    if (answers.focusArea === "iron" && club.clubType !== ClubType.IRON_SET) {
      scoreBreakdown.focusPenalty = -100;
      score += scoreBreakdown.focusPenalty;
    }
    if (answers.focusArea === "wedge" && club.clubType !== ClubType.WEDGE) {
      scoreBreakdown.focusPenalty = -100;
      score += scoreBreakdown.focusPenalty;
    }
  }

  // 1. Skill level match (weighted)
  const skillMatch = club.skillLevels.includes(answers.skillLevel);
  if (skillMatch) {
    scoreBreakdown.skill = weights.skill;
    reasons.push({ key: "skillMatch", params: { skillLevel: answers.skillLevel } });
  } else {
    const minDist = Math.min(
      ...club.skillLevels.map((sl) => skillDistance(sl, answers.skillLevel))
    );
    if (minDist === 1) {
      scoreBreakdown.skill = weights.skill * (20 / 30);
      reasons.push({ key: "closeSkillMatch" });
    } else {
      scoreBreakdown.skill = 5 * (weights.skill / 30);
    }
  }
  score += scoreBreakdown.skill;

  // 2. Budget fit (weighted)
  const price = Number(club.price);
  if (price >= answers.budgetMin && price <= answers.budgetMax) {
    scoreBreakdown.budget = weights.budget;
    reasons.push({ key: "withinBudget" });
  } else if (price < answers.budgetMin) {
    scoreBreakdown.budget = weights.budget * 0.75;
    reasons.push({ key: "underBudget" });
  } else if (price <= answers.budgetMax * 1.2) {
    scoreBreakdown.budget = weights.budget * 0.5;
    reasons.push({ key: "slightlyOverBudget" });
  } else {
    scoreBreakdown.budget = weights.budget * 0.1;
  }
  score += scoreBreakdown.budget;

  // 3. Swing speed compatibility (weighted)
  const idealFlexes = SWING_SPEED_TO_FLEX[answers.swingSpeed] || ["regular"];
  const flexMatch = club.shaftFlex.some((f) => idealFlexes.includes(f));
  const speedMatch = club.swingSpeedRange.includes(answers.swingSpeed);

  if (speedMatch && flexMatch) {
    scoreBreakdown.swingSpeed = weights.swing;
    reasons.push({ key: "greatSwingSpeedMatch" });
  } else if (speedMatch || flexMatch) {
    scoreBreakdown.swingSpeed = weights.swing * 0.6;
    reasons.push({ key: "compatibleSwingSpeed" });
  } else {
    scoreBreakdown.swingSpeed = weights.swing * 0.15;
  }
  score += scoreBreakdown.swingSpeed;

  // 4. Current club similarity penalty (weighted)
  const currentClubInput = (answers.currentClub || "").trim();
  if (currentClubInput.length > 0) {
    const normalizedCurrent = normalizeClubText(currentClubInput);
    const normalizedCandidate = normalizeClubText(`${club.brand} ${club.name}`);
    const currentTokens = extractModelTokens(currentClubInput);
    const tokenHits = currentTokens.filter((token) =>
      normalizedCandidate.includes(token)
    ).length;
    const overlapRatio = currentTokens.length > 0 ? tokenHits / currentTokens.length : 0;
    const exactLikeMatch =
      normalizedCurrent.length >= 4 &&
      (normalizedCandidate.includes(normalizedCurrent) ||
        normalizedCurrent.includes(normalizedCandidate));

    if (exactLikeMatch || (currentTokens.length >= 2 && overlapRatio >= 0.7)) {
      scoreBreakdown.currentClubFit = -10;
      reasons.push({ key: "sameAsCurrentClub" });
    } else if (currentTokens.length >= 2 && overlapRatio >= 0.45) {
      scoreBreakdown.currentClubFit = -4;
      reasons.push({ key: "similarToCurrentClub" });
    }
  }
  score += scoreBreakdown.currentClubFit;

  // 5. Improvement goals and problem mapping (weighted)
  const goals = [...(answers.improvementGoals || [])];

  if (answers.problem === "slice") goals.push("forgiveness", "accuracy");
  if (answers.problem === "hook") goals.push("control", "workability");
  if (answers.problem === "distance") goals.push("distance");
  if (answers.problem === "consistency") goals.push("forgiveness", "consistency");
  if (answers.problem === "launch") goals.push("distance");

  let goalScore = 0;
  let goalCount = 0;

  if (goals.includes("distance")) {
    goalScore += club.distanceRating;
    goalCount++;
    if (club.distanceRating >= 8) {
      reasons.push({ key: "excellentDistance", params: { rating: club.distanceRating } });
    }
  }
  if (goals.includes("accuracy")) {
    goalScore += club.accuracyRating;
    goalCount++;
    if (club.accuracyRating >= 8) {
      reasons.push({ key: "excellentAccuracy", params: { rating: club.accuracyRating } });
    }
  }
  if (goals.includes("consistency") || goals.includes("forgiveness")) {
    goalScore += club.forgivenessRating;
    goalCount++;
    if (club.forgivenessRating >= 8) {
      reasons.push({ key: "veryForgiving", params: { rating: club.forgivenessRating } });
    }
  }

  const balancedAverage =
    (club.distanceRating + club.accuracyRating + club.forgivenessRating) / 3;
  const avgGoalScore = goalCount > 0 ? goalScore / goalCount : balancedAverage;

  scoreBreakdown.goals = (avgGoalScore / 10) * weights.goals;
  score += scoreBreakdown.goals;

  // 6. Baseline carry/dispersion alignment (weighted)
  const baselineCarry = toFiniteNumber(answers.baselineCarry);
  const baselineDispersion = toFiniteNumber(answers.baselineDispersion);
  const hasBaselineInputs =
    baselineCarry !== null &&
    baselineDispersion !== null &&
    baselineCarry > 0 &&
    baselineDispersion > 0;

  if (hasBaselineInputs) {
    const currentCarry = Number(baselineCarry);
    const currentDispersion = Number(baselineDispersion);
    const carryProfile = getCarryProfile(answers.swingSpeed);
    const targetCarry = getTargetCarry(fittingGoal, carryProfile);
    const targetDispersion = getTargetDispersion(answers.skillLevel, fittingGoal);
    const carryTolerance = Math.max(24, carryProfile.high - carryProfile.low);
    const dispersionTolerance = 16;
    const split = BASELINE_ALIGNMENT_SPLIT[fittingGoal];

    const projectedCarry = currentCarry + (club.distanceRating - 5.5) * 5.2;
    const controlRating = (club.accuracyRating + club.forgivenessRating) / 2;
    const projectedDispersion = clamp(
      currentDispersion - (controlRating - 5.5) * 2.3,
      4,
      70
    );

    const carryFit = clamp(1 - Math.abs(projectedCarry - targetCarry) / carryTolerance, 0, 1);
    const dispersionFit = clamp(
      1 - Math.abs(projectedDispersion - targetDispersion) / dispersionTolerance,
      0,
      1
    );
    const baselineAlignment = carryFit * split.carry + dispersionFit * split.dispersion;
    scoreBreakdown.baselineFit = baselineAlignment * weights.baseline;

    const projectedCarryDelta = projectedCarry - currentCarry;
    const projectedDispersionDelta = projectedDispersion - currentDispersion;

    if (projectedCarryDelta >= 4) {
      reasons.push({
        key: "baselineCarryGain",
        params: { yards: Math.round(projectedCarryDelta) },
      });
    }
    if (projectedDispersionDelta <= -2) {
      reasons.push({
        key: "baselineDispersionTighten",
        params: { yards: Math.round(Math.abs(projectedDispersionDelta)) },
      });
    }
  } else {
    // Keep ranking stable for older profiles that don't have baseline metrics yet.
    scoreBreakdown.baselineFit = weights.baseline * 0.5;
  }

  score += scoreBreakdown.baselineFit;

  const roundedScore = Math.round(score * 10) / 10;

  // Confidence model:
  // - modelFit: normalized recommendation score
  // - dataQuality: source confidence carried from imported/seeded data
  // - signalStrength: density/quality of matching reasons and no hard mismatch
  const modelFit = clamp(roundedScore / 100, 0, 1);
  const dataQuality = clamp(
    typeof club.dataConfidence === "number" ? Number(club.dataConfidence) : 0.65,
    0.1,
    1
  );
  const reasonDensity = clamp(reasons.length / 6, 0, 1);
  const signalStrength = clamp(
    reasonDensity * 0.65 + (avgGoalScore / 10) * 0.35,
    0,
    1
  );

  let confidenceScore =
    modelFit * 0.45 + dataQuality * 0.4 + signalStrength * 0.15;

  if (scoreBreakdown.focusPenalty < 0) {
    confidenceScore *= 0.5;
  }

  confidenceScore = clamp(confidenceScore, 0.05, 0.99);
  confidenceScore = Math.round(confidenceScore * 100) / 100;

  return {
    club,
    score: roundedScore,
    reasons,
    scoreBreakdown: {
      focusPenalty: Math.round(scoreBreakdown.focusPenalty * 10) / 10,
      skill: Math.round(scoreBreakdown.skill * 10) / 10,
      budget: Math.round(scoreBreakdown.budget * 10) / 10,
      swingSpeed: Math.round(scoreBreakdown.swingSpeed * 10) / 10,
      goals: Math.round(scoreBreakdown.goals * 10) / 10,
      currentClubFit: Math.round(scoreBreakdown.currentClubFit * 10) / 10,
      baselineFit: Math.round(scoreBreakdown.baselineFit * 10) / 10,
    },
    confidence: {
      score: confidenceScore,
      level: getConfidenceLevel(confidenceScore),
      components: {
        modelFit: Math.round(modelFit * 100) / 100,
        dataQuality: Math.round(dataQuality * 100) / 100,
        signalStrength: Math.round(signalStrength * 100) / 100,
      },
    },
  };
}

export function getRecommendations(
  clubs: IGolfClub[],
  answers: QuizAnswers
): RecommendationSet {
  const scored = clubs.map((club) => scoreClub(club, answers));

  // Filter out negative scores (mismatched categories)
  const validScored = scored.filter((s) => s.score > 0);
  validScored.sort((a, b) => b.score - a.score);

  const pickTop = (type: ClubType, limit: number = 5): ScoredClub[] =>
    validScored.filter((s) => s.club.clubType === type).slice(0, limit);

  const options = {
    driver: pickTop(ClubType.DRIVER),
    fairwayWood: pickTop(ClubType.FAIRWAY_WOOD),
    hybrid: pickTop(ClubType.HYBRID),
    ironSet: pickTop(ClubType.IRON_SET),
    wedge: pickTop(ClubType.WEDGE),
    putter: pickTop(ClubType.PUTTER),
  };

  const driver = options.driver[0] ?? null;
  const fairwayWood = options.fairwayWood[0] ?? null;
  const hybrid = options.hybrid[0] ?? null;
  const ironSet = options.ironSet[0] ?? null;
  const wedge = options.wedge[0] ?? null;
  const putter = options.putter[0] ?? null;

  const parts = [driver, fairwayWood, hybrid, ironSet, wedge, putter];
  const totalPrice = parts.reduce((sum, p) => sum + (p ? Number(p.club.price) : 0), 0);

  return {
    driver,
    fairwayWood,
    hybrid,
    ironSet,
    wedge,
    putter,
    totalPrice,
    options,
  };
}

export function getTopClubsByType(
  clubs: IGolfClub[],
  answers: QuizAnswers,
  type: ClubType,
  limit: number = 5
): ScoredClub[] {
  const scored = clubs
    .filter((c) => c.clubType === type)
    .map((club) => scoreClub(club, answers))
    .filter((s) => s.score > 0);

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}
