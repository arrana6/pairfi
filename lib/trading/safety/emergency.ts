/**
 * Emergency pause and kill switch. Either control denies authorization.
 * These flags are caller-supplied simulation controls, not production activation.
 */

export const EMERGENCY_REASON = {
  EMERGENCY_PAUSE: "EMERGENCY_PAUSE",
  KILL_SWITCH: "KILL_SWITCH",
  EMERGENCY_CONTROLS_MISSING: "EMERGENCY_CONTROLS_MISSING",
} as const;

export type EmergencyReasonCode = (typeof EMERGENCY_REASON)[keyof typeof EMERGENCY_REASON];

export type EmergencyReason = {
  code: EmergencyReasonCode;
  message: string;
};

export type EmergencyControls = {
  paused: boolean;
  killed: boolean;
};

export type EmergencyDecision = {
  stopped: boolean;
  reasons: EmergencyReason[];
};

const REASON_MESSAGE: Record<EmergencyReasonCode, string> = {
  EMERGENCY_PAUSE: "Trading is paused by the emergency stop.",
  KILL_SWITCH: "The trading kill switch is engaged.",
  EMERGENCY_CONTROLS_MISSING: "Emergency stop controls are not available.",
};

function reason(code: EmergencyReasonCode): EmergencyReason {
  return { code, message: REASON_MESSAGE[code] };
}

export function emergencyControlsReady(controls: EmergencyControls | null | undefined): controls is EmergencyControls {
  return controls != null && typeof controls.paused === "boolean" && typeof controls.killed === "boolean";
}

export function evaluateEmergencyStop(controls: EmergencyControls | null | undefined): EmergencyDecision {
  const reasons: EmergencyReason[] = [];
  if (!emergencyControlsReady(controls)) {
    reasons.push(reason(EMERGENCY_REASON.EMERGENCY_CONTROLS_MISSING));
    return { stopped: true, reasons };
  }
  if (controls.killed === true) reasons.push(reason(EMERGENCY_REASON.KILL_SWITCH));
  if (controls.paused === true) reasons.push(reason(EMERGENCY_REASON.EMERGENCY_PAUSE));
  return { stopped: reasons.length > 0, reasons };
}
