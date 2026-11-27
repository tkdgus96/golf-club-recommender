import { useTranslation } from "react-i18next";
import type { RangeValue } from "../../types";
import type { ComparisonResult } from "../../utils/shaftComparison";
import "../../styles/compare.css";

interface ComparisonResultsProps {
  result: ComparisonResult;
  isMetric: boolean;
}

const YARDS_TO_METERS = 1 / 1.09361;
const MPH_TO_MS = 0.44704;

function roundTo(value: number, digits: number = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function scaleRange(range: RangeValue, factor: number): RangeValue {
  return { low: range.low * factor, mid: range.mid * factor, high: range.high * factor };
}

function signed(value: number, digits = 0) {
  const rounded = roundTo(value, digits);
  const text = digits > 0 ? Math.abs(rounded).toFixed(digits) : `${Math.abs(rounded)}`;
  if (rounded > 0) return `+${text}`;
  if (rounded < 0) return `−${text}`;
  return text;
}

/** "+2 ~ +8" style text for a change range. */
function rangeText(range: RangeValue, digits = 0) {
  return `${signed(range.low, digits)} ~ ${signed(range.high, digits)}`;
}

/** Where the range sits on a symmetric scale, as left/width percentages. */
function barGeometry(range: RangeValue, extent: number) {
  const toPct = (value: number) => ((Math.max(-extent, Math.min(extent, value)) + extent) / (2 * extent)) * 100;
  const left = toPct(range.low);
  return { left, width: Math.max(toPct(range.high) - left, 1.5), mid: toPct(range.mid) };
}

function RangeBar({
  range,
  extent,
  invert = false,
  neutral = false,
}: {
  range: RangeValue;
  extent: number;
  invert?: boolean;
  /** left/right of the target line is not good or bad by itself */
  neutral?: boolean;
}) {
  const { left, width, mid } = barGeometry(range, extent);
  const good = !neutral && (invert ? range.high < 0 : range.low > 0);
  const bad = !neutral && (invert ? range.low > 0 : range.high < 0);
  return (
    <div className="cmp-bar" aria-hidden="true">
      <span className="cmp-bar-zero" />
      <span
        className={`cmp-bar-range${good ? " is-good" : bad ? " is-bad" : ""}`}
        style={{ left: `${left}%`, width: `${width}%` }}
      />
      <span className="cmp-bar-mid" style={{ left: `${mid}%` }} />
    </div>
  );
}

export default function ComparisonResults({ result, isMetric }: ComparisonResultsProps) {
  const { t } = useTranslation("compare");
  const { ranges } = result;

  const distUnit = isMetric ? "m" : "yd";
  const speedUnit = isMetric ? "m/s" : "mph";
  const distFactor = isMetric ? YARDS_TO_METERS : 1;

  const carry = scaleRange(ranges.carry, distFactor);
  const ballSpeed = scaleRange(ranges.ballSpeed, isMetric ? MPH_TO_MS : 1);
  const bandCurrent = ranges.dispersionBand.current * distFactor;

  // + = right of the target line
  const lateral = scaleRange(ranges.lateralShift, distFactor);
  const sideText = (value: number) => {
    const amount = Math.abs(roundTo(value, 0));
    if (amount === 0) return "0";
    return `${value > 0 ? t("summary.right") : t("summary.left")} ${amount}`;
  };
  const directionValue =
    Math.abs(lateral.mid) < 0.5 && Math.abs(lateral.low) < 0.5 && Math.abs(lateral.high) < 0.5
      ? t("summary.noShift")
      : `${sideText(lateral.low)} ~ ${sideText(lateral.high)}`;
  const directionWord = !ranges.directionKnown
    ? lateral.mid > 1
      ? t("summary.helpsLeftMiss")
      : lateral.mid < -1
      ? t("summary.helpsRightMiss")
      : t("summary.similar")
    : ranges.withinNoise.lateral || Math.abs(ranges.lateralMiss.mid) < 4
    ? t("summary.similar")
    : ranges.lateralMiss.mid < 0
    ? t("summary.closer")
    : t("summary.farther");

  const detailNumber = (value: number, digits = 1) => roundTo(value, digits).toFixed(digits);
  const formatOffline = (value: number) => {
    if (Math.abs(value) < 0.1) return t("offline.center");
    return `${Math.abs(roundTo(value, 1))} ${value > 0 ? t("offline.right") : t("offline.left")}`;
  };

  return (
    <div className="comparison-results cmp">
      <div className={`cmp-verdict is-${result.recommendation}`}>
        <span className="cmp-verdict-label">{t(`recommendations.${result.recommendation}`)}</span>
        <p>{t(`reasons.${result.recommendationReason}`)}</p>
      </div>

      <section className="cmp-lead">
        <div className="cmp-lead-head">
          <h3>{t("summary.direction")}</h3>
          <span
            className={`cmp-tag${
              !ranges.directionKnown || ranges.withinNoise.lateral
                ? ""
                : ranges.lateralMiss.mid < 0
                ? " is-good"
                : " is-bad"
            }`}
          >
            {directionWord}
          </span>
        </div>
        <p className="cmp-lead-value num">
          {directionValue}
          <small>{distUnit}</small>
        </p>
        <RangeBar
          range={lateral}
          extent={Math.max(10, Math.abs(lateral.low), Math.abs(lateral.high))}
          neutral
        />
        <p className="cmp-help">
          {ranges.directionKnown ? t("summary.directionHelpKnown") : t("summary.directionHelpUnknown")}
        </p>
      </section>

      <section className="cmp-lead">
        <div className="cmp-lead-head">
          <h3>{t("summary.carry")}</h3>
          {ranges.withinNoise.carry && <span className="cmp-tag">{t("summary.withinNoise")}</span>}
        </div>
        <p className="cmp-lead-value num">
          {rangeText(carry)}
          <small>{distUnit}</small>
        </p>
        <RangeBar range={ranges.carry} extent={20} />
        <p className="cmp-help">{t("summary.carryHelp")}</p>
      </section>

      <dl className="cmp-minor">
        <div>
          <dt>{t("metrics.ballSpeed")}</dt>
          <dd className="num">
            {rangeText(ballSpeed, 1)} <small>{speedUnit}</small>
          </dd>
        </div>
        <div>
          <dt>{t("metrics.launchAngle")}</dt>
          <dd className="num">
            {rangeText(ranges.launch, 1)} <small>°</small>
          </dd>
        </div>
        <div>
          <dt>{t("metrics.spinRate")}</dt>
          <dd className="num">
            {rangeText(ranges.spin)} <small>rpm</small>
          </dd>
          {ranges.withinNoise.spin && <span className="cmp-note">{t("summary.spinVaries")}</span>}
        </div>
      </dl>

      <section className="cmp-spread">
        <h4>{t("summary.spreadTitle")}</h4>
        <p>
          {t("summary.spreadText", {
            current: detailNumber(bandCurrent),
            range: rangeText(ranges.dispersionPct),
            unit: distUnit,
          })}
        </p>
      </section>

      <section className="cmp-basis">
        <h4>{t("basis.title")}</h4>
        <p>{t("basis.text")}</p>
        {ranges.uncertaintyReasons.length > 0 && (
          <ul>
            {ranges.uncertaintyReasons.map((reason) => (
              <li key={reason}>{t(`basis.reasons.${reason}`)}</li>
            ))}
          </ul>
        )}
        <p className="cmp-confidence">
          {t("uncertainty.modelConfidence")} <strong className="num">{Math.round(result.modelConfidence * 100)}%</strong>
        </p>
      </section>

      <details className="cmp-details">
        <summary>{t("details.title")}</summary>
        <p className="cmp-help">{t("details.help")}</p>
        <div className="changes-grid">
          <div className="change-item">
            <span className="change-label">{t("metrics.clubFaceAngle")}</span>
            <span className="change-values num">
              {detailNumber(result.predictedClubFaceAngle - result.clubFaceAngleChange)}° {t("summary.to")}{" "}
              {detailNumber(result.predictedClubFaceAngle)}°
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("metrics.clubPathAngle")}</span>
            <span className="change-values num">
              {detailNumber(result.predictedClubPathAngle - result.clubPathAngleChange)}° {t("summary.to")}{" "}
              {detailNumber(result.predictedClubPathAngle)}°
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("metrics.faceToPath")}</span>
            <span className="change-values num">
              {detailNumber(result.currentFaceToPath)}° {t("summary.to")} {detailNumber(result.predictedFaceToPath)}°
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("metrics.offline")}</span>
            <span className="change-values num">
              {formatOffline(result.currentOffline * distFactor)} {t("summary.to")}{" "}
              {formatOffline(result.predictedOffline * distFactor)} {distUnit}
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("dispersion.startLine")}</span>
            <span className="change-values num">
              {signed(result.startLineOfflineDelta * distFactor, 1)} {distUnit}
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("dispersion.curvature")}</span>
            <span className="change-values num">
              {signed(result.curvatureOfflineDelta * distFactor, 1)} {distUnit}
            </span>
          </div>
          <div className="change-item">
            <span className="change-label">{t("strokes.delta")}</span>
            <span className="change-values num">{signed(result.expectedStrokesDelta, 2)}</span>
          </div>
        </div>
      </details>
    </div>
  );
}
