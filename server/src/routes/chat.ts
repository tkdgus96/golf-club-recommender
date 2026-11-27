import { Router, Request, Response } from "express";
import {
  FitChatContext,
  FitChatRequest,
  FitPlanSnapshot,
  generateFitChatResponse,
} from "../services/chat.service";

const router = Router();

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sanitizePlan(plan: unknown): FitPlanSnapshot | null {
  if (!plan || typeof plan !== "object") return null;
  const raw = plan as Partial<FitPlanSnapshot>;

  return {
    id: typeof raw.id === "string" ? raw.id : "plan",
    title: typeof raw.title === "string" ? raw.title : "Setup",
    totalPrice: isFiniteNumber(raw.totalPrice) ? raw.totalPrice : 0,
    avgConfidence: isFiniteNumber(raw.avgConfidence) ? raw.avgConfidence : 0,
    expectedCarryDelta: isFiniteNumber(raw.expectedCarryDelta) ? raw.expectedCarryDelta : 0,
    expectedDispersionDelta: isFiniteNumber(raw.expectedDispersionDelta)
      ? raw.expectedDispersionDelta
      : 0,
    expectedStrokesDelta: isFiniteNumber(raw.expectedStrokesDelta)
      ? raw.expectedStrokesDelta
      : 0,
    tradeoff: typeof raw.tradeoff === "string" ? raw.tradeoff : "",
    avoid: typeof raw.avoid === "string" ? raw.avoid : "",
    shaftCue: typeof raw.shaftCue === "string" ? raw.shaftCue : "",
    clubPreview: Array.isArray(raw.clubPreview)
      ? raw.clubPreview.filter((item): item is string => typeof item === "string").slice(0, 8)
      : [],
  };
}

function sanitizeContext(context: unknown): FitChatContext {
  if (!context || typeof context !== "object") return {};
  const raw = context as Record<string, unknown>;

  const answers =
    raw.answers && typeof raw.answers === "object"
      ? (raw.answers as FitChatContext["answers"])
      : undefined;

  const intent = isFiniteNumber(raw.intent) ? raw.intent : undefined;
  const scenario = typeof raw.scenario === "string" ? raw.scenario : undefined;

  return {
    answers,
    selectedPlan: sanitizePlan(raw.selectedPlan),
    alternatePlan: sanitizePlan(raw.alternatePlan),
    intent,
    scenario,
  };
}

router.post("/", async (req: Request, res: Response) => {
  try {
    const body = req.body as Partial<FitChatRequest>;
    const message = typeof body.message === "string" ? body.message.trim() : "";

    if (!message) {
      return res.status(400).json({ error: "message is required" });
    }

    if (message.length > 500) {
      return res.status(400).json({ error: "message must be 500 characters or less" });
    }

    const locale = typeof body.locale === "string" ? body.locale : "en";
    const context = sanitizeContext(body.context);

    const response = await generateFitChatResponse({
      message,
      locale,
      context,
    });

    return res.json(response);
  } catch (error) {
    console.error("Fit AI chat failed:", error);
    return res.status(500).json({ error: "Failed to generate Fit AI response" });
  }
});

export default router;
