// lib/moveDetector.js
//
// Turns a stream of pose keypoint samples into rep counts for a specific
// movement (jab, hook, squat, slip, etc). Since we sample photos roughly
// 2-3 times per second rather than a continuous video stream, each
// detector tracks a simple resting <-> active state machine: a rep counts
// the moment the body returns to "resting" after having crossed into
// "active" territory. Hysteresis (a lower exit threshold than the entry
// threshold) keeps single noisy frames from causing false double-counts.
//
// NOTE: these thresholds are an educated starting point based on body-
// proportion heuristics, not values tuned against real recorded footage.
// Expect to nudge the `threshold` numbers in trainingPrograms.js after
// testing against an actual phone + person, the same way any pose-based
// fitness app needs a calibration pass.

const MIN_SCORE = 0.15; // ignore keypoints the model isn't confident about — lowered so fast-punch motion blur (which drags confidence down on real, valid detections) doesn't discard the peak-extension frame

function dist(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

// Angle at vertex b, formed by points a-b-c, in degrees
function angleAt(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const mag1 = Math.sqrt(v1x ** 2 + v1y ** 2);
  const mag2 = Math.sqrt(v2x ** 2 + v2y ** 2);
  if (mag1 === 0 || mag2 === 0) return null;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (mag1 * mag2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function confident(...points) {
  return points.every((p) => p && p.score >= MIN_SCORE);
}

// Shoulder width as a scale-invariant reference distance — lets the same
// thresholds work whether the person is closer/farther or built differently.
function bodyScale(kp) {
  if (confident(kp.left_shoulder, kp.right_shoulder)) {
    return dist(kp.left_shoulder, kp.right_shoulder);
  }
  return null;
}

// Guard check for defensive movements (slips, bob & weave) — both wrists
// must be visibly above their respective elbows, simulating hands held up
// near the face/temples rather than down at the sides. If either wrist
// isn't confidently tracked, this fails open (returns true) rather than
// blocking detection entirely on a brief tracking dropout — confidence
// gaps on individual keypoints are common and shouldn't punish form that
// might actually be correct.
function handsUp(kp) {
  const checks = [
    [kp.left_wrist, kp.left_elbow],
    [kp.right_wrist, kp.right_elbow],
  ];
  for (const [wrist, elbow] of checks) {
    // FAIL-CLOSED: an unconfident/unclear reading is treated as NOT
    // guarding, not assumed fine — matches the punch off-hand guards.
    if (!confident(wrist, elbow) || wrist.y >= elbow.y) return false;
  }
  return true;
}

// "lead"/"rear" resolve to actual left/right keypoints based on stance
function resolveSide(handRole, stance) {
  const leadSide = stance === 'Southpaw' ? 'right' : 'left';
  const rearSide = stance === 'Southpaw' ? 'left' : 'right';
  if (handRole === 'lead') return leadSide;
  if (handRole === 'rear') return rearSide;
  return null;
}

// ── PUNCH-TYPE CLASSIFIER ────────────────────────────────────────────
// From a single peak-extension frame, decide WHICH punch was thrown:
// straight (jab/cross), hook, or uppercut. Pure geometry — no ML model,
// no training data — so every decision is traceable to arm angles.
// This is what lets the training lab reject "wrong punch" reps instead of
// counting any arm motion as the assigned punch.
const PUNCH_FRIENDLY = {
  jab: 'jab', cross: 'cross',
  lead_hook: 'hook', rear_hook: 'hook',
  lead_uppercut: 'uppercut', rear_uppercut: 'uppercut',
};
export function punchName(id) {
  return PUNCH_FRIENDLY[id] || (id ? String(id).replace(/_/g, ' ') : 'punch');
}

// Returns { id, side, role, kind, confident } or null if no arm is clearly punching.
export function classifyPunch(kp, stance) {
  const scale = bodyScale(kp);
  if (!scale) return null;
  const leadSide = stance === 'Southpaw' ? 'right' : 'left';

  // Pick the more "engaged" arm (further from a relaxed guard) as the puncher.
  let best = null;
  for (const side of ['left', 'right']) {
    const shoulder = kp[`${side}_shoulder`], elbow = kp[`${side}_elbow`], wrist = kp[`${side}_wrist`];
    if (!confident(shoulder, elbow, wrist)) continue;
    const elbowAngle = angleAt(shoulder, elbow, wrist);
    if (elbowAngle === null) continue;
    const lateral = Math.abs(wrist.x - shoulder.x) / scale;   // horizontal travel from shoulder
    const rise    = (shoulder.y - wrist.y) / scale;           // + = wrist above shoulder (image y grows down)
    const straightness = Math.max(0, Math.min(1, (elbowAngle - 120) / 60)); // 0 @120°, 1 @180°
    const engagement = Math.max(straightness, lateral, rise + 0.2);
    if (best === null || engagement > best.engagement) best = { side, elbowAngle, lateral, rise, engagement };
  }
  if (!best || best.engagement < 0.4) return null; // nothing clearly thrown this frame

  const { side, elbowAngle, lateral, rise } = best;
  const role = side === leadSide ? 'lead' : 'rear';

  // Dominant-signature classification.
  let kind, isConfident;
  if (rise >= 0.15 && elbowAngle < 155) {                 // wrist driving upward, arm not straight
    kind = 'uppercut'; isConfident = rise >= 0.25;
  } else if (elbowAngle >= 155 && lateral < 0.4) {        // straight & forward
    kind = 'straight'; isConfident = elbowAngle >= 165 && lateral < 0.3;
  } else if (lateral >= 0.3 && elbowAngle < 155) {        // bent & swung wide
    kind = 'hook'; isConfident = lateral >= 0.45 && elbowAngle < 145;
  } else {                                                // ambiguous — best guess, low confidence
    kind = elbowAngle >= 150 ? 'straight' : 'hook'; isConfident = false;
  }

  const id = kind === 'straight' ? (role === 'lead' ? 'jab' : 'cross')
           : kind === 'hook'     ? (role === 'lead' ? 'lead_hook' : 'rear_hook')
           :                       (role === 'lead' ? 'lead_uppercut' : 'rear_uppercut');

  return { id, side, role, kind, confident: isConfident };
}

// ── FORM SCORER (the "AI Form Coach") ────────────────────────────────
// Grades ONE punch at its peak frame on four coaching dimensions, each 0–100:
//   Guard (off-hand up), Extension (correct punch shape), Power (hip/shoulder
//   rotation), Balance (upright, not over-leaning). Weighted into a single
//   score, with the weakest dimension surfaced as a spoken correction.
// Pure geometry from MoveNet keypoints — explainable, on-device.
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function methodToKind(method) {
  return method === 'lateral_arc' ? 'hook' : method === 'upward_arc' ? 'uppercut' : 'straight';
}
function extensionCue(kind) {
  return kind === 'hook' ? 'Tighten your hook — elbow at 90°'
       : kind === 'uppercut' ? 'Drive the uppercut upward'
       : 'Extend your arm fully';
}

export function scorePunchForm(kp, side, kind, stance) {
  const scale = bodyScale(kp);
  const other = side === 'left' ? 'right' : 'left';
  const shoulder = kp[`${side}_shoulder`], elbow = kp[`${side}_elbow`], wrist = kp[`${side}_wrist`];
  const oWrist = kp[`${other}_wrist`], oElbow = kp[`${other}_elbow`];
  const nose = kp.nose;
  const ls = kp.left_shoulder, rs = kp.right_shoulder, lh = kp.left_hip, rh = kp.right_hip;

  // Guard — the off hand should be up near the face.
  let guard = 0.6;
  if (scale && confident(oWrist, oElbow)) {
    guard = clamp01(((oElbow.y - oWrist.y) / scale + 0.1) / 0.35);
    if (confident(nose)) guard = clamp01(0.6 * guard + 0.4 * (1 - clamp01(Math.abs(oWrist.y - nose.y) / scale)));
  }

  // Extension / shape — depends on the punch kind.
  let extension = 0.5;
  if (scale && confident(shoulder, elbow, wrist)) {
    const ang = angleAt(shoulder, elbow, wrist);
    const rise = (shoulder.y - wrist.y) / scale;
    if (ang !== null) {
      if (kind === 'hook')          extension = clamp01(1 - Math.abs(ang - 95) / 60);  // best ~90–100°
      else if (kind === 'uppercut') extension = clamp01((rise + 0.1) / 0.45);          // wrist driving up
      else                          extension = clamp01((ang - 120) / 55);             // straight → full
    }
  }

  // Power — torso/shoulder rotation relative to the hips.
  let power = 0.6;
  if (scale && confident(ls, rs, lh, rh)) {
    power = clamp01((Math.abs((ls.x + rs.x) / 2 - (lh.x + rh.x) / 2) / scale) / 0.35);
  }

  // Balance — upright, not over-leaning past the base.
  let balance = 0.7;
  if (scale && confident(nose, lh, rh)) {
    balance = clamp01(1 - (Math.abs(nose.x - (lh.x + rh.x) / 2) / scale - 0.35) / 0.45);
  }

  const W = {
    jab:      { guard: .35, extension: .40, power: .10, balance: .15 },
    cross:    { guard: .30, extension: .30, power: .30, balance: .10 },
    hook:     { guard: .30, extension: .30, power: .30, balance: .10 },
    uppercut: { guard: .30, extension: .35, power: .15, balance: .20 },
  };
  const leadSide = stance === 'Southpaw' ? 'right' : 'left';
  const wk = kind === 'straight' ? (side === leadSide ? 'jab' : 'cross') : kind;
  const w = W[wk] || W.jab;
  const score01 = w.guard * guard + w.extension * extension + w.power * power + w.balance * balance;

  const worst = Object.entries({ guard, extension, power, balance }).sort((a, b) => a[1] - b[1])[0][0];
  const cue = worst === 'guard' ? 'Keep your guard up'
            : worst === 'extension' ? extensionCue(kind)
            : worst === 'power' ? 'Rotate your hips into it'
            : 'Stay balanced';

  return {
    score: Math.round(score01 * 100),
    guard: Math.round(guard * 100), extension: Math.round(extension * 100),
    power: Math.round(power * 100), balance: Math.round(balance * 100),
    cue,
  };
}

export class MoveDetector {
  constructor(movement, stance) {
    this.movement = movement;
    this.stance = stance;
    this.armed = true;          // true = ready to count the next rep
    this.lastMetric = 0;        // previous sample's metric value
    this.history = [];          // rolling window of recent metric readings — personal baseline
    this.lastRepTime = 0;
    this.repLog = [];           // { t: timestamp, quality: 0-1 } for every counted rep — used for the coach report
    this._restingAnkleY = undefined; // used by jump detection as a ground baseline
  }

  reset() {
    this.armed = true;
    this.lastMetric = 0;
    this.history = [];
    this.lastRepTime = 0;
    this.repLog = [];
    this._restingAnkleY = undefined;
  }

  // Summarizes this session's reps into coach-facing stats. Call once the
  // session ends. Returns null if no reps were logged.
  getSessionSummary() {
    const n = this.repLog.length;
    if (n === 0) return null;

    const avgQuality = this.repLog.reduce((s, r) => s + r.quality, 0) / n;

    let gaps = [];
    for (let i = 1; i < n; i++) gaps.push((this.repLog[i].t - this.repLog[i - 1].t) / 1000);

    const avgGapSec = gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
    let consistencyPct = null;
    if (gaps.length >= 2) {
      const mean = avgGapSec;
      const variance = gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length;
      const stdev = Math.sqrt(variance);
      consistencyPct = Math.max(0, Math.min(100, Math.round((1 - stdev / Math.max(mean, 0.5)) * 100)));
    }

    // Longest streak of reps thrown with no gap longer than 4s between them
    let bestStreak = 1, currentStreak = 1;
    for (const g of gaps) {
      if (g <= 4) { currentStreak++; bestStreak = Math.max(bestStreak, currentStreak); }
      else { currentStreak = 1; }
    }

    const totalSpanSec = n > 1 ? (this.repLog[n - 1].t - this.repLog[0].t) / 1000 : null;
    const paceRepsPerMin = totalSpanSec && totalSpanSec > 0 ? Math.round((n / totalSpanSec) * 60) : null;

    // ── Form Coach roll-up: average the per-punch form scores ──
    const formReps = this.repLog.filter((r) => r.form);
    let avgFormPct = null, form = null, grade = null, topWeakness = null;
    if (formReps.length) {
      const avg = (k) => Math.round(formReps.reduce((s, r) => s + r.form[k], 0) / formReps.length);
      form = { guard: avg('guard'), extension: avg('extension'), power: avg('power'), balance: avg('balance') };
      avgFormPct = Math.round(formReps.reduce((s, r) => s + r.form.score, 0) / formReps.length);
      grade = avgFormPct >= 90 ? 'A' : avgFormPct >= 80 ? 'B' : avgFormPct >= 70 ? 'C' : avgFormPct >= 60 ? 'D' : 'E';
      const WEAK = { guard: 'guard', extension: 'extension', power: 'power', balance: 'balance' };
      topWeakness = WEAK[Object.entries(form).sort((a, b) => a[1] - b[1])[0][0]];
    }

    return {
      reps: n,
      avgQualityPct: Math.round(avgQuality * 100),
      paceRepsPerMin,
      consistencyPct,
      bestStreak,
      avgFormPct,
      form,       // { guard, extension, power, balance } each 0–100
      grade,      // A–E
      topWeakness,
    };
  }

  // Feed one new keypoint sample. Returns true the moment a rep counts.
  //
  // A real punch always starts from a relaxed/guard position and snaps
  // OUT to extension — so we require a genuine RISE before counting, not
  // just "currently extended" (which also matches a static lean or
  // already-raised guard with no real punching motion). Earlier versions
  // required the arm to drop to one fixed near-zero value to count as
  // "relaxed," but real guards vary a lot between people — some hold a
  // tighter tuck, others a looser one. Instead, this tracks each
  // person's own recent baseline (a rolling window of their actual
  // readings) and requires a clear rise relative to THAT, so it adapts
  // to whatever a given person's guard naturally looks like.
  update(kp) {
    const metric = this._computeMetric(kp);
    if (metric === null) return false; // not confident enough this frame — skip it

    const threshold = this.movement.detection?.threshold ?? 0.5;
    const MIN_RISE = 0.15;     // how much higher than the recent baseline counts as a real rise (lowered — 0.22 was rejecting clean reps)
    const COOLDOWN_MS = 250;   // small extra safety margin against jitter
    const HISTORY_SIZE = 6;    // roughly the last ~1-2 seconds of samples

    // Use the BETTER of this sample and the previous one for the
    // threshold-crossing decision, so one off-peak frame during a fast
    // punch doesn't cause a real rep to be missed.
    const effectiveMetric = Math.max(metric, this.lastMetric);
    this.lastMetric = metric;
    const now = Date.now();

    // Personal baseline = the lowest reading seen recently, BEFORE this sample
    const baseline = this.history.length > 0 ? Math.min(...this.history) : effectiveMetric;
    const rise = effectiveMetric - baseline;

    this.history.push(effectiveMetric);
    if (this.history.length > HISTORY_SIZE) this.history.shift();

    if (this.armed && effectiveMetric >= threshold && rise >= MIN_RISE && now - this.lastRepTime >= COOLDOWN_MS) {
      this.armed = false;
      this.history = []; // start tracking a fresh baseline after this rep
      this.lastRepTime = now;

      // ── PUNCH-TYPE GATE ──
      // For punch trainings, verify the RIGHT punch was thrown. If the
      // classifier is CONFIDENT it was a different punch, don't count it —
      // coach the correction instead. If it's unsure, count anyway
      // (fail-open, so detection is never made less reliable than before).
      if (this.movement.type === 'punch') {
        const cls = classifyPunch(kp, this.stance);
        if (cls && cls.confident && cls.id !== this.movement.id) {
          return {
            counted: false, wrong: true, detectedId: cls.id,
            cue: `That looked like a ${punchName(cls.id)} — throw a ${punchName(this.movement.id)}!`,
          };
        }
        const type = cls?.id || this.movement.id;
        const side = cls?.side || resolveSide(this.movement.hand, this.stance);
        const kind = cls?.kind || methodToKind(this.movement.detection.method);
        const form = scorePunchForm(kp, side, kind, this.stance);
        this.repLog.push({ t: now, quality: effectiveMetric, type, form });
        return { counted: true, type, form };
      }

      this.repLog.push({ t: now, quality: effectiveMetric, type: this.movement.id });
      return { counted: true, type: this.movement.id };
    }
    // Re-arm once the metric settles back down close to its recent baseline
    if (!this.armed && rise <= MIN_RISE * 0.4) {
      this.armed = true; // back to relaxed/guard — ready for the next rep
    }
    return false;
  }

  _computeMetric(kp) {
    const det = this.movement.detection;
    switch (det.method) {
      case 'wrist_extension':       return this._wristExtension(kp, det);
      case 'lateral_arc':           return this._lateralArc(kp, det);
      case 'upward_arc':            return this._upwardArc(kp, det);
      case 'head_lateral':          return this._headLateral(kp, det);
      case 'head_vertical_lateral': return this._headVerticalLateral(kp);
      case 'hip_depth':             return this._hipDepth(kp);
      case 'knee_raise':            return this._kneeRaise(kp);
      case 'torso_rotation':        return this._torsoRotation(kp);
      case 'single_knee_depth':     return this._singleKneeDepth(kp);
      default: return null;
    }
  }

  // Straight punches (jab/cross) — the elbow straightens toward 180°.
  // Also checks the OPPOSITE arm stays relatively relaxed, so sloppy form
  // where both arms move together (or a body sway with arms hanging out)
  // doesn't get counted as a clean single-arm punch.
  _wristExtension(kp, det) {
    const isLead = det.primary.includes('lead');
    const side = resolveSide(isLead ? 'lead' : 'rear', this.stance);
    const otherSide = side === 'left' ? 'right' : 'left';

    const shoulder = kp[`${side}_shoulder`], elbow = kp[`${side}_elbow`], wrist = kp[`${side}_wrist`];
    const scale = bodyScale(kp);
    if (!confident(shoulder, elbow, wrist) || !scale) return null;

    // Punch-zone gate: a hanging/relaxed arm is also nearly fully straight
    // (elbow angle near 180°) — almost identical to a real punch by angle
    // alone. The difference is WHERE the wrist is. Measured relative to the
    // shoulder and normalized by body scale (shoulder width) — this avoids
    // depending on the hip keypoint, which gets noisy or loses confidence
    // during fast dynamic movement and was causing both false accepts
    // (gate silently disabled when hip wasn't confidently tracked) and
    // false rejects (a real punch's forward lean shifting hip position).
    const relativeDrop = (wrist.y - shoulder.y) / scale; // how far below the shoulder, in shoulder-widths
    if (relativeDrop > 1.0) return 0; // wrist has dropped down near hip/thigh level — not a punch

    // Off-hand guard: the differential check below compares arm straightness,
    // but a bent-but-not-raised off-arm (e.g. holding something at waist
    // height) can still pass that check while not actually guarding. This
    // explicit check requires the off-hand to be ABOVE its own elbow,
    // same as the guard used for hooks/uppercuts/slips.
    const oWristGuard = kp[`${otherSide}_wrist`], oElbowGuard = kp[`${otherSide}_elbow`];
    // FAIL-OPEN: only reject when we can CLEARLY see the off-hand is dropped.
    // A tracking dropout on the off-hand (common during fast motion) shouldn't
    // kill a clean punch — the differential check below still catches both
    // arms moving together whenever both arms are confidently visible.
    if (confident(oWristGuard, oElbowGuard) && oWristGuard.y >= oElbowGuard.y) return 0;

    const ang = angleAt(shoulder, elbow, wrist);
    if (ang === null) return null;
    const targetMetric = Math.max(0, Math.min(1, (ang - 90) / 85));

    // Differential check against the other arm, if we can see it clearly
    const oShoulder = kp[`${otherSide}_shoulder`], oElbow = kp[`${otherSide}_elbow`], oWrist = kp[`${otherSide}_wrist`];
    if (confident(oShoulder, oElbow, oWrist)) {
      const oAng = angleAt(oShoulder, oElbow, oWrist);
      if (oAng !== null) {
        const otherMetric = Math.max(0, Math.min(1, (oAng - 90) / 85));
        if (targetMetric - otherMetric < 0.15) return 0; // both arms moving together — not a clean single punch
      }
    }
    return targetMetric;
  }

  // Hooks — wrist swings laterally away from the body while the elbow stays bent.
  // The OFF-hand (not throwing the hook) must stay up guarding the face —
  // same concept as the slip guard, just only checking the one arm that
  // isn't actively punching.
  _lateralArc(kp, det) {
    const isLead = det.primary.includes('lead');
    const side = resolveSide(isLead ? 'lead' : 'rear', this.stance);
    const otherSide = side === 'left' ? 'right' : 'left';

    const shoulder = kp[`${side}_shoulder`], elbow = kp[`${side}_elbow`], wrist = kp[`${side}_wrist`];
    const scale = bodyScale(kp);
    if (!confident(shoulder, elbow, wrist) || !scale) return null;

    // Off-hand guard check
    const oWrist = kp[`${otherSide}_wrist`], oElbow = kp[`${otherSide}_elbow`];
    if (confident(oWrist, oElbow) && oWrist.y >= oElbow.y) return 0; // off-hand clearly dropped — not guarding (fail-open on a tracking dropout)

    const relativeDrop = (wrist.y - shoulder.y) / scale;
    if (relativeDrop > 1.0) return 0; // wrist dropped to hip/thigh level — not a punch

    const elbowAngle = angleAt(shoulder, elbow, wrist);
    if (elbowAngle !== null && elbowAngle > 158) return 0; // fully straight — that's a cross, not a hook
    const lateralOffset = Math.abs(wrist.x - shoulder.x) / scale;
    // Loosened from (lateralOffset - 0.3) / 0.8 — was demanding more lateral
    // travel than most clean, compact hooks actually produce.
    return Math.max(0, Math.min(1, (lateralOffset - 0.18) / 0.55));
  }

  // Uppercuts — wrist rises sharply relative to the shoulder line.
  // Uppercuts — wrist rises sharply relative to the shoulder line.
  // The off-hand (not throwing the uppercut) must stay up guarding.
  _upwardArc(kp, det) {
    const isLead = det.primary.includes('lead');
    const side = resolveSide(isLead ? 'lead' : 'rear', this.stance);
    const otherSide = side === 'left' ? 'right' : 'left';

    const shoulder = kp[`${side}_shoulder`], wrist = kp[`${side}_wrist`];
    const scale = bodyScale(kp);
    if (!confident(shoulder, wrist) || !scale) return null;

    const oWrist = kp[`${otherSide}_wrist`], oElbow = kp[`${otherSide}_elbow`];
    if (confident(oWrist, oElbow) && oWrist.y >= oElbow.y) return 0; // off-hand clearly dropped — not guarding (fail-open on a tracking dropout)

    // Image y grows downward, so a rise means wrist.y becomes smaller than shoulder.y
    const rise = (shoulder.y - wrist.y) / scale;
    return Math.max(0, Math.min(1, (rise + 0.2) / 0.9));
  }

  // Slip left/right — head shifts laterally off the body's center line.
  //
  // IMPORTANT: the camera faces the boxer, so the boxer's own right side
  // appears on the LEFT side of the image (same as facing someone directly
  // — their right hand lines up with your left). MoveNet returns raw image
  // coordinates, not person-corrected ones, so detecting the boxer's own
  // "right" requires checking for a NEGATIVE x-offset (image-left), not
  // positive — the inverse of what you'd naively expect.
  _headLateral(kp, det) {
    const nose = kp.nose, lh = kp.left_hip, rh = kp.right_hip;
    const scale = bodyScale(kp);
    if (!confident(nose, lh, rh) || !scale) return null;
    if (!handsUp(kp)) return 0; // hands must be up guarding — not a proper slip otherwise
    const centerX = (lh.x + rh.x) / 2;
    const offset = (nose.x - centerX) / scale;
    // Flipped vs. naive mapping — see comment above.
    const directional = det.direction === 'right' ? -offset : offset;
    return Math.max(0, Math.min(1, directional / 0.6));
  }

  // Bob and weave — head dips down AND shifts laterally in the same motion.
  _headVerticalLateral(kp) {
    const { nose, left_hip: lh, right_hip: rh, left_shoulder: ls, right_shoulder: rs } = kp;
    const scale = bodyScale(kp);
    if (!confident(nose, lh, rh, ls, rs) || !scale) return null;
    if (!handsUp(kp)) return 0; // hands must be up guarding
    const shoulderMidY = (ls.y + rs.y) / 2;
    const drop = (nose.y - shoulderMidY) / scale; // bigger = head dipped lower
    const centerX = (lh.x + rh.x) / 2;
    const lateral = Math.abs(nose.x - centerX) / scale;
    return Math.max(0, Math.min(1, (drop * 0.6 + lateral * 0.4) / 0.5));
  }

  // Squat — hips drop closer to knee height.
  //
  // BUG FIX: previously used the live hip-to-knee gap itself as the scale
  // reference, which collapses toward zero at exactly the same time as
  // the numerator (the deeper you squat, the smaller BOTH become), making
  // the ratio unstable right when it mattered most — this is why squats
  // weren't registering at all, even very deep ones. Now uses shoulder
  // width as a fixed reference that doesn't change as you move.
  _hipDepth(kp) {
    const { left_hip: lh, right_hip: rh, left_knee: lk, right_knee: rk } = kp;
    const scale = bodyScale(kp);
    if (!confident(lh, rh, lk, rk) || !scale) return null;
    const hipY = (lh.y + rh.y) / 2, kneeY = (lk.y + rk.y) / 2;
    // Standing: hip well above knee — gap is large relative to shoulder width.
    // Deep squat: hip drops toward knee height — gap shrinks toward ~0.
    const gap = (kneeY - hipY) / scale;
    // Standing gap ~1.6x shoulder width -> metric 0. Deep squat gap ~0.5x -> metric 1.
    return Math.max(0, Math.min(1, (1.6 - gap) / 1.1));
  }

  // Broad jump — both ankles rise together off their resting ground baseline.
  // Knee raise — either knee lifted above hip height counts, doesn't
  // matter which leg. Uses whichever knee is more confidently tracked
  // and currently higher, since only one leg is typically raised at a time.
  _kneeRaise(kp) {
    const { left_hip: lh, right_hip: rh, left_knee: lk, right_knee: rk } = kp;
    const scale = bodyScale(kp);
    if (!confident(lh, rh) || !scale) return null;

    const hipY = (lh.y + rh.y) / 2;
    let bestRise = null;
    if (confident(lk)) {
      const rise = (hipY - lk.y) / scale; // positive = this knee is above hip height
      bestRise = bestRise === null ? rise : Math.max(bestRise, rise);
    }
    if (confident(rk)) {
      const rise = (hipY - rk.y) / scale;
      bestRise = bestRise === null ? rise : Math.max(bestRise, rise);
    }
    if (bestRise === null) return null;

    // Standing (knee well below hip) -> metric 0. Knee raised above hip -> metric 1.
    return Math.max(0, Math.min(1, (bestRise + 0.3) / 0.6));
  }

  // Russian twist — torso (shoulder line) rotates side to side relative to the hips.
  _torsoRotation(kp) {
    const { left_shoulder: ls, right_shoulder: rs, left_hip: lh, right_hip: rh } = kp;
    const scale = bodyScale(kp);
    if (!confident(ls, rs, lh, rh) || !scale) return null;
    const shoulderMidX = (ls.x + rs.x) / 2;
    const hipMidX = (lh.x + rh.x) / 2;
    const offset = Math.abs(shoulderMidX - hipMidX) / scale;
    return Math.max(0, Math.min(1, offset / 0.5));
  }

  // Lunge — one knee bends deeply while the other leg stays extended.
  _singleKneeDepth(kp) {
    let best = null;
    for (const side of ['left', 'right']) {
      const hip = kp[`${side}_hip`], knee = kp[`${side}_knee`], ankle = kp[`${side}_ankle`];
      if (!confident(hip, knee, ankle)) continue;
      const ang = angleAt(hip, knee, ankle);
      if (ang === null) continue;
      const depth = Math.max(0, Math.min(1, (170 - ang) / 80)); // ~90° bend -> 1, ~170° standing -> 0
      if (best === null || depth > best) best = depth;
    }
    return best;
  }
}

export function createDetector(movement, stance) {
  return new MoveDetector(movement, stance);
}