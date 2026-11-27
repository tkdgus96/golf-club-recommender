import https from "https";
import { QuizAnswers } from "./recommendation.service";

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

export interface FitChatRequest {
  message: string;
  locale?: string;
  context?: FitChatContext;
}

export interface FitChatResponse {
  answer: string;
  followUps: string[];
  mode: "llm" | "fallback";
}

interface ToolSnapshot {
  userProfile: {
    fittingGoal: string;
    skillLevel: string;
    swingSpeed: string;
    currentClub: string;
    baselineCarry: number;
    baselineDispersion: number;
    budgetMin: number;
    budgetMax: number;
    improvementGoals: string[];
  };
  selectedPlan: {
    id: string;
    title: string;
    totalPrice: number;
    avgConfidencePct: number;
    carryDeltaYards: number;
    dispersionDeltaYards: number;
    strokesDelta: number;
    tradeoff: string;
    avoid: string;
    shaftCue: string;
    clubPreview: string[];
  } | null;
  compareSetups: {
    selectedTitle: string;
    alternateTitle: string;
    carryDeltaDiff: number;
    dispersionDeltaDiff: number;
    confidenceDiffPct: number;
    strokesDiff: number;
  } | null;
  budgetCheck: {
    budgetMin: number;
    budgetMax: number;
    selectedTotal: number | null;
    withinBudget: boolean | null;
    overBy: number;
  };
  explainTradeoffs: {
    selectedTradeoff: string;
    selectedAvoid: string;
  } | null;
}

const SUPPORTED_LOCALES = ["en", "ko", "zh", "ja", "es"] as const;
type Locale = (typeof SUPPORTED_LOCALES)[number];

const FALLBACK_COPY: Record<
  Locale,
  {
    noData: string;
    missingContext: string;
    followUps: [string, string, string];
    templates: {
      why: string;
      budgetWithin: string;
      budgetOver: string;
      budgetMissing: string;
      compare: string;
      compareMissing: string;
      dispersion: string;
      confidence: string;
      summary: string;
    };
  }
> = {
  en: {
    noData:
      "I need your current recommendation context to answer precisely. Open Results and ask again.",
    missingContext: "I do not have enough context for that yet.",
    followUps: [
      "Why is this setup better for my miss pattern?",
      "Show me a lower-dispersion option under my budget.",
      "Compare this setup with the aggressive option.",
    ],
    templates: {
      why: "{{title}} projects {{carry}} yd carry and {{dispersion}} yd dispersion versus baseline. Tradeoff: {{tradeoff}} Avoid if: {{avoid}}",
      budgetWithin: "{{title}} is within your budget at ${{total}}.",
      budgetOver:
        "{{title}} is over budget by ${{overBy}}. Consider keeping core clubs and downgrading one premium slot.",
      budgetMissing: "From a budget view, {{missingContext}}",
      compare:
        "{{selected}} vs {{alternate}}: carry {{carry}}, dispersion {{dispersion}}, confidence {{confidence}}, strokes {{strokes}}.",
      compareMissing: "Comparing setups, {{missingContext}}",
      dispersion:
        "{{title}} projects {{dispersion}} yd horizontal change. Negative means tighter left-right misses.",
      confidence:
        "{{title}} is {{confidence}}% confidence with projected strokes delta {{strokes}}.",
      summary:
        "{{title}} projects {{carry}} yd carry, {{dispersion}} yd dispersion, and {{strokes}} strokes with {{confidence}}% confidence.",
    },
  },
  ko: {
    noData: "정확한 답변을 위해 현재 추천 컨텍스트가 필요합니다. 결과 페이지에서 다시 질문해 주세요.",
    missingContext: "아직 해당 답변에 필요한 컨텍스트가 부족합니다.",
    followUps: [
      "내 미스 패턴에 왜 이 세팅이 더 맞나요?",
      "예산 안에서 분산이 더 낮은 옵션 보여줘.",
      "공격형 옵션과 비교해줘.",
    ],
    templates: {
      why: "{{title}} 세팅은 기준 대비 캐리 {{carry}} yd, 분산 {{dispersion}} yd가 예상됩니다. 트레이드오프: {{tradeoff}} 피해야 할 경우: {{avoid}}",
      budgetWithin: "{{title}} 세팅의 총액은 ${{total}}로 예산 범위 내입니다.",
      budgetOver:
        "{{title}} 세팅은 예산을 ${{overBy}} 초과합니다. 핵심 클럽을 유지하고 프리미엄 슬롯 1개를 조정해 보세요.",
      budgetMissing: "예산 관점에서 보면, {{missingContext}}",
      compare:
        "{{selected}} 대비 {{alternate}} 비교: 캐리 {{carry}}, 분산 {{dispersion}}, 신뢰도 {{confidence}}, 타수 {{strokes}}.",
      compareMissing: "세팅 비교 기준으로는, {{missingContext}}",
      dispersion:
        "{{title}} 세팅은 좌우 편차가 {{dispersion}} yd 변할 것으로 예상됩니다. 음수 값일수록 좌우 미스가 더 타이트합니다.",
      confidence: "{{title}} 세팅의 신뢰도는 {{confidence}}%이며 예상 타수 변화는 {{strokes}}입니다.",
      summary:
        "{{title}} 세팅은 캐리 {{carry}} yd, 분산 {{dispersion}} yd, 타수 {{strokes}}, 신뢰도 {{confidence}}%가 예상됩니다.",
    },
  },
  zh: {
    noData: "我需要你当前的推荐上下文才能准确回答。请在结果页再次提问。",
    missingContext: "当前上下文不足，无法给出精确结论。",
    followUps: [
      "为什么这个设置更适合我的失误模式？",
      "在预算内给我更低离散度的选项。",
      "把这个和激进方案比较。",
    ],
    templates: {
      why: "{{title}} 相比基准预计会有 {{carry}} yd 的携带距离变化和 {{dispersion}} yd 的离散变化。权衡：{{tradeoff}} 不建议在以下情况使用：{{avoid}}",
      budgetWithin: "{{title}} 总价为 ${{total}}，在你的预算范围内。",
      budgetOver: "{{title}} 超出预算 ${{overBy}}。可考虑保留核心球杆并下调一个高价位位置。",
      budgetMissing: "从预算角度看，{{missingContext}}",
      compare:
        "{{selected}} 与 {{alternate}} 对比：携带 {{carry}}，离散 {{dispersion}}，置信度 {{confidence}}，杆数 {{strokes}}。",
      compareMissing: "从配置对比角度看，{{missingContext}}",
      dispersion:
        "{{title}} 预计左右方向变化为 {{dispersion}} yd。负值代表左右失误更收紧。",
      confidence: "{{title}} 的推荐置信度为 {{confidence}}%，预计杆数变化为 {{strokes}}。",
      summary:
        "{{title}} 预计携带 {{carry}} yd、离散 {{dispersion}} yd、杆数 {{strokes}}，置信度 {{confidence}}%。",
    },
  },
  ja: {
    noData: "正確に回答するには現在の推奨コンテキストが必要です。結果ページで再度質問してください。",
    missingContext: "その質問に答えるためのコンテキストがまだ不足しています。",
    followUps: [
      "このセットアップが私のミス傾向に合う理由は？",
      "予算内で左右分散が小さい案を見せて。",
      "この案をアグレッシブ案と比較して。",
    ],
    templates: {
      why: "{{title}} は基準比でキャリー {{carry}} yd、左右分散 {{dispersion}} yd の変化が見込まれます。トレードオフ: {{tradeoff}} 避けるべき条件: {{avoid}}",
      budgetWithin: "{{title}} の合計は ${{total}} で予算内です。",
      budgetOver:
        "{{title}} は予算を ${{overBy}} 超えています。主要クラブを維持しつつ高価格枠を1つ調整するのがおすすめです。",
      budgetMissing: "予算観点では、{{missingContext}}",
      compare:
        "{{selected}} と {{alternate}} の比較: キャリー {{carry}}、分散 {{dispersion}}、信頼度 {{confidence}}、ストローク {{strokes}}。",
      compareMissing: "セットアップ比較では、{{missingContext}}",
      dispersion:
        "{{title}} は左右方向で {{dispersion}} yd の変化が見込まれます。マイナス値は左右ミスが締まることを示します。",
      confidence:
        "{{title}} の推奨信頼度は {{confidence}}% で、想定ストローク差は {{strokes}} です。",
      summary:
        "{{title}} はキャリー {{carry}} yd、分散 {{dispersion}} yd、ストローク {{strokes}}、信頼度 {{confidence}}% が見込まれます。",
    },
  },
  es: {
    noData:
      "Necesito el contexto actual de tu recomendación para responder con precisión. Abre Resultados y pregunta de nuevo.",
    missingContext: "Aún no tengo suficiente contexto para eso.",
    followUps: [
      "¿Por qué esta configuración encaja mejor con mi fallo?",
      "Muéstrame una opción con menor dispersión dentro de mi presupuesto.",
      "Compara esta configuración con la opción agresiva.",
    ],
    templates: {
      why: "{{title}} proyecta {{carry}} yd de carry y {{dispersion}} yd de dispersión frente a la base. Tradeoff: {{tradeoff}} Evitar si: {{avoid}}",
      budgetWithin: "{{title}} está dentro de tu presupuesto con un total de ${{total}}.",
      budgetOver:
        "{{title}} supera tu presupuesto por ${{overBy}}. Puedes mantener los palos clave y bajar una posición premium.",
      budgetMissing: "Desde la vista de presupuesto, {{missingContext}}",
      compare:
        "{{selected}} vs {{alternate}}: carry {{carry}}, dispersión {{dispersion}}, confianza {{confidence}}, golpes {{strokes}}.",
      compareMissing: "Al comparar configuraciones, {{missingContext}}",
      dispersion:
        "{{title}} proyecta un cambio horizontal de {{dispersion}} yd. Un valor negativo significa fallos izquierda-derecha más cerrados.",
      confidence:
        "{{title}} tiene {{confidence}}% de confianza con un delta de golpes proyectado de {{strokes}}.",
      summary:
        "{{title}} proyecta {{carry}} yd de carry, {{dispersion}} yd de dispersión y {{strokes}} golpes con {{confidence}}% de confianza.",
    },
  },
};

function normalizeLocale(locale?: string): Locale {
  if (!locale) return "en";
  const normalized = locale.toLowerCase().slice(0, 2);
  return (SUPPORTED_LOCALES as readonly string[]).includes(normalized)
    ? (normalized as Locale)
    : "en";
}

function normalizeNumber(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || Number.isNaN(value) || !Number.isFinite(value)) {
    return fallback;
  }
  return value;
}

function truncate(value: string, max = 180): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function sanitizePlan(plan?: FitPlanSnapshot | null): FitPlanSnapshot | null {
  if (!plan || typeof plan !== "object") return null;

  const clubPreview = Array.isArray(plan.clubPreview)
    ? plan.clubPreview
        .filter((item): item is string => typeof item === "string")
        .slice(0, 6)
        .map((item) => truncate(item, 80))
    : [];

  return {
    id: truncate(String(plan.id || "plan"), 24),
    title: truncate(String(plan.title || "Setup"), 80),
    totalPrice: normalizeNumber(plan.totalPrice),
    avgConfidence: normalizeNumber(plan.avgConfidence),
    expectedCarryDelta: normalizeNumber(plan.expectedCarryDelta),
    expectedDispersionDelta: normalizeNumber(plan.expectedDispersionDelta),
    expectedStrokesDelta: normalizeNumber(plan.expectedStrokesDelta),
    tradeoff: truncate(String(plan.tradeoff || ""), 220),
    avoid: truncate(String(plan.avoid || ""), 220),
    shaftCue: truncate(String(plan.shaftCue || ""), 120),
    clubPreview,
  };
}

function sanitizeAnswers(answers?: Partial<QuizAnswers>): ToolSnapshot["userProfile"] {
  return {
    fittingGoal: truncate(String(answers?.fittingGoal || "scoring_gain"), 40),
    skillLevel: truncate(String(answers?.skillLevel || "unknown"), 40),
    swingSpeed: truncate(String(answers?.swingSpeed || "unknown"), 40),
    currentClub: truncate(String(answers?.currentClub || "unknown"), 80),
    baselineCarry: normalizeNumber(answers?.baselineCarry),
    baselineDispersion: normalizeNumber(answers?.baselineDispersion),
    budgetMin: normalizeNumber(answers?.budgetMin),
    budgetMax: normalizeNumber(answers?.budgetMax),
    improvementGoals: Array.isArray(answers?.improvementGoals)
      ? answers!.improvementGoals
          .filter((goal): goal is string => typeof goal === "string")
          .slice(0, 8)
          .map((goal) => truncate(goal, 40))
      : [],
  };
}

function buildToolSnapshot(context?: FitChatContext): ToolSnapshot {
  const userProfile = sanitizeAnswers(context?.answers);
  const selected = sanitizePlan(context?.selectedPlan);
  const alternate = sanitizePlan(context?.alternatePlan);

  const compareSetups =
    selected && alternate
      ? {
          selectedTitle: selected.title,
          alternateTitle: alternate.title,
          carryDeltaDiff: Number(
            (selected.expectedCarryDelta - alternate.expectedCarryDelta).toFixed(1)
          ),
          dispersionDeltaDiff: Number(
            (selected.expectedDispersionDelta - alternate.expectedDispersionDelta).toFixed(1)
          ),
          confidenceDiffPct: Number(
            ((selected.avgConfidence - alternate.avgConfidence) * 100).toFixed(1)
          ),
          strokesDiff: Number(
            (selected.expectedStrokesDelta - alternate.expectedStrokesDelta).toFixed(2)
          ),
        }
      : null;

  const budgetCheck = {
    budgetMin: userProfile.budgetMin,
    budgetMax: userProfile.budgetMax,
    selectedTotal: selected ? Number(selected.totalPrice.toFixed(2)) : null,
    withinBudget:
      selected && userProfile.budgetMax > 0
        ? selected.totalPrice >= userProfile.budgetMin && selected.totalPrice <= userProfile.budgetMax
        : null,
    overBy:
      selected && userProfile.budgetMax > 0
        ? Number(Math.max(selected.totalPrice - userProfile.budgetMax, 0).toFixed(2))
        : 0,
  };

  return {
    userProfile,
    selectedPlan: selected
      ? {
          id: selected.id,
          title: selected.title,
          totalPrice: Number(selected.totalPrice.toFixed(2)),
          avgConfidencePct: Number((selected.avgConfidence * 100).toFixed(1)),
          carryDeltaYards: Number(selected.expectedCarryDelta.toFixed(1)),
          dispersionDeltaYards: Number(selected.expectedDispersionDelta.toFixed(1)),
          strokesDelta: Number(selected.expectedStrokesDelta.toFixed(2)),
          tradeoff: selected.tradeoff,
          avoid: selected.avoid,
          shaftCue: selected.shaftCue || "",
          clubPreview: selected.clubPreview,
        }
      : null,
    compareSetups,
    budgetCheck,
    explainTradeoffs: selected
      ? {
          selectedTradeoff: selected.tradeoff,
          selectedAvoid: selected.avoid,
        }
      : null,
  };
}

function detectIntent(message: string):
  | "why"
  | "budget"
  | "compare"
  | "dispersion"
  | "confidence"
  | "summary" {
  const q = message.toLowerCase();
  if (
    q.includes("why") ||
    q.includes("reason") ||
    q.includes("tradeoff") ||
    q.includes("why?") ||
    q.includes("왜") ||
    q.includes("为什么") ||
    q.includes("なぜ") ||
    q.includes("por qué") ||
    q.includes("근거") ||
    q.includes("理由")
  ) {
    return "why";
  }
  if (
    q.includes("budget") ||
    q.includes("price") ||
    q.includes("cost") ||
    q.includes("presupuesto") ||
    q.includes("예산") ||
    q.includes("预算") ||
    q.includes("予算")
  ) {
    return "budget";
  }
  if (
    q.includes("compare") ||
    q.includes("vs") ||
    q.includes("difference") ||
    q.includes("comparar") ||
    q.includes("comparison") ||
    q.includes("比较") ||
    q.includes("비교") ||
    q.includes("比較")
  ) {
    return "compare";
  }
  if (
    q.includes("dispersion") ||
    q.includes("dispersión") ||
    q.includes("left") ||
    q.includes("right") ||
    q.includes("offline") ||
    q.includes("偏差") ||
    q.includes("左右") ||
    q.includes("분산") ||
    q.includes("좌") ||
    q.includes("右")
  ) {
    return "dispersion";
  }
  if (
    q.includes("confidence") ||
    q.includes("confianza") ||
    q.includes("risk") ||
    q.includes("신뢰") ||
    q.includes("置信") ||
    q.includes("信頼")
  ) {
    return "confidence";
  }
  return "summary";
}

function formatSigned(value: number, digits = 1): string {
  const rounded = Number(value.toFixed(digits));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}`;
}

function interpolate(template: string, params: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => params[key] ?? "");
}

function buildFallbackAnswer(
  locale: Locale,
  intent: ReturnType<typeof detectIntent>,
  snapshot: ToolSnapshot
): FitChatResponse {
  const copy = FALLBACK_COPY[locale];
  const selected = snapshot.selectedPlan;

  if (!selected) {
    return {
      answer: copy.noData,
      followUps: [...copy.followUps],
      mode: "fallback",
    };
  }

  const compare = snapshot.compareSetups;
  const budget = snapshot.budgetCheck;

  let answer = "";

  switch (intent) {
    case "why": {
      answer = interpolate(copy.templates.why, {
        title: selected.title,
        carry: formatSigned(selected.carryDeltaYards, 1),
        dispersion: formatSigned(selected.dispersionDeltaYards, 1),
        tradeoff: selected.tradeoff,
        avoid: selected.avoid,
      });
      break;
    }
    case "budget": {
      if (budget.withinBudget === null) {
        answer = interpolate(copy.templates.budgetMissing, {
          missingContext: copy.missingContext,
        });
      } else if (budget.withinBudget) {
        answer = interpolate(copy.templates.budgetWithin, {
          title: selected.title,
          total: selected.totalPrice.toFixed(2),
        });
      } else {
        answer = interpolate(copy.templates.budgetOver, {
          title: selected.title,
          overBy: budget.overBy.toFixed(2),
        });
      }
      break;
    }
    case "compare": {
      if (!compare) {
        answer = interpolate(copy.templates.compareMissing, {
          missingContext: copy.missingContext,
        });
      } else {
        answer = interpolate(copy.templates.compare, {
          selected: compare.selectedTitle,
          alternate: compare.alternateTitle,
          carry: formatSigned(compare.carryDeltaDiff, 1),
          dispersion: formatSigned(compare.dispersionDeltaDiff, 1),
          confidence: `${formatSigned(compare.confidenceDiffPct, 1)}%`,
          strokes: formatSigned(compare.strokesDiff, 2),
        });
      }
      break;
    }
    case "dispersion": {
      answer = interpolate(copy.templates.dispersion, {
        title: selected.title,
        dispersion: formatSigned(selected.dispersionDeltaYards, 1),
      });
      break;
    }
    case "confidence": {
      answer = interpolate(copy.templates.confidence, {
        title: selected.title,
        confidence: selected.avgConfidencePct.toFixed(1),
        strokes: formatSigned(selected.strokesDelta, 2),
      });
      break;
    }
    default: {
      answer = interpolate(copy.templates.summary, {
        title: selected.title,
        carry: formatSigned(selected.carryDeltaYards, 1),
        dispersion: formatSigned(selected.dispersionDeltaYards, 1),
        strokes: formatSigned(selected.strokesDelta, 2),
        confidence: selected.avgConfidencePct.toFixed(1),
      });
      break;
    }
  }

  return {
    answer,
    followUps: [...copy.followUps],
    mode: "fallback",
  };
}

function postJson<T>(url: URL, body: object, headers: Record<string, string>): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const request = https.request(
      {
        hostname: url.hostname,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        port: url.port || 443,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload).toString(),
          ...headers,
        },
      },
      (response) => {
        let raw = "";
        response.on("data", (chunk) => {
          raw += chunk.toString();
        });
        response.on("end", () => {
          if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
            return reject(
              new Error(`OpenAI request failed (${response.statusCode || "unknown"}): ${raw.slice(0, 280)}`)
            );
          }

          try {
            const parsed = JSON.parse(raw) as T;
            resolve(parsed);
          } catch (error) {
            reject(new Error(`Invalid JSON response: ${String(error)}`));
          }
        });
      }
    );

    request.on("error", (error) => reject(error));
    request.write(payload);
    request.end();
  });
}

async function generateLlmAnswer(
  locale: Locale,
  message: string,
  snapshot: ToolSnapshot
): Promise<FitChatResponse | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const endpoint = new URL("https://api.openai.com/v1/chat/completions");

  const systemPrompt =
    "You are Fit AI for a golf fitting app. Use ONLY the provided tool data. " +
    "Never invent numbers, clubs, or shafts. If data is missing, say so directly. " +
    "Keep answer concise (max 6 sentences). " +
    "Return strict JSON: {\"answer\": string, \"followUps\": string[3]}.";

  interface ChatCompletionResponse {
    choices?: Array<{
      message?: {
        content?: string;
      };
    }>;
  }

  const completion = await postJson<ChatCompletionResponse>(
    endpoint,
    {
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: JSON.stringify(
            {
              locale,
              userQuestion: truncate(message, 500),
              toolData: snapshot,
            },
            null,
            2
          ),
        },
      ],
    },
    {
      Authorization: `Bearer ${apiKey}`,
    }
  );

  const content = completion.choices?.[0]?.message?.content;
  if (!content) return null;

  try {
    const parsed = JSON.parse(content) as { answer?: unknown; followUps?: unknown };
    if (typeof parsed.answer !== "string") return null;

    const followUps = Array.isArray(parsed.followUps)
      ? parsed.followUps
          .filter((item): item is string => typeof item === "string")
          .slice(0, 3)
      : [];

    const localeFallbacks = FALLBACK_COPY[locale].followUps;
    while (followUps.length < 3) {
      followUps.push(localeFallbacks[followUps.length]);
    }

    return {
      answer: truncate(parsed.answer.trim(), 1200),
      followUps,
      mode: "llm",
    };
  } catch {
    return null;
  }
}

export async function generateFitChatResponse(payload: FitChatRequest): Promise<FitChatResponse> {
  const locale = normalizeLocale(payload.locale);
  const snapshot = buildToolSnapshot(payload.context);
  const intent = detectIntent(payload.message || "");

  try {
    const llmResponse = await generateLlmAnswer(locale, payload.message || "", snapshot);
    if (llmResponse) {
      return llmResponse;
    }
  } catch (error) {
    console.warn("Fit AI LLM generation failed, using fallback:", error);
  }

  return buildFallbackAnswer(locale, intent, snapshot);
}
