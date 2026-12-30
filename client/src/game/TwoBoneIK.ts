/**
 * Analytical Two-Bone Inverse Kinematics & Grounded Gait Solver
 * (Inspired by Undercroak's procedural limb() IK in frogpose.js!)
 *
 * Computes exact hip pitch & knee flexion from target foot coordinates in character space,
 * keeping feet firmly planted on the floor with natural knee bend across walking, sprinting,
 * crouching, limping, and post-bonk adrenaline dashes!
 */

export interface TwoBoneLegAngles {
  hipPitch: number;
  kneePitch: number;
}

/**
 * Solves a 2-bone sagittal leg (hip -> knee -> ankle) in the Y-Z plane.
 *
 * Convention matching our Three.js character rigs:
 * - Positive `forwardSign` (+1 for Entity facing +Z, -1 for Survivors facing -Z):
 *   a foot placed forward along the facing axis has `targetForward > 0`.
 * - `hipHeight`: vertical distance from hip joint down to target ankle (`> 0`).
 * - Returns `{ hipPitch, kneePitch }` in radians ready for Three.js `leg.rotation.x` / `shin.rotation.x`!
 */
export function solveSagittalLegIK(
  targetForward: number,
  hipHeight: number,
  thighLen: number,
  shinLen: number,
  facingSign: 1 | -1
): TwoBoneLegAngles {
  const maxReach = (thighLen + shinLen) * 0.992;
  const minReach = Math.abs(thighLen - shinLen) + 0.04;
  const rawDist = Math.hypot(targetForward, hipHeight);
  const d = Math.max(minReach, Math.min(maxReach, rawDist));

  // Angle from straight-down (-Y) toward the target foot along forward axis
  const baseAngle = Math.atan2(targetForward, Math.max(0.05, hipHeight));

  // Law of cosines for hip offset and interior knee angle
  const cosHipOff = Math.max(
    -1,
    Math.min(1, (thighLen * thighLen + d * d - shinLen * shinLen) / (2 * thighLen * d))
  );
  const hipOff = Math.acos(cosHipOff);

  const cosKneeInt = Math.max(
    -1,
    Math.min(1, (thighLen * thighLen + shinLen * shinLen - d * d) / (2 * thighLen * shinLen))
  );
  const kneeBend = Math.PI - Math.acos(cosKneeInt); // 0 = straight, >0 = bent backward

  // For Survivors (facing -Z, facingSign = -1):
  //   positive rotation.x swings thigh forward (-Z), negative shin rotation.x bends shin backward (+Z)!
  // For Entity (facing +Z, facingSign = +1):
  //   negative rotation.x swings thigh forward (+Z), positive shin rotation.x bends shin backward (-Z)!
  const thighForwardAngle = baseAngle + hipOff;
  if (facingSign === -1) {
    return {
      hipPitch: thighForwardAngle,
      kneePitch: -kneeBend,
    };
  }
  return {
    hipPitch: -thighForwardAngle,
    kneePitch: kneeBend,
  };
}

export interface TwoBoneArmAngles {
  shoulderPitch: number;
  elbowPitch: number;
}

/**
 * Solves a 2-bone sagittal arm (shoulder -> elbow -> wrist) in the Y-Z plane with anatomical
 * backward/downward elbow bend (exact opposite flexion direction from a knee!).
 *
 * - `targetForward`: wrist distance forward along the character's facing axis (> 0 = in front).
 * - `targetDown`: wrist vertical drop below shoulder joint (> 0 = below shoulder, < 0 = raised above).
 * - `facingSign`: -1 for Survivors (facing -Z), +1 for Entity (facing +Z).
 */
export function solveSagittalArmIK(
  targetForward: number,
  targetDown: number,
  upperLen: number,
  foreLen: number,
  facingSign: 1 | -1
): TwoBoneArmAngles {
  const maxReach = (upperLen + foreLen) * 0.985;
  const minReach = Math.abs(upperLen - foreLen) + 0.04;
  const rawDist = Math.hypot(targetForward, targetDown);
  const d = Math.max(minReach, Math.min(maxReach, rawDist));

  const baseAngle = Math.atan2(targetForward, targetDown);

  const cosShoulderOff = Math.max(
    -1,
    Math.min(1, (upperLen * upperLen + d * d - foreLen * foreLen) / (2 * upperLen * d))
  );
  const shoulderOff = Math.acos(cosShoulderOff);

  const cosElbowInt = Math.max(
    -1,
    Math.min(1, (upperLen * upperLen + foreLen * foreLen - d * d) / (2 * upperLen * foreLen))
  );
  const elbowBend = Math.PI - Math.acos(cosElbowInt); // 0 = straight, >0 = elbow bent forward/up

  const shoulderForwardAngle = baseAngle - shoulderOff;
  if (facingSign === -1) {
    return {
      shoulderPitch: shoulderForwardAngle,
      elbowPitch: elbowBend,
    };
  }
  return {
    shoulderPitch: -shoulderForwardAngle,
    elbowPitch: -elbowBend,
  };
}

/**
 * Generates grounded cyclic foot targets (forward offset & vertical lift) for a 2-legged stride.
 * - During the stance half-cycle (`phase` in [0, PI]), the foot plants firmly at `lift = 0`
 *   and sweeps linearly backward so boots grip the ground without sliding!
 * - During the swing half-cycle (`phase` in [PI, 2*PI]), the foot lifts smoothly in a parabolic
 *   arc and swings forward with natural knee clearance!
 */
export function computeGroundedFootTarget(
  phase: number,
  strideHalfLen: number,
  stepLift: number
): { forward: number; lift: number } {
  const norm = ((phase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  if (norm < Math.PI) {
    // Stance phase: planted flat on floor, sweeping smoothly front -> back
    const t = norm / Math.PI;
    return {
      forward: strideHalfLen * (1 - 2 * t),
      lift: 0,
    };
  }
  // Swing phase: lifted smoothly off floor, swinging back -> front
  const t = (norm - Math.PI) / Math.PI;
  const smoothT = t * t * (3 - 2 * t);
  const arc = Math.sin(t * Math.PI);
  return {
    forward: strideHalfLen * (-1 + 2 * smoothT),
    lift: stepLift * arc,
  };
}
