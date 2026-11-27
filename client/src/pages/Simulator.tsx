import { lazy, Suspense, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { UnitContext } from "../contexts/UnitContext";
import SimulatorResults from "../components/simulator/SimulatorResults";
import {
  calculateBallFlight,
  getConditionRanges,
  getDefaultConditions,
  getDefaultInputs,
  getInputRanges,
  simulateDispersion,
} from "../utils/ballFlight";
import type { RenderPerformanceSample } from "../utils/monitoring";
import { recordRenderPerformance } from "../utils/monitoring";
import type {
  BallFlightInput,
  DispersionLevel,
  FlightConditions,
  GroundFirmness,
} from "../types";
import { useExperiment } from "../contexts/ExperimentContext";
import "../styles/simulator.css";

const BallFlightCanvas = lazy(
  () => import("../components/simulator/BallFlightCanvas")
);

// Conversion: 1 mph = 0.44704 m/s
const mphToMs = (mph: number) => Math.round(mph * 0.44704);
const msToMph = (ms: number) => ms / 0.44704;

function detectRenderQuality(): "ultra" | "balanced" | "safe" {
  if (typeof window === "undefined") return "balanced";

  const nav = window.navigator as Navigator & {
    deviceMemory?: number;
    hardwareConcurrency?: number;
  };
  const memory = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  const dpr = window.devicePixelRatio ?? 1;

  if (memory <= 2 || cores <= 2) return "safe";
  if (memory <= 4 || cores <= 4 || dpr > 2.4) return "balanced";
  return "ultra";
}

type ShotInputKey = Exclude<keyof BallFlightInput, "conditions">;

const FIRMNESS: GroundFirmness[] = ["soft", "normal", "firm"];
const LEVELS: DispersionLevel[] = ["tour", "low", "mid", "high"];

const msToMphRounded = (ms: number) => Math.round(ms / 0.44704);
const metersToFeet = (m: number) => Math.round((m * 3.28084) / 50) * 50;
const celsiusToFahrenheit = (c: number) => Math.round((c * 9) / 5 + 32);

/** Wind direction as the golfer feels it, in 45° sectors. */
function windSector(direction: number) {
  const sectors = ["head", "headLeft", "left", "tailLeft", "tail", "tailRight", "right", "headRight"];
  return sectors[Math.round((((direction % 360) + 360) % 360) / 45) % 8];
}

const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`;

export default function Simulator() {
  const { t } = useTranslation("simulator");
  const { unitSystem } = useContext(UnitContext);
  const isMetric = unitSystem === "metric";
  const { trackEvent } = useExperiment();

  // Inputs are always stored in mph; speeds are converted for display only.
  const [inputs, setInputs] = useState<BallFlightInput>(getDefaultInputs);
  const [conditions, setConditions] = useState<FlightConditions>(getDefaultConditions);
  const [showDispersion, setShowDispersion] = useState(false);
  const [dispersionLevel, setDispersionLevel] = useState<DispersionLevel>("mid");
  // A launched shot. Changing any input clears it, so the tracer on screen and
  // the numbers in the readout always describe the same shot.
  const [shot, setShot] = useState<{ input: BallFlightInput; key: number } | null>(null);
  const shotCount = useRef(0);
  const [renderQuality] = useState<"ultra" | "balanced" | "safe">(detectRenderQuality);
  const [renderIssue, setRenderIssue] = useState<string | null>(null);
  const lastPerfWarningAt = useRef(0);
  const ranges = getInputRanges();
  const conditionRanges = getConditionRanges();

  const currentInput = useMemo(() => ({ ...inputs, conditions }), [inputs, conditions]);
  const preview = useMemo(
    () => calculateBallFlight(currentInput, isMetric),
    [currentInput, isMetric]
  );
  const result = useMemo(
    () => (shot ? calculateBallFlight(shot.input, isMetric) : null),
    [shot, isMetric]
  );
  const dispersion = useMemo(
    () =>
      showDispersion
        ? simulateDispersion(currentInput, isMetric, { level: dispersionLevel })
        : null,
    [showDispersion, currentInput, isMetric, dispersionLevel]
  );

  const handleSimulate = () => {
    shotCount.current += 1;
    setShot({ input: currentInput, key: shotCount.current });
    trackEvent("simulator_run", {
      ballSpeed: inputs.ballSpeed,
      launchAngle: inputs.launchAngle,
      wind: conditions.windSpeed,
    });
  };

  const handleReset = () => {
    setInputs(getDefaultInputs());
    setConditions(getDefaultConditions());
    setShot(null);
  };

  const handleRenderFailure = useCallback((reason: string) => setRenderIssue(reason), []);

  const handlePerformanceSample = useCallback(
    (sample: RenderPerformanceSample) => {
      const now = Date.now();
      if (sample.lowFps && now - lastPerfWarningAt.current > 15000) {
        recordRenderPerformance(sample);
        trackEvent("simulator_low_fps", {
          fps: Math.round(sample.fps),
          quality: sample.quality,
          drops: Number(sample.droppedFrameRatio.toFixed(2)),
        });
        lastPerfWarningAt.current = now;
      }
    },
    [trackEvent]
  );

  const speedUnit = isMetric ? "m/s" : "mph";
  const speedRange = (range: { min: number; max: number; step: number }) =>
    isMetric ? { min: mphToMs(range.min), max: mphToMs(range.max), step: 1 } : range;
  const displaySpeed = (mph: number) => (isMetric ? mphToMs(mph) : Math.round(mph));
  const setValue = (key: ShotInputKey, value: number) => {
    setInputs((prev) => ({ ...prev, [key]: value }));
    setShot(null);
  };
  const setSpeed = (key: "ballSpeed" | "clubSpeed", value: number) =>
    setValue(key, isMetric ? msToMph(value) : value);
  const setCondition = <K extends keyof FlightConditions>(key: K, value: FlightConditions[K]) => {
    setConditions((prev) => ({ ...prev, [key]: value }));
    setShot(null);
  };

  const smashFactor = inputs.clubSpeed > 0 ? inputs.ballSpeed / inputs.clubSpeed : 0;

  interface Field {
    key: string;
    label: string;
    unit: string;
    value: number;
    display: string;
    range: { min: number; max: number; step: number };
    scale: [string, string];
    hint?: string;
    onChange: (value: number) => void;
  }

  const fields: Field[] = [
    {
      key: "ballSpeed",
      label: t("inputs.ballSpeed"),
      unit: speedUnit,
      value: displaySpeed(inputs.ballSpeed),
      display: String(displaySpeed(inputs.ballSpeed)),
      range: speedRange(ranges.ballSpeed),
      scale: [
        String(speedRange(ranges.ballSpeed).min),
        String(speedRange(ranges.ballSpeed).max),
      ],
      onChange: (value) => setSpeed("ballSpeed", value),
    },
    {
      key: "clubSpeed",
      label: t("inputs.clubSpeed"),
      unit: speedUnit,
      value: displaySpeed(inputs.clubSpeed),
      display: String(displaySpeed(inputs.clubSpeed)),
      range: speedRange(ranges.clubSpeed),
      scale: [
        String(speedRange(ranges.clubSpeed).min),
        String(speedRange(ranges.clubSpeed).max),
      ],
      hint: `${t("inputs.smashFactor", { defaultValue: "Smash factor" })} ${smashFactor.toFixed(2)}`,
      onChange: (value) => setSpeed("clubSpeed", value),
    },
    {
      key: "launchAngle",
      label: t("inputs.launchAngle"),
      unit: "°",
      value: inputs.launchAngle,
      display: String(inputs.launchAngle),
      range: ranges.launchAngle,
      scale: [`${ranges.launchAngle.min}°`, `${ranges.launchAngle.max}°`],
      onChange: (value) => setValue("launchAngle", value),
    },
    {
      key: "clubFaceAngle",
      label: t("inputs.clubFaceAngle"),
      unit: "°",
      value: inputs.clubFaceAngle,
      display: signed(inputs.clubFaceAngle),
      range: ranges.clubFaceAngle,
      scale: [t("inputs.closed"), t("inputs.open")],
      onChange: (value) => setValue("clubFaceAngle", value),
    },
    {
      key: "clubPathAngle",
      label: t("inputs.clubPathAngle"),
      unit: "°",
      value: inputs.clubPathAngle,
      display: signed(inputs.clubPathAngle),
      range: ranges.clubPathAngle,
      scale: [t("inputs.outToIn"), t("inputs.inToOut")],
      onChange: (value) => setValue("clubPathAngle", value),
    },
    {
      key: "backspin",
      label: t("inputs.backspin"),
      unit: "rpm",
      value: inputs.backspin,
      display: inputs.backspin.toLocaleString(),
      range: ranges.backspin,
      scale: [String(ranges.backspin.min), String(ranges.backspin.max)],
      onChange: (value) => setValue("backspin", value),
    },
  ];

  const windDisplay = isMetric ? conditions.windSpeed : msToMphRounded(conditions.windSpeed);
  const windMax = isMetric
    ? conditionRanges.windSpeed.max
    : msToMphRounded(conditionRanges.windSpeed.max);
  const altitudeDisplay = isMetric ? conditions.altitude : metersToFeet(conditions.altitude);
  const altitudeMax = isMetric
    ? conditionRanges.altitude.max
    : metersToFeet(conditionRanges.altitude.max);
  const temperatureDisplay = isMetric
    ? conditions.temperature
    : celsiusToFahrenheit(conditions.temperature);
  const calm = conditions.windSpeed === 0;
  const windLabel = calm
    ? t("conditions.calm", { defaultValue: "Calm" })
    : t(`conditions.wind.${windSector(conditions.windDirection)}`);

  const conditionFields: Field[] = [
    {
      key: "windSpeed",
      label: t("conditions.windSpeed", { defaultValue: "Wind speed" }),
      unit: speedUnit,
      value: windDisplay,
      display: String(windDisplay),
      range: { min: 0, max: windMax, step: isMetric ? conditionRanges.windSpeed.step : 1 },
      scale: ["0", String(windMax)],
      onChange: (value) => setCondition("windSpeed", isMetric ? value : value * 0.44704),
    },
    {
      key: "windDirection",
      label: t("conditions.windDirection", { defaultValue: "Wind direction" }),
      unit: "°",
      value: conditions.windDirection,
      display: String(conditions.windDirection),
      range: conditionRanges.windDirection,
      scale: ["0°", `${conditionRanges.windDirection.max}°`],
      hint: windLabel,
      onChange: (value) => setCondition("windDirection", value),
    },
    {
      key: "altitude",
      label: t("conditions.altitude", { defaultValue: "Altitude" }),
      unit: isMetric ? "m" : "ft",
      value: altitudeDisplay,
      display: altitudeDisplay.toLocaleString(),
      range: { min: 0, max: altitudeMax, step: isMetric ? conditionRanges.altitude.step : 100 },
      scale: ["0", altitudeMax.toLocaleString()],
      onChange: (value) => setCondition("altitude", isMetric ? value : value / 3.28084),
    },
    {
      key: "temperature",
      label: t("conditions.temperature", { defaultValue: "Temperature" }),
      unit: isMetric ? "°C" : "°F",
      value: temperatureDisplay,
      display: String(temperatureDisplay),
      range: isMetric
        ? conditionRanges.temperature
        : {
            min: celsiusToFahrenheit(conditionRanges.temperature.min),
            max: celsiusToFahrenheit(conditionRanges.temperature.max),
            step: 1,
          },
      scale: isMetric
        ? [`${conditionRanges.temperature.min}°`, `${conditionRanges.temperature.max}°`]
        : [
            `${celsiusToFahrenheit(conditionRanges.temperature.min)}°`,
            `${celsiusToFahrenheit(conditionRanges.temperature.max)}°`,
          ],
      onChange: (value) =>
        setCondition("temperature", isMetric ? value : Math.round(((value - 32) * 5) / 9)),
    },
  ];

  const conditionsSummary = [
    calm ? windLabel : `${windLabel} ${windDisplay} ${speedUnit}`,
    `${altitudeDisplay.toLocaleString()} ${isMetric ? "m" : "ft"}`,
    `${temperatureDisplay}${isMetric ? "°C" : "°F"}`,
  ].join(" · ");

  const renderField = (field: Field) => (
    <div className="sim-field" key={field.key}>
      <div className="sim-field-head">
        <label htmlFor={`sim-${field.key}`}>{field.label}</label>
        <output htmlFor={`sim-${field.key}`}>
          {field.display}
          <span>{field.unit}</span>
        </output>
      </div>
      <input
        id={`sim-${field.key}`}
        type="range"
        min={field.range.min}
        max={field.range.max}
        step={field.range.step}
        value={field.value}
        onChange={(event) => field.onChange(parseFloat(event.target.value))}
      />
      <div className="sim-field-scale">
        <span>{field.scale[0]}</span>
        {field.hint && <span className="sim-field-hint">{field.hint}</span>}
        <span>{field.scale[1]}</span>
      </div>
    </div>
  );

  return (
    <div className="sim-page">
      <header className="sim-header">
        <h1>{t("title")}</h1>
        <p>{t("subtitle")}</p>
      </header>

      {renderIssue && <p className="sim-notice">{t("quality.fallback")}</p>}

      <div className="sim-layout">
        <div className="sim-stage">
          <Suspense
            fallback={
              <div className="sim-canvas-fallback" role="status">
                {t("quality.loadingScene", { defaultValue: "Loading 3D scene..." })}
              </div>
            }
          >
            <BallFlightCanvas
              result={result}
              shotKey={shot?.key ?? 0}
              preview={shot ? null : preview}
              dispersion={dispersion}
              wind={{ speed: conditions.windSpeed, direction: conditions.windDirection }}
              isMetric={isMetric}
              quality={renderQuality}
              onRenderFailure={handleRenderFailure}
              onPerformanceSample={handlePerformanceSample}
            />
          </Suspense>
          <SimulatorResults
            result={result ?? preview}
            isMetric={isMetric}
            status={result ? "shot" : "preview"}
          />
        </div>

        <aside className="sim-controls" aria-label={t("inputs.title")}>
          <h2>{t("inputs.title")}</h2>

          <div className="sim-fields">{fields.map(renderField)}</div>

          <details className="sim-group">
            <summary>
              <span>{t("conditions.title", { defaultValue: "Conditions" })}</span>
              <span className="sim-group-summary">{conditionsSummary}</span>
            </summary>
            <div className="sim-group-body">
              <div className="sim-wind">
                <svg
                  className="sim-wind-dial"
                  viewBox="0 0 64 64"
                  role="img"
                  aria-label={calm ? windLabel : `${windLabel} ${windDisplay} ${speedUnit}`}
                >
                  <circle cx="32" cy="32" r="27" />
                  <path className="sim-wind-target" d="M32 9v8" />
                  <circle className="sim-wind-ball" cx="32" cy="32" r="2.5" />
                  {!calm && (
                    <g transform={`rotate(${-conditions.windDirection} 32 32)`}>
                      <path className="sim-wind-arrow" d="M32 8v17m-5-6l5 6 5-6" />
                    </g>
                  )}
                </svg>
                <p>{t("conditions.windHelp", { defaultValue: "The top of the dial is the target line. The arrow shows where the wind blows." })}</p>
              </div>
              <div className="sim-fields">{conditionFields.map(renderField)}</div>
              <div className="sim-choice">
                <span id="sim-firmness-label">
                  {t("conditions.firmness", { defaultValue: "Fairway firmness" })}
                </span>
                <div className="sim-segments" role="group" aria-labelledby="sim-firmness-label">
                  {FIRMNESS.map((value) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={conditions.firmness === value}
                      onClick={() => setCondition("firmness", value)}
                    >
                      {t(`conditions.firmnessOptions.${value}`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </details>

          <div className="sim-dispersion">
            <label className="sim-check">
              <input
                type="checkbox"
                checked={showDispersion}
                onChange={(event) => setShowDispersion(event.target.checked)}
              />
              <span>{t("dispersion.show", { defaultValue: "Show dispersion" })}</span>
            </label>
            <select
              aria-label={t("dispersion.level", { defaultValue: "Player level" })}
              value={dispersionLevel}
              disabled={!showDispersion}
              onChange={(event) => setDispersionLevel(event.target.value as DispersionLevel)}
            >
              {LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(`dispersion.levels.${level}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="sim-actions">
            <button type="button" className="sim-btn sim-btn-primary" onClick={handleSimulate}>
              {t("buttons.simulate")}
            </button>
            <button type="button" className="sim-btn" onClick={handleReset}>
              {t("buttons.reset")}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
