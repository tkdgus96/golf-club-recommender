import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useProfile } from "../contexts/ProfileContext";
import { useExperiment } from "../contexts/ExperimentContext";

export default function Home() {
  const { t } = useTranslation("home");
  const {
    hasQuizDraft,
    lastCompletedQuizAt,
    lastQuizAnswers,
    onboardingVariant,
    bestBag,
    compareHistory,
  } = useProfile();
  const { variants, trackEvent } = useExperiment();
  const activeVariant = variants.onboarding_flow || onboardingVariant;
  const lastDate = lastCompletedQuizAt
    ? new Date(lastCompletedQuizAt).toLocaleDateString()
    : null;
  const daysSinceFit = lastCompletedQuizAt
    ? Math.floor((Date.now() - new Date(lastCompletedQuizAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;
  const lastCompareAt = compareHistory[0]?.createdAt;
  const daysSinceCompare = lastCompareAt
    ? Math.floor((Date.now() - new Date(lastCompareAt).getTime()) / (1000 * 60 * 60 * 24))
    : null;

  const tools = [
    { to: "/quiz", key: "fitting", event: "home_tool_fitting" },
    { to: "/catalog", key: "catalog", event: "home_catalog_clicked" },
    { to: "/shafts", key: "shafts", event: "home_tool_shafts" },
    { to: "/simulator", key: "simulator", event: "home_tool_simulator" },
    { to: "/compare", key: "compare", event: "home_tool_compare" },
  ];

  return (
    <div className="home-page">
      <section className="hero">
        <div className="hero-copy">
          <p className="hero-eyebrow">{t("hero.eyebrow")}</p>
          <h1>{t(`heroVariants.${activeVariant}.title`, { defaultValue: t("hero.title") })}</h1>
          <p className="hero-sub">
            {t(`heroVariants.${activeVariant}.subtitle`, {
              defaultValue: t("hero.subtitle"),
            })}
          </p>
          <div className="hero-actions">
            <Link
              to="/quiz?mode=quick"
              className="btn btn-primary btn-lg"
              onClick={() => trackEvent("home_quick_fit_clicked", { hasHistory: Boolean(lastQuizAnswers) })}
            >
              {t("hero.quickFitCta")}
            </Link>
            <Link
              to="/quiz"
              className="btn btn-secondary btn-lg"
              onClick={() => trackEvent("home_quiz_cta_clicked", { variant: activeVariant })}
            >
              {hasQuizDraft ? t("hero.resumeCta") : t("hero.cta")}
            </Link>
          </div>
          {(lastDate || bestBag) && (
            <p className="hero-profile-note">
              {lastDate && t("hero.lastSession", { date: lastDate })}
              {lastDate && bestBag && " · "}
              {bestBag && (
                <Link to="/my-fits" onClick={() => trackEvent("home_myfits_clicked")}>
                  <strong>{bestBag.label}</strong>{" "}
                  <span className="num">${bestBag.results.totalPrice.toFixed(2)}</span>
                </Link>
              )}
            </p>
          )}
        </div>

        <ol className="tool-index">
          {tools.map((tool, index) => (
            <li key={tool.key}>
              <Link to={tool.to} onClick={() => trackEvent(tool.event)}>
                <span className="tool-index-no">{String(index + 1).padStart(2, "0")}</span>
                <span className="tool-index-name">{t(`tools.${tool.key}.name`)}</span>
                <span className="tool-index-arrow" aria-hidden="true">→</span>
                <span className="tool-index-desc">{t(`tools.${tool.key}.description`)}</span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {(hasQuizDraft ||
        (daysSinceFit !== null && daysSinceFit >= 14) ||
        (daysSinceCompare !== null && daysSinceCompare >= 7)) && (
        <section className="retention-cards">
          {hasQuizDraft && (
            <Link to="/quiz" className="retention-card">
              <strong>{t("retention.resumeTitle")}</strong>
              <span>{t("retention.resumeDescription")}</span>
            </Link>
          )}
          {daysSinceFit !== null && daysSinceFit >= 14 && (
            <Link to="/quiz?mode=quick" className="retention-card">
              <strong>{t("retention.refitTitle")}</strong>
              <span>{t("retention.refitDescription", { days: daysSinceFit })}</span>
            </Link>
          )}
          {daysSinceCompare !== null && daysSinceCompare >= 7 && (
            <Link to="/compare" className="retention-card">
              <strong>{t("retention.dispersionTitle")}</strong>
              <span>{t("retention.dispersionDescription", { days: daysSinceCompare })}</span>
            </Link>
          )}
        </section>
      )}

      <section>
        <h2 className="home-section-title">{t("howItWorks.title")}</h2>
        <ol className="steps">
          {(["step1", "step2", "step3"] as const).map((step, index) => (
            <li className="step" key={step}>
              <span className="step-number" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <h3>{t(`howItWorks.${step}.title`)}</h3>
              <p>{t(`howItWorks.${step}.description`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="home-section-title">{t("features.title")}</h2>
        <dl className="feature-list">
          {(["personalized", "comprehensive", "expert"] as const).map((feature) => (
            <div key={feature}>
              <dt>{t(`features.${feature}.title`)}</dt>
              <dd>{t(`features.${feature}.description`)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
