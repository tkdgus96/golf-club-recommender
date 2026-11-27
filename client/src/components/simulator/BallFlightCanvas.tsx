import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import {
  createRangeScene,
  SIGNAL_ORANGE,
  YARD_IN_METERS,
  type CameraPreset,
  type RangeLabel,
  type RangeScene,
  type ShotFrame,
} from "./rangeScene";
import type { RenderPerformanceSample } from "../../utils/monitoring";
import { createGolfBall } from "./golfBall";
import type { BallFlightResult, DispersionResult } from "../../types";
import "../../styles/simulator.css";

interface BallFlightCanvasProps {
  /** The launched shot. A new `shotKey` plays the flight animation. */
  result: BallFlightResult | null;
  shotKey?: number;
  /** Predicted path for the current inputs, drawn faintly before launch. */
  preview?: BallFlightResult | null;
  /** Landing points and spread ellipses for repeated shots with the same inputs. */
  dispersion?: DispersionResult | null;
  /** Wind for the grass and flag: m/s, direction as in FlightConditions. */
  wind?: { speed: number; direction: number } | null;
  isMetric: boolean;
  quality?: "ultra" | "balanced" | "safe";
  onRenderFailure?: (reason: string) => void;
  onPerformanceSample?: (sample: RenderPerformanceSample) => void;
}

interface ShotVisuals {
  frame: ShotFrame;
  dispose: () => void;
  replay: () => void;
}

const BALL_RADIUS = 0.02135;
const TEE_HEIGHT = 0.045;
const PLAYBACK_SPEED = 1.5;
// Impact close-up: hold, then the first moments of flight in slow motion
const IMPACT_HOLD_MS = 450;
const IMPACT_SLOW_MS = 1100;
const IMPACT_RAMP_MS = 700;
const IMPACT_TIME_SCALE = 0.012;

function toScenePoints(result: BallFlightResult, isMetric: boolean) {
  const unit = isMetric ? 1 : YARD_IN_METERS;
  // Physics: x = down range, y = up, z = lateral (+ right)
  return result.trajectory.map(
    (p) => new THREE.Vector3(p.z * unit, Math.max(p.y, 0) * unit, -p.x * unit),
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export default function BallFlightCanvas({
  result,
  shotKey = 0,
  preview = null,
  dispersion = null,
  wind = null,
  isMetric,
  quality = "ultra",
  onRenderFailure,
  onPerformanceSample,
}: BallFlightCanvasProps) {
  const { t } = useTranslation("simulator");
  const containerRef = useRef<HTMLDivElement>(null);
  const rangeRef = useRef<RangeScene | null>(null);
  const ballRef = useRef<{ ball: THREE.Mesh; shadow: THREE.Mesh } | null>(null);
  const shotRef = useRef<ShotVisuals | null>(null);
  const previewRef = useRef<{ frame: ShotFrame; dispose: () => void } | null>(
    null,
  );
  const playedKeyRef = useRef<number | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<CameraPreset>("tee");
  const [sceneReady, setSceneReady] = useState(false);

  // Callbacks and unit live in refs so the scene is only built once per quality.
  const failureRef = useRef(onRenderFailure);
  const perfRef = useRef(onPerformanceSample);
  const isMetricRef = useRef(isMetric);
  useEffect(() => {
    failureRef.current = onRenderFailure;
    perfRef.current = onPerformanceSample;
    isMetricRef.current = isMetric;
  });

  // --- Scene lifecycle -----------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let range: RangeScene;
    try {
      range = createRangeScene(container, {
        quality,
        source: "simulator",
        isMetric: isMetricRef.current,
        onPerformanceSample: (sample) => perfRef.current?.(sample),
        onViewChange: (preset) => setActiveView(preset),
        onReady: () => setSceneReady(true),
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

    const golfBall = createGolfBall();
    const ball = golfBall.mesh;
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 24),
      new THREE.MeshBasicMaterial({
        color: 0x08140b,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.renderOrder = 3;
    ball.userData.height = TEE_HEIGHT;
    range.scene.add(ball, shadow);
    ballRef.current = { ball, shadow };

    // True size up close, enlarged with distance so it stays readable
    const removeListener = range.addFrameListener(() => {
      const height: number = ball.userData.height ?? 0;
      const distance = range.camera.position.distanceTo(ball.position);
      const radius = Math.max(BALL_RADIUS, distance * 0.0052);
      ball.scale.setScalar(radius);
      ball.position.y = height + radius;
      shadow.position.set(ball.position.x, 0.012, ball.position.z);
      shadow.scale.setScalar(radius * 1.15);
      // The real shadow map covers the ball up close; the blob takes over far away
      const farBlob = THREE.MathUtils.smoothstep(distance, 6, 30);
      (shadow.material as THREE.MeshBasicMaterial).opacity =
        0.36 * farBlob * (1 - Math.min(height / 45, 0.8));
    });

    return () => {
      removeListener();
      shotRef.current?.dispose();
      shotRef.current = null;
      previewRef.current?.dispose();
      previewRef.current = null;
      ballRef.current = null;
      rangeRef.current = null;
      playedKeyRef.current = null;
      shadow.geometry.dispose();
      (shadow.material as THREE.Material).dispose();
      golfBall.dispose();
      range.dispose();
      setSceneReady(false);
    };
  }, [quality]);

  // --- Units: only the marker boards change --------------------------------
  const lastUnitRef = useRef(isMetric);
  useEffect(() => {
    if (!rangeRef.current || lastUnitRef.current === isMetric) return;
    lastUnitRef.current = isMetric;
    rangeRef.current.setUnit(isMetric);
  }, [isMetric, quality]);

  // --- Launched shot --------------------------------------------------------
  useEffect(() => {
    const range = rangeRef.current;
    const ballParts = ballRef.current;
    if (!range || !ballParts) return;
    const { ball } = ballParts;

    shotRef.current?.dispose();
    shotRef.current = null;

    if (!result || result.trajectory.length < 2) {
      ball.position.x = 0;
      ball.position.z = 0;
      ball.userData.height = TEE_HEIGHT;
      if (playedKeyRef.current !== null) {
        playedKeyRef.current = null;
        range.setCloseUp(null);
        range.setView("tee", undefined, prefersReducedMotion() ? 0 : 900);
      }
      return;
    }

    const unit = isMetric ? 1 : YARD_IN_METERS;
    const unitLabel = isMetric ? "m" : "yd";
    const points = toScenePoints(result, isMetric);
    const lastIndex = points.length - 1;
    const landing = points[lastIndex];

    let apexIndex = 0;
    points.forEach((p, i) => {
      if (p.y > points[apexIndex].y) apexIndex = i;
    });
    const apex = points[apexIndex];

    // Bounces and roll after the first landing, with their own clock
    const groundPath = (result.ground ?? []).map((p) => ({
      point: new THREE.Vector3(
        p.z * unit,
        Math.max(p.y, 0) * unit,
        -p.x * unit,
      ),
      t: p.t,
    }));
    if (groundPath.length === 0)
      groundPath.push({ point: landing.clone().setY(0), t: 0 });
    const groundTime = groundPath[groundPath.length - 1].t;
    const restPoint = groundPath[groundPath.length - 1].point.clone().setY(0);
    const groundLength = restPoint.distanceTo(landing.clone().setY(0));

    const frame: ShotFrame = {
      carry: Math.max(-restPoint.z, 40),
      apex: apex.y,
      offline: restPoint.x,
    };

    const group = new THREE.Group();
    range.scene.add(group);

    const tracer = range.createTracer(points);
    group.add(tracer.group);

    const groundLine =
      groundPath.length > 1 && groundLength > 0.5
        ? range.createTracer(
            groundPath.map(({ point }) => point.clone().setY(point.y + 0.05)),
            {
              coreColor: 0xffffff,
              edgeColor: 0xffffff,
              coreWidth: 1.6,
              edgeWidth: 1.6,
              groundShadow: false,
            },
          )
        : null;
    if (groundLine) group.add(groundLine.group);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.78, 1, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(landing.x, 0.07, landing.z);
    ring.renderOrder = 5;
    group.add(ring);

    const apexDot = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({
        color: SIGNAL_ORANGE,
        fog: false,
        toneMapped: false,
      }),
    );
    apexDot.position.copy(apex);
    apexDot.renderOrder = 8;
    group.add(apexDot);

    const apexLabel: RangeLabel = range.createLabel(
      t("results.apex", { defaultValue: "Apex" }),
      `${Math.round(result.maxHeight)} ${unitLabel}`,
      SIGNAL_ORANGE,
    );
    apexLabel.sprite.position.copy(apex);
    group.add(apexLabel.sprite);

    const carryLabel: RangeLabel = range.createLabel(
      t("results.carryShort", { defaultValue: "Carry" }),
      `${Math.round(result.carry)} ${unitLabel}`,
    );
    carryLabel.sprite.position.set(landing.x, 0.2, landing.z);
    carryLabel.sprite.center.set(0.5, 1.5);
    group.add(carryLabel.sprite);

    // Playback clocks. Flight and ground time are compressed to stay watchable.
    const flightScale =
      result.flightTime /
      Math.min(Math.max(result.flightTime / PLAYBACK_SPEED, 2.2), 5);
    const groundScale = Math.max(1, groundTime / 3.5);
    const backspinRate = (result.totalSpin * Math.PI * 2) / 60;
    const launchDirection = points[Math.min(2, lastIndex)]
      .clone()
      .sub(points[0])
      .normalize();

    let phase: "hold" | "flight" | "ground" | "done" = "done";
    let wallMs = 0;
    let flightT = 0;
    let groundT = 0;
    let groundCursor = 0;
    const scratch = new THREE.Vector3();
    const scratch2 = new THREE.Vector3();

    const showFinal = () => {
      phase = "done";
      range.setCloseUp(null);
      tracer.setProgress(tracer.segmentCount);
      groundLine?.setProgress(groundLine.segmentCount);
      ring.visible = true;
      apexDot.visible = true;
      apexLabel.sprite.visible = true;
      carryLabel.sprite.visible = true;
      ball.position.x = restPoint.x;
      ball.position.z = restPoint.z;
      ball.userData.height = 0;
    };

    const settleCamera = (durationMs: number) => {
      range.setView("overview", frame, durationMs);
    };

    // Low and close for the strike, easing back to the usual chase view
    const closeView = {
      position: new THREE.Vector3(0.34, 0.085, 0.42),
      target: new THREE.Vector3(0, 0.07, -0.12),
    };
    const followBall = (dt: number) => {
      const sinceLaunch = wallMs - IMPACT_HOLD_MS;
      const release = THREE.MathUtils.smoothstep(
        sinceLaunch,
        IMPACT_SLOW_MS * 0.55,
        IMPACT_SLOW_MS + IMPACT_RAMP_MS,
      );
      const ballPoint = scratch2.set(
        ball.position.x,
        ball.userData.height ?? 0,
        ball.position.z,
      );

      scratch.set(ball.position.x * 0.12 + 1.1, 2.7 + frame.apex * 0.05, 8.5);
      scratch.lerpVectors(closeView.position, scratch, release);
      range.camera.position.lerp(
        scratch,
        1 - Math.exp(-dt * (release < 1 ? 6 : 1.8)),
      );

      scratch.set(ballPoint.x, Math.max(ballPoint.y * 0.8, 2.4), ballPoint.z);
      if (release < 1) {
        const near = scratch2.copy(closeView.target).lerp(ballPoint, 0.7);
        scratch.lerpVectors(near, scratch, release);
      }
      range.controls.target.lerp(
        scratch,
        1 - Math.exp(-dt * (release < 1 ? 8 : 3.2)),
      );

      range.setCloseUp(
        release < 0.6
          ? Math.max(0.6, range.camera.position.distanceTo(ballPoint))
          : null,
      );
    };

    const start = () => {
      wallMs = 0;
      flightT = 0;
      groundT = 0;
      groundCursor = 0;
      phase = "hold";
      tracer.setProgress(0);
      groundLine?.setProgress(0);
      ring.visible = false;
      apexDot.visible = false;
      apexLabel.sprite.visible = false;
      carryLabel.sprite.visible = false;
      ball.position.x = 0;
      ball.position.z = 0;
      ball.rotation.set(0, 0, 0);
      ball.userData.height = TEE_HEIGHT;
      range.flyTo(closeView, 0);
      range.setFollow(followBall);
    };

    const removeListener = range.addFrameListener((dt) => {
      const pulse = 1 + 0.06 * Math.sin(performance.now() * 0.004);
      const ringDistance = range.camera.position.distanceTo(ring.position);
      ring.scale.setScalar(Math.max(1.6, ringDistance * 0.016) * pulse);
      apexDot.scale.setScalar(
        Math.max(
          0.12,
          range.camera.position.distanceTo(apexDot.position) * 0.0042,
        ),
      );

      if (phase === "done") return;
      wallMs += dt * 1000;

      if (phase === "hold") {
        if (wallMs < IMPACT_HOLD_MS) return;
        phase = "flight";
        range.burst(new THREE.Vector3(0, 0.02, 0), launchDirection, 0.7);
      }

      if (phase === "flight") {
        const sinceLaunch = wallMs - IMPACT_HOLD_MS;
        const ramp = THREE.MathUtils.smoothstep(
          sinceLaunch,
          IMPACT_SLOW_MS,
          IMPACT_SLOW_MS + IMPACT_RAMP_MS,
        );
        // Ease out of slow motion geometrically so the ball does not jump away
        const timeScale =
          IMPACT_TIME_SCALE *
          Math.pow(flightScale / IMPACT_TIME_SCALE, ramp * ramp);
        flightT = Math.min(flightT + dt * timeScale, result.flightTime);
        const cursor = (flightT / result.flightTime) * lastIndex;
        const index = Math.min(Math.floor(cursor), lastIndex - 1);
        scratch.lerpVectors(points[index], points[index + 1], cursor - index);
        ball.position.x = scratch.x;
        ball.position.z = scratch.z;
        ball.userData.height =
          scratch.y + TEE_HEIGHT * Math.max(0, 1 - flightT * 4);
        ball.rotation.x += backspinRate * dt * timeScale;
        tracer.setProgress(cursor);
        if (cursor >= apexIndex) {
          apexDot.visible = true;
          apexLabel.sprite.visible = true;
        }
        if (flightT >= result.flightTime) {
          ring.visible = true;
          carryLabel.sprite.visible = true;
          tracer.setProgress(tracer.segmentCount);
          const descent = landing
            .clone()
            .sub(points[Math.max(lastIndex - 2, 0)])
            .setY(0);
          if (descent.lengthSq() > 1e-6) descent.normalize();
          range.burst(landing.clone().setY(0.02), descent, 2.6);
          phase =
            groundPath.length > 1 && groundTime > 0.05 ? "ground" : "done";
          if (phase === "done") {
            showFinal();
            settleCamera(1500);
          }
        }
        return;
      }

      groundT = Math.min(groundT + dt * groundScale, groundTime);
      while (
        groundCursor < groundPath.length - 2 &&
        groundPath[groundCursor + 1].t <= groundT
      ) {
        groundCursor += 1;
      }
      const from = groundPath[groundCursor];
      const to = groundPath[Math.min(groundCursor + 1, groundPath.length - 1)];
      const span = Math.max(to.t - from.t, 1e-4);
      const mix = Math.min(Math.max((groundT - from.t) / span, 0), 1);
      scratch.lerpVectors(from.point, to.point, mix);
      const step = scratch2
        .set(scratch.x - ball.position.x, 0, scratch.z - ball.position.z)
        .length();
      ball.position.x = scratch.x;
      ball.position.z = scratch.z;
      ball.userData.height = scratch.y;
      ball.rotation.x -= step / Math.max(ball.scale.x, BALL_RADIUS);
      groundLine?.setProgress(groundCursor + mix);
      if (groundT >= groundTime) {
        showFinal();
        settleCamera(1500);
      }
    });

    const play = () => {
      if (prefersReducedMotion()) {
        showFinal();
        settleCamera(0);
      } else {
        start();
      }
    };

    if (playedKeyRef.current !== shotKey) {
      playedKeyRef.current = shotKey;
      play();
    } else {
      // Same shot re-rendered (e.g. unit switch): keep the finished state
      showFinal();
    }

    shotRef.current = {
      frame,
      replay: play,
      dispose: () => {
        removeListener();
        range.setFollow(null);
        range.setCloseUp(null);
        tracer.dispose();
        groundLine?.dispose();
        apexLabel.dispose();
        carryLabel.dispose();
        ring.geometry.dispose();
        (ring.material as THREE.Material).dispose();
        apexDot.geometry.dispose();
        (apexDot.material as THREE.Material).dispose();
        group.removeFromParent();
      },
    };
  }, [result, shotKey, isMetric, quality, t]);

  // --- Spread of repeated shots ----------------------------------------------
  useEffect(() => {
    const range = rangeRef.current;
    if (!range || !dispersion || dispersion.points.length === 0) return;
    const unit = isMetric ? 1 : YARD_IN_METERS;
    const group = new THREE.Group();
    range.scene.add(group);

    const dotGeometry = new THREE.CircleGeometry(1, 20);
    dotGeometry.rotateX(-Math.PI / 2);
    const dotMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const dots = new THREE.InstancedMesh(
      dotGeometry,
      dotMaterial,
      dispersion.points.length,
    );
    dots.frustumCulled = false;
    dots.renderOrder = 4;
    group.add(dots);

    const ellipses = dispersion.ellipses.map((ellipse) => {
      const loop: THREE.Vector3[] = [];
      const cos = Math.cos(ellipse.rotation);
      const sin = Math.sin(ellipse.rotation);
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const along = ellipse.semiX * Math.cos(a);
        const across = ellipse.semiZ * Math.sin(a);
        const downRange = ellipse.centerX + along * cos - across * sin;
        const lateral = ellipse.centerZ + along * sin + across * cos;
        loop.push(new THREE.Vector3(lateral * unit, 0.08, -downRange * unit));
      }
      const line = range.createTracer(loop, {
        coreColor: ellipse.sigma === 1 ? SIGNAL_ORANGE : 0xffffff,
        edgeColor: ellipse.sigma === 1 ? SIGNAL_ORANGE : 0xffffff,
        coreWidth: ellipse.sigma === 1 ? 2.2 : 1.4,
        edgeWidth: ellipse.sigma === 1 ? 2.2 : 1.4,
        groundShadow: false,
      });
      line.setProgress(line.segmentCount);
      group.add(line.group);
      return line;
    });

    const dummy = new THREE.Object3D();
    const removeListener = range.addFrameListener(() => {
      dispersion.points.forEach((point, i) => {
        dummy.position.set(point.offline * unit, 0.07, -point.carry * unit);
        const distance = range.camera.position.distanceTo(dummy.position);
        dummy.scale.setScalar(Math.max(0.22, distance * 0.0032));
        dummy.updateMatrix();
        dots.setMatrixAt(i, dummy.matrix);
      });
      dots.instanceMatrix.needsUpdate = true;
    });

    return () => {
      removeListener();
      ellipses.forEach((line) => line.dispose());
      dotGeometry.dispose();
      dotMaterial.dispose();
      group.removeFromParent();
    };
  }, [dispersion, isMetric, quality]);

  // --- Wind on the grass and flag ---------------------------------------------
  useEffect(() => {
    const range = rangeRef.current;
    if (!range) return;
    const speed = wind?.speed ?? 0;
    const heading = THREE.MathUtils.degToRad(wind?.direction ?? 0);
    // 0 = headwind (towards the tee, +Z), 90 = blowing left to right (+X)
    range.setWind(Math.sin(heading) * speed, Math.cos(heading) * speed);
  }, [wind?.speed, wind?.direction, quality]);

  // --- Predicted path for the current inputs --------------------------------
  useEffect(() => {
    const range = rangeRef.current;
    if (!range) return;
    previewRef.current?.dispose();
    previewRef.current = null;
    if (!preview || preview.trajectory.length < 2) return;

    const points = toScenePoints(preview, isMetric);
    const landing = points[points.length - 1];
    const path = range.createDashedPath(points);
    range.scene.add(path.group);

    const dot = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 1, 40),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(landing.x, 0.06, landing.z);
    dot.renderOrder = 4;
    range.scene.add(dot);

    const removeListener = range.addFrameListener(() => {
      dot.scale.setScalar(
        Math.max(1.2, range.camera.position.distanceTo(dot.position) * 0.011),
      );
    });

    previewRef.current = {
      frame: {
        carry: Math.max(-landing.z, 40),
        apex: points.reduce((max, p) => Math.max(max, p.y), 0),
        offline: landing.x,
      },
      dispose: () => {
        removeListener();
        path.dispose();
        dot.removeFromParent();
        dot.geometry.dispose();
        (dot.material as THREE.Material).dispose();
      },
    };
  }, [preview, isMetric, quality]);

  const handleView = useCallback((preset: CameraPreset) => {
    const range = rangeRef.current;
    if (!range) return;
    const frame = shotRef.current?.frame ?? previewRef.current?.frame;
    range.setView(preset, frame, prefersReducedMotion() ? 0 : 1000);
  }, []);

  const handleReplay = useCallback(() => {
    shotRef.current?.replay();
  }, []);

  if (renderError) {
    return (
      <div className="sim-canvas-fallback" role="status">
        <h4>
          {t("fallback.title", { defaultValue: "3D simulator unavailable" })}
        </h4>
        <p>
          {t("fallback.message", {
            defaultValue: "WebGL could not be initialized on this device.",
          })}
        </p>
      </div>
    );
  }

  const views: { id: CameraPreset; label: string }[] = [
    { id: "tee", label: t("camera.tee", { defaultValue: "Tee" }) },
    { id: "side", label: t("camera.side", { defaultValue: "Side" }) },
    { id: "top", label: t("camera.top", { defaultValue: "Top" }) },
    {
      id: "overview",
      label: t("camera.overview", { defaultValue: "Overview" }),
    },
  ];

  return (
    <div className="sim-canvas-wrap">
      <div ref={containerRef} className="sim-canvas" />
      {!sceneReady && (
        <div className="sim-canvas-loading" role="status">
          {t("quality.loadingScene", { defaultValue: "Loading 3D scene..." })}
        </div>
      )}
      <div className="sim-canvas-tools">
        <div
          className="sim-view-switch"
          role="group"
          aria-label={t("camera.label", { defaultValue: "Camera view" })}
        >
          {views.map((view) => (
            <button
              key={view.id}
              type="button"
              className={activeView === view.id ? "is-active" : undefined}
              aria-pressed={activeView === view.id}
              onClick={() => handleView(view.id)}
            >
              {view.label}
            </button>
          ))}
        </div>
        {result && (
          <button type="button" className="sim-replay" onClick={handleReplay}>
            {t("buttons.replay", { defaultValue: "Replay" })}
          </button>
        )}
      </div>
    </div>
  );
}
