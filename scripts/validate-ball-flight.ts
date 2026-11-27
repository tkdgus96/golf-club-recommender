// Checks the ball flight model against TrackMan PGA Tour averages and a few
// rule-of-thumb wind, altitude and curvature numbers.
// Run from the repo root:
//   client/node_modules/.bin/esbuild scripts/validate-ball-flight.ts --bundle --platform=node --outfile=/tmp/validate-ball-flight.cjs && node /tmp/validate-ball-flight.cjs
import { calculateBallFlight } from "../client/src/utils/ballFlight";
const base = { clubSpeed: 100, clubFaceAngle: 0, clubPathAngle: 0 };
const tour: [string, number, number, number, number, number, number][] = [
  ["Driver", 167, 10.9, 2686, 275, 32, 38],
  ["3-wood", 158, 9.2, 3655, 243, 30, 43],
  ["5-iron", 132, 12.1, 5361, 194, 31, 49],
  ["7-iron", 120, 16.3, 7097, 172, 32, 50],
  ["9-iron", 109, 20.4, 8647, 148, 30, 51],
  ["PW", 102, 24.2, 9304, 136, 29, 52],
];
let ok = true;
console.log("club     carry (target, err)   apex (target, err)   land (target)  total  time");
for (const [name, s, l, sp, c, a, la] of tour) {
  const r = calculateBallFlight({ ...base, ballSpeed: s, launchAngle: l, backspin: sp });
  const ce = (r.carry / c - 1) * 100, ae = (r.maxHeight / a - 1) * 100;
  if (Math.abs(ce) > 3 || Math.abs(ae) > 10) ok = false;
  console.log(`${name.padEnd(8)} ${r.carry.toFixed(1)} (${c}, ${ce.toFixed(1)}%)   ${r.maxHeight.toFixed(1)} (${a}, ${ae.toFixed(1)}%)   ${r.landingAngle} (${la})   ${r.total.toFixed(1)}  ${r.flightTime}`);
}
const d = { ...base, ballSpeed: 155, launchAngle: 12, backspin: 2600 };
const straight = calculateBallFlight(d);
const slice = calculateBallFlight({ ...d, clubFaceAngle: 4, clubPathAngle: -3 });
const one = calculateBallFlight({ ...d, clubFaceAngle: 1, clubPathAngle: 0 });
// curve = lateral at landing minus where the start line alone would put it
const startDir = (r: typeof slice, face: number, path: number) => r.carry * Math.tan(((face * 0.85 + path * 0.15) * Math.PI) / 180);
console.log(`\ndriver 155/12/2600 straight: carry ${straight.carry.toFixed(1)} total ${straight.total.toFixed(1)}`);
console.log(`slice face+4 path-3: carry ${slice.carry.toFixed(1)} offline@carry ${slice.carryOffline.toFixed(1)} curve ${(slice.carryOffline - startDir(slice, 4, -3)).toFixed(1)} axis ${slice.spinAxis} side ${slice.sideSpin}`);
console.log(`face+1 path0: offline@carry ${one.carryOffline.toFixed(1)} axis ${one.spinAxis}`);
const dr = { ...base, ballSpeed: 167, launchAngle: 10.9, backspin: 2686 };
const ref = calculateBallFlight(dr);
const w = 4.4704; // 10 mph
const head = calculateBallFlight({ ...dr, conditions: { windSpeed: w, windDirection: 0 } });
const tail = calculateBallFlight({ ...dr, conditions: { windSpeed: w, windDirection: 180 } });
const cross = calculateBallFlight({ ...dr, conditions: { windSpeed: w, windDirection: 90 } });
const denver = calculateBallFlight({ ...dr, conditions: { altitude: 1600 } });
const hot = calculateBallFlight({ ...dr, conditions: { temperature: 35 } });
console.log(`\nheadwind 10mph: ${(head.carry - ref.carry).toFixed(1)} yd | tailwind: +${(tail.carry - ref.carry).toFixed(1)} yd | crosswind L->R: offline ${cross.carryOffline.toFixed(1)} yd`);
console.log(`Denver 1600m: +${((denver.carry / ref.carry - 1) * 100).toFixed(1)}% | 35C: +${((hot.carry / ref.carry - 1) * 100).toFixed(1)}%`);
for (const f of ["soft", "normal", "firm"] as const) {
  const r = calculateBallFlight({ ...dr, conditions: { firmness: f } });
  const pw = calculateBallFlight({ ...base, ballSpeed: 102, launchAngle: 24.2, backspin: 9304, conditions: { firmness: f } });
  const i7 = calculateBallFlight({ ...base, ballSpeed: 120, launchAngle: 16.3, backspin: 7097, conditions: { firmness: f } });
  console.log(`${f}: driver roll ${(r.total - r.carry).toFixed(1)} yd (${r.ground.length} pts, ${r.ground[r.ground.length - 1].t.toFixed(1)}s) | 7i roll ${(i7.total - i7.carry).toFixed(1)} | PW roll ${(pw.total - pw.carry).toFixed(1)}`);
}
console.log(ok ? "\nTOUR TABLE: PASS" : "\nTOUR TABLE: FAIL");

if (!ok) process.exit(1);
