import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type {
  BundleOffersResponse,
  FitPlanSnapshot,
  QuizAnswers,
  RecommendationSet,
  ScoredClub,
} from "../types";
import { useProfile } from "../contexts/ProfileContext";
import { useExperiment } from "../contexts/ExperimentContext";
import { useUnits } from "../hooks/useUnits";
import { optimizeClubSetup } from "../utils/setupOptimization";
import { getBundleOffers } from "../services/api";
import "../styles/non-home.css";
import FitAICopilot from "../components/common/FitAICopilot";

type RecommendationSlotKey =
  | "driver"
  | "fairwayWood"
  | "hybrid"
  | "ironSet"
  | "wedge"
  | "putter";

type PlanId = "safe" | "aggressive";
type ScenarioId = "calm" | "crosswind" | "soft" | "firm";

interface ScenarioPreset {
  id: ScenarioId;
  distanceBias: number;
  accuracyBias: number;
  confidenceBias: number;
  carryFactor: number;
  dispersionFactor: number;
  strokesBias: number;
}

interface PlanPreset {
  id: PlanId;
  distanceBias: number;
  accuracyBias: number;
  forgivenessBias: number;
  confidenceBias: number;
  budgetPenalty: number;
  strokesBias: number;
}

interface QuickPlan {
  id: PlanId;
  title: string;
  summary: string;
  selection: Record<RecommendationSlotKey, ScoredClub | null>;
  totalPrice: number;
  avgConfidence: number;
  expectedCarryDelta: number;
  expectedDispersionDelta: number;
  expectedStrokesDelta: number;
  why: string[];
  tradeoff: string;
  avoid: string;
  shaftCue: string;
  clubPreview: string[];
  planScore: number;
}

const SLOT_ORDER: Array<{ key: RecommendationSlotKey }> = [
  { key: "driver" },
  { key: "fairwayWood" },
  { key: "hybrid" },
  { key: "ironSet" },
  { key: "wedge" },
  { key: "putter" },
];

const SCENARIOS: ScenarioPreset[] = [
  {
    id: "calm",
    distanceBias: 0,
    accuracyBias: 0,
    confidenceBias: 0,
    carryFactor: 1,
    dispersionFactor: 1,
    strokesBias: 0,
  },
  {
    id: "crosswind",
    distanceBias: -0.03,
    accuracyBias: 0.2,
    confidenceBias: 0.08,
    carryFactor: 0.97,
    dispersionFactor: 1.22,
    strokesBias: -0.04,
  },
  {
    id: "soft",
    distanceBias: 0.08,
    accuracyBias: 0.03,
    confidenceBias: 0.02,
    carryFactor: 1.04,
    dispersionFactor: 1.04,
    strokesBias: 0.02,
  },
  {
    id: "firm",
    distanceBias: 0.03,
    accuracyBias: 0.08,
    confidenceBias: 0.03,
    carryFactor: 0.99,
    dispersionFactor: 0.92,
    strokesBias: 0.02,
  },
];

const PLAN_PRESETS: Record<PlanId, PlanPreset> = {
  safe: {
    id: "safe",
    distanceBias: 0.05,
    accuracyBias: 0.26,
    forgivenessBias: 0.2,
    confidenceBias: 0.18,
    budgetPenalty: 0.07,
    strokesBias: 0.03,
  },
  aggressive: {
    id: "aggressive",
    distanceBias: 0.24,
    accuracyBias: 0.06,
    forgivenessBias: 0.05,
    confidenceBias: 0.08,
    budgetPenalty: 0.03,
    strokesBias: 0.01,
  },
};

const MAX_OPTIONS_PER_SLOT = 5;
const MAX_VISIBLE_PLANS = 2;
const MAX_VISIBLE_CLUB_PREVIEW = 4;
const LAST_RESULTS_STORAGE_KEY = "golf-last-results-v1";
const YARDS_PER_METER = 1.09361;

const EMPTY_SELECTION: Record<RecommendationSlotKey, ScoredClub | null> = {
  driver: null,
  fairwayWood: null,
  hybrid: null,
  ironSet: null,
  wedge: null,
  putter: null,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, digits: number = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function signed(value: number, digits: number = 1): string {
  const rounded = round(value, digits);
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}`;
}

function toDistanceDisplay(valueYards: number, isMetric: boolean): number {
  return isMetric ? valueYards / YARDS_PER_METER : valueYards;
}

function signedDistance(valueYards: number, isMetric: boolean, digits: number = 1): string {
  return signed(toDistanceDisplay(valueYards, isMetric), digits);
}

function getIntentFromGoal(goal?: QuizAnswers["fittingGoal"]): number {
  if (goal === "distance") return 72;
  if (goal === "dispersion" || goal === "fairway_hit") return 28;
  return 50;
}

function getSlotCandidates(
  results: RecommendationSet,
  slot: RecommendationSlotKey
): ScoredClub[] {
  const fromOptions = (results.options?.[slot] || []).slice(0, MAX_OPTIONS_PER_SLOT);
  if (fromOptions.length > 0) return fromOptions;
  const fallback = results[slot];
  return fallback ? [fallback] : [];
}

function getDefaultBaseline(
  results: RecommendationSet
): Record<RecommendationSlotKey, ScoredClub | null> {
  return {
    driver: results.driver ?? results.options?.driver?.[0] ?? null,
    fairwayWood: results.fairwayWood ?? results.options?.fairwayWood?.[0] ?? null,
    hybrid: results.hybrid ?? results.options?.hybrid?.[0] ?? null,
    ironSet: results.ironSet ?? results.options?.ironSet?.[0] ?? null,
    wedge: results.wedge ?? results.options?.wedge?.[0] ?? null,
    putter: results.putter ?? results.options?.putter?.[0] ?? null,
  };
}

function slotLabel(
  t: (key: string, params?: Record<string, unknown>) => string,
  slot: RecommendationSlotKey
): string {
  if (slot === "fairwayWood") {
    return t("clubCategories.fairwayWood");
  }
  if (slot === "ironSet") {
    return t("clubCategories.ironSet");
  }
  return t(`clubCategories.${slot}`);
}

function getCurrentClubSlot(answers: QuizAnswers): RecommendationSlotKey | null {
  if (answers.focusArea === "driver") return "driver";
  if (answers.focusArea === "iron") return "ironSet";
  if (answers.focusArea === "wedge") return "wedge";

  const currentClub = (answers.currentClub || "").toLowerCase();
  if (!currentClub) return null;
  if (currentClub.includes("driver")) return "driver";
  if (currentClub.includes("fairway") || currentClub.includes("wood")) return "fairwayWood";
  if (currentClub.includes("hybrid") || currentClub.includes("rescue")) return "hybrid";
  if (currentClub.includes("wedge")) return "wedge";
  if (currentClub.includes("putter")) return "putter";
  if (currentClub.includes("iron")) return "ironSet";
  return "driver";
}

function buildQuickPlan({
  plan,
  intent,
  scenario,
  results,
  answers,
  baseline,
  baselineConfidence,
  isMetric,
  distanceUnit,
  translate,
}: {
  plan: PlanPreset;
  intent: number;
  scenario: ScenarioPreset;
  results: RecommendationSet;
  answers: QuizAnswers;
  baseline: Record<RecommendationSlotKey, ScoredClub | null>;
  baselineConfidence: number;
  isMetric: boolean;
  distanceUnit: string;
  translate: (key: string, params?: Record<string, unknown>) => string;
}): QuickPlan {
  const intentNorm = clamp(intent / 100, 0, 1);
  const currentClubSlot = getCurrentClubSlot(answers);
  const currentClubText = (answers.currentClub || "").trim();
  const baselineCarry = Number(answers.baselineCarry || 0);
  const baselineDispersion = Number(answers.baselineDispersion || 0);
  const hasMeasuredBaseline = baselineCarry > 0 && baselineDispersion > 0;

  const selection: Record<RecommendationSlotKey, ScoredClub | null> = {
    ...EMPTY_SELECTION,
  };

  let totalPrice = 0;
  let confidenceTotal = 0;
  let confidenceCount = 0;
  let carryDelta = 0;
  let dispersionDelta = 0;
  let planScore = 0;

  for (const { key } of SLOT_ORDER) {
    const candidates = getSlotCandidates(results, key);
    if (candidates.length === 0) {
      selection[key] = null;
      continue;
    }

    let best = candidates[0];
    let bestScore = -Infinity;

    for (const candidate of candidates) {
      const distance = clamp(candidate.club.distanceRating / 10, 0, 1);
      const accuracy = clamp(candidate.club.accuracyRating / 10, 0, 1);
      const forgiveness = clamp(candidate.club.forgivenessRating / 10, 0, 1);
      const confidence = clamp(candidate.confidence.score, 0, 1);
      const modelScore = clamp(candidate.score / 100, 0, 1);

      const distanceWeight = 0.34 + intentNorm * 0.42 + plan.distanceBias + scenario.distanceBias;
      const accuracyWeight =
        0.34 + (1 - intentNorm) * 0.42 + plan.accuracyBias + scenario.accuracyBias;
      const forgivenessWeight =
        0.15 + (1 - intentNorm) * 0.2 + plan.forgivenessBias + scenario.accuracyBias * 0.35;
      const confidenceWeight = 0.12 + plan.confidenceBias + scenario.confidenceBias;

      const budgetRange = Math.max(answers.budgetMax - answers.budgetMin, 1);
      const budgetOvershoot = Math.max(Number(candidate.club.price) - answers.budgetMax, 0);
      const budgetPenalty = (budgetOvershoot / budgetRange) * plan.budgetPenalty;

      const candidateScore =
        modelScore * 0.38 +
        distance * distanceWeight +
        accuracy * accuracyWeight +
        forgiveness * forgivenessWeight +
        confidence * confidenceWeight -
        budgetPenalty;

      if (candidateScore > bestScore) {
        bestScore = candidateScore;
        best = candidate;
      }
    }

    selection[key] = best;
    planScore += bestScore;
    totalPrice += Number(best.club.price || 0);
    confidenceTotal += best.confidence.score;
    confidenceCount += 1;

    const shouldUseUserCurrent =
      key === currentClubSlot && currentClubText.length > 0 && hasMeasuredBaseline;
    if (shouldUseUserCurrent) {
      const carryStep = (best.club.distanceRating - 5.5) * 5.2;
      const selectedControl = (best.club.accuracyRating + best.club.forgivenessRating) / 2;
      const projectedDispersion = clamp(
        baselineDispersion - (selectedControl - 5.5) * 2.3,
        4,
        70
      );
      const dispersionStep = projectedDispersion - baselineDispersion;

      carryDelta += carryStep;
      dispersionDelta += dispersionStep;
      continue;
    }

    const baselineClub = baseline[key] ?? candidates[0];
    if (baselineClub) {
      const carryStep = (best.club.distanceRating - baselineClub.club.distanceRating) * 2.6;
      const baselineControl =
        (baselineClub.club.accuracyRating + baselineClub.club.forgivenessRating) / 2;
      const selectedControl = (best.club.accuracyRating + best.club.forgivenessRating) / 2;
      const dispersionStep = (baselineControl - selectedControl) * 2.4;

      carryDelta += carryStep;
      dispersionDelta += dispersionStep;
    }
  }

  const avgConfidence = confidenceCount > 0 ? confidenceTotal / confidenceCount : 0;
  const expectedCarryDelta = round(carryDelta * scenario.carryFactor, 1);
  const expectedDispersionDelta = round(dispersionDelta * scenario.dispersionFactor, 1);

  let expectedStrokesDelta =
    expectedCarryDelta * 0.006 +
    -expectedDispersionDelta * 0.012 +
    (avgConfidence - baselineConfidence) * 0.9 +
    plan.strokesBias +
    scenario.strokesBias;

  expectedStrokesDelta += intentNorm > 0.5 && plan.id === "aggressive" ? 0.05 : 0;
  expectedStrokesDelta += intentNorm < 0.5 && plan.id === "safe" ? 0.05 : 0;
  expectedStrokesDelta = round(clamp(expectedStrokesDelta, -1.2, 1.2), 2);

  const shaftSource = selection.driver || selection.ironSet || selection.hybrid;
  const shaftCue = shaftSource
    ? (() => {
        const setup = optimizeClubSetup(shaftSource.club, answers);
        return `${setup.shaftTarget.flex}, ${setup.shaftTarget.weightRange}, ${setup.shaftTarget.launchProfile} launch`;
      })()
    : "";

  const accuracyShare = 100 - Math.round(intentNorm * 100);
  const distanceShare = Math.round(intentNorm * 100);

  const scenarioLabel = translate(`quickFit.scenarios.${scenario.id}`);
  const why = [
    translate("quickFit.why.intentSplit", {
      accuracy: accuracyShare,
      distance: distanceShare,
    }),
    translate("quickFit.why.carry", {
      carry: signedDistance(expectedCarryDelta, isMetric, 1),
      unit: distanceUnit,
      scenario: scenarioLabel,
    }),
    translate("quickFit.why.horizontalMiss", {
      trend: translate(
        `quickFit.labels.${expectedDispersionDelta <= 0 ? "tighter" : "wider"}`
      ),
      dispersion: signedDistance(expectedDispersionDelta, isMetric, 1),
      unit: distanceUnit,
      confidence: Math.round(avgConfidence * 100),
    }),
  ];

  const tradeoff = translate(`quickFit.plans.${plan.id}.tradeoff`);
  const avoid = translate(`quickFit.plans.${plan.id}.avoid`);

  const clubPreview = SLOT_ORDER.map(({ key }) => selection[key])
    .filter((club): club is ScoredClub => Boolean(club))
    .slice(0, MAX_VISIBLE_CLUB_PREVIEW)
    .map((club) => `${club.club.brand} ${club.club.name}`);

  return {
    id: plan.id,
    title: translate(`quickFit.plans.${plan.id}.title`),
    summary: translate(`quickFit.plans.${plan.id}.summary`),
    selection,
    totalPrice: round(totalPrice, 2),
    avgConfidence: round(avgConfidence, 2),
    expectedCarryDelta,
    expectedDispersionDelta,
    expectedStrokesDelta,
    why,
    tradeoff,
    avoid,
    shaftCue,
    clubPreview,
    planScore,
  };
}

function toPlanSnapshot(plan: QuickPlan | null): FitPlanSnapshot | null {
  if (!plan) return null;

  return {
    id: plan.id,
    title: plan.title,
    totalPrice: plan.totalPrice,
    avgConfidence: plan.avgConfidence,
    expectedCarryDelta: plan.expectedCarryDelta,
    expectedDispersionDelta: plan.expectedDispersionDelta,
    expectedStrokesDelta: plan.expectedStrokesDelta,
    tradeoff: plan.tradeoff,
    avoid: plan.avoid,
    shaftCue: plan.shaftCue,
    clubPreview: plan.clubPreview,
  };
}

export default function Results() {
  const location = useLocation();
  const { t } = useTranslation("results");
  const { t: tc } = useTranslation("common");
  const { isMetric, getDistanceUnit } = useUnits();
  const { saveBag } = useProfile();
  const { trackEvent } = useExperiment();

  const [intent, setIntent] = useState(50);
  const [scenarioId, setScenarioId] = useState<ScenarioId>("calm");
  const [selectedPlanId, setSelectedPlanId] = useState<PlanId>("safe");
  const [lockedPlanId, setLockedPlanId] = useState<PlanId | null>(null);
  const [showComparison, setShowComparison] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [isHydrating, setIsHydrating] = useState(true);
  const [bundleOffers, setBundleOffers] = useState<BundleOffersResponse | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);

  const state = location.state as {
    results: RecommendationSet;
    answers: QuizAnswers;
  } | null;

  const [storedState, setStoredState] = useState<{
    results: RecommendationSet;
    answers: QuizAnswers;
  } | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.sessionStorage.getItem(LAST_RESULTS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        results?: RecommendationSet;
        answers?: QuizAnswers;
      };
      if (!parsed.results || !parsed.answers) return null;
      return { results: parsed.results, answers: parsed.answers };
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!state?.results || !state?.answers) return;

    setStoredState({ results: state.results, answers: state.answers });

    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(
        LAST_RESULTS_STORAGE_KEY,
        JSON.stringify({
          results: state.results,
          answers: state.answers,
          updatedAt: new Date().toISOString(),
        })
      );
    }
  }, [state]);

  const effectiveState = state || storedState;

  useEffect(() => {
    const timeout = window.setTimeout(() => setIsHydrating(false), 180);
    return () => window.clearTimeout(timeout);
  }, []);

  if (!effectiveState) {
    return <Navigate to="/quiz" replace />;
  }

  const { results, answers } = effectiveState;
  const distanceUnit = getDistanceUnit();
  const currentClubSlot = getCurrentClubSlot(answers);
  const currentClubText = (answers.currentClub || "").trim();
  const hasMeasuredBaseline =
    Number(answers.baselineCarry || 0) > 0 && Number(answers.baselineDispersion || 0) > 0;

  useEffect(() => {
    setIntent(getIntentFromGoal(answers.fittingGoal));
  }, [answers.fittingGoal]);

  const baseline = useMemo(() => getDefaultBaseline(results), [results]);

  const baselineConfidence = useMemo(() => {
    const values = SLOT_ORDER.map(({ key }) => baseline[key]?.confidence.score).filter(
      (value): value is number => typeof value === "number"
    );
    if (values.length === 0) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }, [baseline]);

  const availableSlots = useMemo(
    () =>
      SLOT_ORDER.filter(({ key }) => {
        const candidates = getSlotCandidates(results, key);
        return candidates.length > 0;
      }),
    [results]
  );

  const scenario = useMemo(
    () => SCENARIOS.find((item) => item.id === scenarioId) || SCENARIOS[0],
    [scenarioId]
  );

  const plans = useMemo(() => {
    const builtPlans = [
      buildQuickPlan({
        plan: PLAN_PRESETS.safe,
        intent,
        scenario,
        results,
        answers,
        baseline,
        baselineConfidence,
        isMetric,
        distanceUnit,
        translate: t,
      }),
      buildQuickPlan({
        plan: PLAN_PRESETS.aggressive,
        intent,
        scenario,
        results,
        answers,
        baseline,
        baselineConfidence,
        isMetric,
        distanceUnit,
        translate: t,
      }),
    ];

    return builtPlans.sort((a, b) => b.planScore - a.planScore).slice(0, MAX_VISIBLE_PLANS);
  }, [answers, baseline, baselineConfidence, intent, isMetric, distanceUnit, results, scenario, t]);

  useEffect(() => {
    if (!plans.some((plan) => plan.id === selectedPlanId)) {
      setSelectedPlanId(plans[0]?.id || "safe");
    }
  }, [plans, selectedPlanId]);

  const selectedPlan =
    plans.find((plan) => plan.id === selectedPlanId) || plans[0] || null;

  const alternatePlan = useMemo(() => {
    if (!selectedPlan) return null;
    return plans.find((plan) => plan.id !== selectedPlan.id) || null;
  }, [plans, selectedPlan]);

  const fitAiContext = useMemo(
    () => ({
      answers,
      selectedPlan: toPlanSnapshot(selectedPlan),
      alternatePlan: toPlanSnapshot(alternatePlan),
      intent,
      scenario: scenario.id,
    }),
    [alternatePlan, answers, intent, scenario.id, selectedPlan]
  );

  const selectedPlanClubIds = useMemo(() => {
    if (!selectedPlan) return [];
    return SLOT_ORDER.map(({ key }) => selectedPlan.selection[key]?.club.id).filter(
      (id): id is number => typeof id === "number"
    );
  }, [selectedPlan]);

  const selectedPlanClubKey = selectedPlanClubIds.join(",");

  useEffect(() => {
    if (!selectedPlanClubKey) {
      setBundleOffers(null);
      setBundleLoading(false);
      return;
    }

    setBundleLoading(true);
    getBundleOffers(selectedPlanClubIds)
      .then(setBundleOffers)
      .catch(() => setBundleOffers(null))
      .finally(() => setBundleLoading(false));
  }, [selectedPlanClubIds, selectedPlanClubKey]);

  const buildPlanResultSet = (plan: QuickPlan): RecommendationSet => ({
    driver: plan.selection.driver,
    fairwayWood: plan.selection.fairwayWood,
    hybrid: plan.selection.hybrid,
    ironSet: plan.selection.ironSet,
    wedge: plan.selection.wedge,
    putter: plan.selection.putter,
    totalPrice: plan.totalPrice,
    options: results.options,
  });

  const handleUseSetup = (plan: QuickPlan) => {
    setSelectedPlanId(plan.id);
    setLockedPlanId(plan.id);
    trackEvent("quickfit_use_setup", {
      plan: plan.id,
      intent,
      scenario: scenario.id,
      strokesDelta: plan.expectedStrokesDelta,
    });
    setActionMessage(
      t("quickFit.actionMessages.activeSetup", {
        defaultValue: "{{plan}} is now your active setup.",
        plan: plan.title,
      })
    );
  };

  const handleLockSetup = (plan: QuickPlan) => {
    setSelectedPlanId(plan.id);
    const nextLockedPlan = lockedPlanId === plan.id ? null : plan.id;
    setLockedPlanId(nextLockedPlan);
    setActionMessage(
      nextLockedPlan
        ? t("quickFit.actionMessages.locked", {
            defaultValue: "{{plan}} locked for this session.",
            plan: plan.title,
          })
        : t("quickFit.actionMessages.unlocked", {
            defaultValue: "{{plan}} unlocked.",
            plan: plan.title,
          })
    );
  };

  const handleCompareWithCurrent = (plan: QuickPlan) => {
    setSelectedPlanId(plan.id);
    setShowComparison((prev) => (selectedPlanId === plan.id ? !prev : true));
    trackEvent("quickfit_compare_current", { plan: plan.id, scenario: scenario.id, intent });
  };

  const handleSaveSetup = (plan: QuickPlan) => {
    const label = `${plan.title} ${new Date().toLocaleDateString()}`;
    saveBag(label, answers, buildPlanResultSet(plan));
    trackEvent("quickfit_save_setup", { plan: plan.id, totalPrice: plan.totalPrice });
    setActionMessage(t("quickFit.actionMessages.saved", { defaultValue: "Saved to My Fits." }));
  };

  if (availableSlots.length === 0) {
    return (
      <div className="results-page quickfit-results">
        <div className="quickfit-empty-state">
          <h1>{t("title", { defaultValue: "Your Recommendations" })}</h1>
          <p>
            {t("quickFit.empty", {
              defaultValue:
                "No recommendation data is available yet. Start a quick fit to generate your setup.",
            })}
          </p>
          <div className="results-actions">
            <Link to="/quiz?mode=quick" className="btn btn-primary">
              {t("quickFit.quickFitCta", { defaultValue: "Quick Fit (60s)" })}
            </Link>
            <Link to="/catalog" className="btn btn-secondary">
              {tc("buttons.browseAll")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="results-page quickfit-results">
      <div className="quickfit-header">
        <h1>
          {t("quickFit.title", { defaultValue: "Quick Fit Recommendations" })}
        </h1>
        <p>
          {t("quickFit.subtitle", {
            defaultValue: "Simple controls, model-backed outcomes, and two clear setup choices.",
          })}
        </p>
      </div>

      {isHydrating ? (
        <div className="quickfit-skeleton" aria-hidden>
          <div className="quickfit-skeleton-block quickfit-skeleton-controls" />
          <div className="quickfit-skeleton-grid">
            <div className="quickfit-skeleton-block quickfit-skeleton-card" />
            <div className="quickfit-skeleton-block quickfit-skeleton-card" />
          </div>
        </div>
      ) : (
        <>
          <section className="quickfit-controls">
            <div className="intent-slider-card">
              <div className="intent-header-row">
                <h2>{t("quickFit.controls.intent", { defaultValue: "Intent" })}</h2>
                <span>
                  {t("quickFit.controls.intentMix", {
                    defaultValue: "{{accuracy}}% Accuracy / {{distance}}% Distance",
                    accuracy: 100 - intent,
                    distance: intent,
                  })}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={intent}
                onChange={(event) => setIntent(Number(event.target.value))}
                className="intent-slider"
              />
              <div className="intent-label-row">
                <span>
                  {t("quickFit.controls.accuracyFirst", { defaultValue: "Accuracy-first" })}
                </span>
                <span>
                  {t("quickFit.controls.distanceFirst", { defaultValue: "Distance-first" })}
                </span>
              </div>
            </div>

            <div className="scenario-card">
              <h3>
                {t("quickFit.controls.scenariosTitle", { defaultValue: "Scenario presets" })}
              </h3>
              <div className="scenario-chip-row">
                {SCENARIOS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`scenario-chip ${scenarioId === preset.id ? "active" : ""}`}
                    onClick={() => setScenarioId(preset.id)}
                  >
                    {t(`quickFit.scenarios.${preset.id}`, {
                      defaultValue: preset.id,
                    })}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="quickfit-plan-grid">
            {plans.map((plan, index) => (
              <article
                key={plan.id}
                className={`setup-plan-card ${selectedPlanId === plan.id ? "selected" : ""} ${
                  lockedPlanId === plan.id ? "locked" : ""
                }`}
              >
                <div className="setup-plan-header">
                  <div>
                    <h3>{plan.title}</h3>
                    <p>{plan.summary}</p>
                  </div>
                  <div className="setup-plan-badges">
                    {index === 0 && (
                      <span className="badge recommended">
                        {t("quickFit.badges.recommended", { defaultValue: "Recommended" })}
                      </span>
                    )}
                    {lockedPlanId === plan.id && (
                      <span className="badge locked">
                        {t("quickFit.badges.locked", { defaultValue: "Locked" })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="setup-metric-grid">
                  <div className="setup-metric">
                    <span>{t("quickFit.metrics.carry", { defaultValue: "Carry" })}</span>
                    <strong>
                      {signedDistance(plan.expectedCarryDelta, isMetric, 1)} {distanceUnit}
                    </strong>
                  </div>
                  <div className="setup-metric">
                    <span>{t("quickFit.metrics.dispersion", { defaultValue: "Dispersion" })}</span>
                    <strong>
                      {signedDistance(plan.expectedDispersionDelta, isMetric, 1)} {distanceUnit}
                    </strong>
                  </div>
                  <div className="setup-metric">
                    <span>{t("quickFit.metrics.strokes", { defaultValue: "Strokes Gained" })}</span>
                    <strong>{signed(plan.expectedStrokesDelta, 2)}</strong>
                  </div>
                  <div className="setup-metric">
                    <span>{t("quickFit.metrics.confidence", { defaultValue: "Confidence" })}</span>
                    <strong>{Math.round(plan.avgConfidence * 100)}%</strong>
                  </div>
                </div>

                <ul className="setup-why-list">
                  {plan.why.slice(0, 3).map((line) => (
                    <li key={`${plan.id}-${line}`}>{line}</li>
                  ))}
                </ul>

                <p className="setup-note">
                  <strong>{t("quickFit.notes.tradeoff", { defaultValue: "Tradeoff" })}:</strong>{" "}
                  {plan.tradeoff}
                </p>
                <p className="setup-note">
                  <strong>{t("quickFit.notes.avoidIf", { defaultValue: "Avoid if" })}:</strong>{" "}
                  {plan.avoid}
                </p>
                {plan.shaftCue && (
                  <p className="setup-note">
                    <strong>
                      {t("quickFit.notes.shaftTarget", { defaultValue: "Shaft target" })}:
                    </strong>{" "}
                    {plan.shaftCue}
                  </p>
                )}

                {plan.clubPreview.length > 0 && (
                  <p className="setup-club-preview">
                    <strong>{t("quickFit.notes.topClubs", { defaultValue: "Top clubs" })}:</strong>{" "}
                    {plan.clubPreview.join(" • ")}
                  </p>
                )}

                <div className="setup-actions">
                  <button className="btn btn-primary" onClick={() => handleUseSetup(plan)}>
                    {t("quickFit.actions.useSetup", { defaultValue: "Use this setup" })}
                  </button>
                  <button className="btn btn-secondary" onClick={() => handleLockSetup(plan)}>
                    {lockedPlanId === plan.id
                      ? t("quickFit.actions.unlockSetup", { defaultValue: "Unlock setup" })
                      : t("quickFit.actions.lockSetup", { defaultValue: "Lock this setup" })}
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => handleCompareWithCurrent(plan)}
                  >
                    {t("quickFit.actions.compareCurrent", {
                      defaultValue: "Compare with my current",
                    })}
                  </button>
                  <button className="btn btn-secondary" onClick={() => handleSaveSetup(plan)}>
                    {t("quickFit.actions.saveToMyFits", { defaultValue: "Save to My Fits" })}
                  </button>
                </div>
              </article>
            ))}
          </section>

          {showComparison && selectedPlan && (
            <section className="quickfit-compare-panel">
              <h3>
                {t("quickFit.compare.title", {
                  defaultValue: "Current vs {{plan}}",
                  plan: selectedPlan.title,
                })}
              </h3>
              <div className="quickfit-compare-grid">
                {availableSlots.map(({ key }) => {
                  const current = baseline[key];
                  const next = selectedPlan.selection[key];
                  const isUserCurrentSlot =
                    currentClubText.length > 0 && currentClubSlot === key;
                  if (!current && !next && !isUserCurrentSlot) return null;

                  let carryDelta = 0;
                  let dispersionDelta = 0;

                  if (next && isUserCurrentSlot && hasMeasuredBaseline) {
                    carryDelta = (next.club.distanceRating - 5.5) * 5.2;
                    const controlNext =
                      (next.club.accuracyRating + next.club.forgivenessRating) / 2;
                    const projectedDispersion = clamp(
                      Number(answers.baselineDispersion) - (controlNext - 5.5) * 2.3,
                      4,
                      70
                    );
                    dispersionDelta = projectedDispersion - Number(answers.baselineDispersion);
                  } else {
                    carryDelta =
                      next && current
                        ? (next.club.distanceRating - current.club.distanceRating) * 2.6
                        : 0;
                    const controlCurrent = current
                      ? (current.club.accuracyRating + current.club.forgivenessRating) / 2
                      : 0;
                    const controlNext = next
                      ? (next.club.accuracyRating + next.club.forgivenessRating) / 2
                      : 0;
                    dispersionDelta =
                      current && next ? (controlCurrent - controlNext) * 2.4 : 0;
                  }

                  const detailClub = next?.club || current?.club;

                  return (
                    <div key={key} className="quickfit-compare-row">
                      <h4>{slotLabel(t, key)}</h4>
                      <p>
                        <strong>
                          {t("quickFit.compare.current", { defaultValue: "Current" })}:
                        </strong>{" "}
                        {isUserCurrentSlot
                          ? currentClubText
                          : current
                          ? `${current.club.brand} ${current.club.name}`
                          : t("quickFit.compare.notAvailable", { defaultValue: "Not available" })}
                      </p>
                      <p>
                        <strong>
                          {t("quickFit.compare.selected", { defaultValue: "Selected" })}:
                        </strong>{" "}
                        {next
                          ? `${next.club.brand} ${next.club.name}`
                          : t("quickFit.compare.notAvailable", { defaultValue: "Not available" })}
                      </p>
                      <p>
                        <strong>{t("quickFit.compare.delta", { defaultValue: "Delta" })}:</strong>{" "}
                        {t("quickFit.compare.deltaValue", {
                          defaultValue:
                            "{{carry}} {{unit}} carry, {{dispersion}} {{unit}} dispersion",
                          carry: signedDistance(carryDelta, isMetric, 1),
                          dispersion: signedDistance(dispersionDelta, isMetric, 1),
                          unit: distanceUnit,
                        })}
                      </p>
                      {detailClub && (
                        <Link to={`/clubs/${detailClub.id}`} className="btn btn-secondary btn-sm">
                          {tc("buttons.viewDetails")}
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <FitAICopilot context={fitAiContext} />

          <section className="bundle-offers">
            <h3>{tc("commerce.bundleTitle", { defaultValue: "Bundle Pricing" })}</h3>
            {bundleLoading ? (
              <div className="bundle-offer-list bundle-offer-list-loading" aria-hidden>
                <div className="bundle-offer-item skeleton-item" />
                <div className="bundle-offer-item skeleton-item" />
                <div className="bundle-offer-item skeleton-item" />
              </div>
            ) : bundleOffers ? (
              <>
                <p>
                  {tc("commerce.bestBundle", {
                    defaultValue: "Best total: {{retailer}} (${{total}})",
                    retailer: bundleOffers.bestBundle.retailer,
                    total: bundleOffers.bestBundle.total.toFixed(2),
                  })}
                </p>
                <div className="bundle-offer-list">
                  {bundleOffers.retailerTotals.map((entry) => (
                    <div key={entry.retailer} className="bundle-offer-item">
                      <strong>{entry.retailer}</strong>
                      <span>${entry.total.toFixed(2)}</span>
                      <span>
                        {entry.allInStock
                          ? tc("commerce.inStock", { defaultValue: "In Stock" })
                          : tc("commerce.partial", { defaultValue: "Partial Stock" })}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p>
                {t("quickFit.bundleUnavailable", {
                  defaultValue: "Bundle pricing is unavailable right now.",
                })}
              </p>
            )}
          </section>

          <div className="results-actions">
            <Link to="/quiz?mode=quick" className="btn btn-secondary">
              {t("quickFit.quickAgain", { defaultValue: "Quick Fit Again" })}
            </Link>
            <Link to="/catalog" className="btn btn-primary">
              {tc("buttons.browseAll")}
            </Link>
          </div>

          {actionMessage && <p className="results-action-message">{actionMessage}</p>}
        </>
      )}
    </div>
  );
}
