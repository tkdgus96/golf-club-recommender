import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { askFitCopilot } from "../../services/api";
import type { FitChatContext } from "../../types";

interface FitAICopilotProps {
  context: FitChatContext;
}

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  mode?: "llm" | "fallback";
}

export default function FitAICopilot({ context }: FitAICopilotProps) {
  const { t } = useTranslation("results");
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [followUps, setFollowUps] = useState<string[]>([]);

  const defaultChips = useMemo(
    () => [
      t("copilot.chips.why", { defaultValue: "Why this setup?" }),
      t("copilot.chips.budget", { defaultValue: "Budget check" }),
      t("copilot.chips.dispersion", { defaultValue: "How does this change left-right miss?" }),
      t("copilot.chips.compare", { defaultValue: "Compare with alternate setup" }),
    ],
    [t]
  );

  const chips = followUps.length > 0 ? followUps.slice(0, 4) : defaultChips;
  const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const canAsk = Boolean(context.selectedPlan);

  const submitQuestion = async (question: string) => {
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || pending) return;

    if (!canAsk) {
      setError(
        t("copilot.missingContext", {
          defaultValue: "Load recommendation data first to use Fit AI.",
        })
      );
      return;
    }

    setError("");
    setPending(true);
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text: trimmedQuestion }]);

    try {
      const response = await askFitCopilot(trimmedQuestion, context);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: response.answer,
          mode: response.mode,
        },
      ]);
      setFollowUps(response.followUps);
    } catch {
      setError(
        t("copilot.error", {
          defaultValue: "Fit AI is temporarily unavailable. Please try again.",
        })
      );
    } finally {
      setPending(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await submitQuestion(input);
  };

  return (
    <section className="fit-ai-panel" aria-live="polite">
      <div className="fit-ai-header">
        <div>
          <h3>{t("copilot.title", { defaultValue: "Ask Fit AI" })}</h3>
          <p>
            {t("copilot.subtitle", {
              defaultValue:
                "Context-aware answers for budget, dispersion, tradeoffs, and confidence.",
            })}
          </p>
        </div>
        {latestAssistant?.mode && (
          <span className={`fit-ai-mode ${latestAssistant.mode}`}>
            {latestAssistant.mode === "llm"
              ? t("copilot.mode.llm", { defaultValue: "Live AI" })
              : t("copilot.mode.fallback", { defaultValue: "Guided AI" })}
          </span>
        )}
      </div>

      <div className="fit-ai-chip-row">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="fit-ai-chip"
            onClick={() => {
              void submitQuestion(chip);
            }}
            disabled={pending}
          >
            {chip}
          </button>
        ))}
      </div>

      <div className="fit-ai-thread">
        {messages.length === 0 ? (
          <p className="fit-ai-empty">
            {t("copilot.empty", {
              defaultValue: "Ask a question to get a setup-specific answer.",
            })}
          </p>
        ) : (
          messages.map((message, index) => (
            <article key={`${message.role}-${index}`} className={`fit-ai-message ${message.role}`}>
              <span className="fit-ai-speaker">
                {message.role === "assistant"
                  ? t("copilot.history.assistant", { defaultValue: "Fit AI" })
                  : t("copilot.history.you", { defaultValue: "You" })}
              </span>
              <p>{message.text}</p>
            </article>
          ))
        )}

        {pending && (
          <article className="fit-ai-message assistant fit-ai-thinking">
            <span className="fit-ai-speaker">
              {t("copilot.history.assistant", { defaultValue: "Fit AI" })}
            </span>
            <p>{t("copilot.thinking", { defaultValue: "Analyzing your setup..." })}</p>
          </article>
        )}
      </div>

      {error && <p className="fit-ai-error">{error}</p>}

      <form className="fit-ai-form" onSubmit={handleSubmit}>
        <input
          className="fit-ai-input"
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={t("copilot.placeholder", {
            defaultValue: "Ask about budget, dispersion, confidence, or tradeoffs...",
          })}
          disabled={pending || !canAsk}
        />
        <button className="btn btn-primary" type="submit" disabled={pending || !input.trim() || !canAsk}>
          {t("copilot.send", { defaultValue: "Send" })}
        </button>
      </form>
    </section>
  );
}
