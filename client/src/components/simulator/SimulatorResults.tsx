import { useTranslation } from "react-i18next";
import type { BallFlightResult } from "../../types";

interface SimulatorResultsProps {
  result: BallFlightResult | null;
  isMetric: boolean;
  /** "preview" = live estimate for the current inputs, "shot" = launched shot */
  status?: "preview" | "shot";
}

/** Launch-monitor style readout attached to the bottom of the range view. */
export default function SimulatorResults({
  result,
  isMetric,
  status = "shot",
}: SimulatorResultsProps) {
  const { t } = useTranslation("simulator");
  const unit = isMetric ? "m" : "yd";
  const dash = "–";

  const offline = (() => {
    if (!result) return { value: dash, unit: "" };
    const rounded = Math.round(Math.abs(result.offline));
    if (rounded < 1) return { value: "0", unit, note: t("results.straight") };
    return {
      value: String(rounded),
      unit,
      note: result.offline > 0 ? t("results.right") : t("results.left"),
    };
  })();

  const cells: { key: string; label: string; value: string; unit: string; note?: string }[] = [
    {
      key: "carry",
      label: t("results.carry"),
      value: result ? String(Math.round(result.carry)) : dash,
      unit,
    },
    {
      key: "total",
      label: t("results.total"),
      value: result ? String(Math.round(result.total)) : dash,
      unit,
    },
    {
      key: "apex",
      label: t("results.maxHeight"),
      value: result ? String(Math.round(result.maxHeight)) : dash,
      unit,
    },
    { key: "offline", label: t("results.offline"), ...offline },
    {
      key: "landing",
      label: t("results.landingAngle"),
      value: result ? String(result.landingAngle) : dash,
      unit: "°",
    },
    {
      key: "time",
      label: t("results.flightTime"),
      value: result ? result.flightTime.toFixed(1) : dash,
      unit: "s",
    },
  ];

  const signedValue = (value: number, digits = 0) =>
    `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
  const details: { key: string; label: string; value: string }[] = result
    ? [
        {
          key: "spinAxis",
          label: t("results.spinAxis", { defaultValue: "Spin axis" }),
          value: `${signedValue(result.spinAxis, 1)}°`,
        },
        {
          key: "totalSpin",
          label: t("results.totalSpin", { defaultValue: "Total spin" }),
          value: `${result.totalSpin.toLocaleString()} rpm`,
        },
        {
          key: "sideSpin",
          label: t("results.sideSpin", { defaultValue: "Side spin" }),
          value: `${signedValue(result.sideSpin)} rpm`,
        },
        {
          key: "roll",
          label: t("results.roll", { defaultValue: "Roll" }),
          value: `${signedValue(result.total - result.carry)} ${unit}`,
        },
        {
          key: "landingSpeed",
          label: t("results.landingSpeed", { defaultValue: "Landing speed" }),
          value: `${Math.round(result.landingSpeed)} ${isMetric ? "m/s" : "mph"}`,
        },
      ]
    : [];

  return (
    <section className="sim-hud" aria-label={t("results.title")} aria-live="polite">
      <div className={`sim-hud-status is-${status}`}>
        {status === "shot"
          ? t("results.statusShot", { defaultValue: "Last shot" })
          : t("results.statusPreview", { defaultValue: "Estimate" })}
      </div>
      <dl className="sim-hud-grid">
        {cells.map((cell) => (
          <div className={`sim-hud-cell is-${cell.key}`} key={cell.key}>
            <dt>{cell.label}</dt>
            <dd>
              <span className="sim-hud-value">{cell.value}</span>
              {result && cell.unit && <span className="sim-hud-unit">{cell.unit}</span>}
              {result && cell.note && <span className="sim-hud-note">{cell.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {result && (
        <dl className="sim-hud-sub">
          {details.map((item) => (
            <div key={item.key}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
