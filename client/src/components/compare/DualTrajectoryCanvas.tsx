import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import {
  createRangeScene,
  SIGNAL_ORANGE,
  YARD_IN_METERS,
  type RangeScene,
  type ShotFrame,
} from "../simulator/rangeScene";
import type { RenderPerformanceSample } from "../../utils/monitoring";
import type { BallFlightResult } from "../../types";
import "../../styles/simulator.css";

interface DualTrajectoryCanvasProps {
  currentResult: BallFlightResult | null;
  targetResult: BallFlightResult | null;
  isMetric: boolean;
  quality?: "ultra" | "balanced" | "safe";
  onRenderFailure?: (reason: string) => void;
  onPerformanceSample?: (sample: RenderPerformanceSample) => void;
}

const CURRENT_STYLE = { coreColor: 0xffffff, edgeColor: 0x1d2529, coreWidth: 2.4, edgeWidth: 4.6 };
const TARGET_STYLE = { coreColor: SIGNAL_ORANGE, edgeColor: 0xffffff, coreWidth: 3, edgeWidth: 5 };

export default function DualTrajectoryCanvas({
  currentResult,
  targetResult,
  isMetric,
  quality = "ultra",
  onRenderFailure,
  onPerformanceSample,
}: DualTrajectoryCanvasProps) {
  const { t } = useTranslation("compare");
  const containerRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<RangeScene | null>(null);
  const disposersRef = useRef<(() => void)[]>([]);
  const framedRef = useRef(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  // Callbacks and unit live in refs so the scene is only built once per quality.
  const failureRef = useRef(onRenderFailure);
  const perfRef = useRef(onPerformanceSample);
  const isMetricRef = useRef(isMetric);
  useEffect(() => {
    failureRef.current = onRenderFailure;
    perfRef.current = onPerformanceSample;
    isMetricRef.current = isMetric;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let range: RangeScene;
    try {
      range = createRangeScene(container, {
        quality,
        source: "compare",
        isMetric: isMetricRef.current,
        onPerformanceSample: (sample) => perfRef.current?.(sample),
      });
    } catch {
      const message = "WebGL renderer initialization failed";
      // WebGL support is only known once the renderer is created.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRenderError(message);
      failureRef.current?.(message);
      return;
    }
    rangeRef.current = range;
    range.flyTo(range.presetView("overview"), 0);

    return () => {
      disposersRef.current.forEach((dispose) => dispose());
      disposersRef.current = [];
      rangeRef.current = null;
      framedRef.current = false;
      range.dispose();
    };
  }, [quality]);

  const lastUnitRef = useRef(isMetric);
  useEffect(() => {
    if (!rangeRef.current || lastUnitRef.current === isMetric) return;
    lastUnitRef.current = isMetric;
    rangeRef.current.setUnit(isMetric);
  }, [isMetric, quality]);

  // Redraw both flights when the comparison changes
  useEffect(() => {
    const range = rangeRef.current;
    if (!range) return;

    disposersRef.current.forEach((dispose) => dispose());
    disposersRef.current = [];

    const unit = isMetric ? 1 : YARD_IN_METERS;
    const unitLabel = isMetric ? "m" : "yd";
    const frame: ShotFrame = { carry: 0, apex: 0, offline: 0 };

    const addTrajectory = (
      result: BallFlightResult | null,
      style: typeof CURRENT_STYLE,
      label: string,
      accent: number,
      labelBelow: boolean
    ) => {
      if (!result || result.trajectory.length < 2) return;

      // Physics: x = down range, y = up, z = lateral (+ right)
      const points = result.trajectory.map(
        (p) => new THREE.Vector3(p.z * unit, Math.max(p.y, 0) * unit, -p.x * unit)
      );
      const landing = points[points.length - 1];
      frame.carry = Math.max(frame.carry, -landing.z);
      frame.apex = Math.max(frame.apex, ...points.map((p) => p.y));
      frame.offline += landing.x * 0.5;

      const tracer = range.createTracer(points, style);
      range.scene.add(tracer.group);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.74, 1, 48),
        new THREE.MeshBasicMaterial({
          color: accent,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          fog: false,
          toneMapped: false,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(landing.x, 0.07, landing.z);
      ring.renderOrder = 5;
      range.scene.add(ring);

      const tag = range.createLabel(label, `${Math.round(result.carry)} ${unitLabel}`, accent);
      tag.sprite.position.set(landing.x, 0.2, landing.z);
      // One tag above its landing point, one below, so close landings stay readable
      if (labelBelow) tag.sprite.center.set(0.5, 1.5);
      range.scene.add(tag.sprite);

      const removeListener = range.addFrameListener(() => {
        ring.scale.setScalar(
          Math.max(1.6, range.camera.position.distanceTo(ring.position) * 0.014)
        );
      });

      disposersRef.current.push(() => {
        removeListener();
        tracer.dispose();
        tag.dispose();
        ring.removeFromParent();
        ring.geometry.dispose();
        (ring.material as THREE.Material).dispose();
      });
    };

    addTrajectory(currentResult, CURRENT_STYLE, t("legend.current"), 0xffffff, true);
    addTrajectory(targetResult, TARGET_STYLE, t("legend.target"), SIGNAL_ORANGE, false);

    if (frame.carry > 0) {
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      range.flyTo(
        range.presetView("overview", frame),
        framedRef.current && !reduceMotion ? 900 : 0
      );
      framedRef.current = true;
    }
  }, [currentResult, targetResult, isMetric, quality, t]);

  if (renderError) {
    return (
      <div className="sim-compare">
        <div className="sim-canvas-fallback dual-trajectory-fallback" role="status">
          <h4>{t("fallback.title")}</h4>
          <p>{t("fallback.description")}</p>
        </div>
      </div>
    );
  }

  const unitLabel = isMetric ? "m" : "yd";

  return (
    <div className="sim-compare">
      <div ref={containerRef} className="sim-canvas" />
      <div className="sim-legend">
        <span className="sim-legend-item">
          <span className="sim-legend-swatch is-current" />
          {t("legend.current")}
          {currentResult && (
            <strong>
              {Math.round(currentResult.carry)} {unitLabel}
            </strong>
          )}
        </span>
        <span className="sim-legend-item">
          <span className="sim-legend-swatch is-target" />
          {t("legend.target")}
          {targetResult && (
            <strong>
              {Math.round(targetResult.carry)} {unitLabel}
            </strong>
          )}
        </span>
      </div>
    </div>
  );
}
