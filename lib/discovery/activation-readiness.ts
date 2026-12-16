/**
 * Checks that sit in front of writer activation.
 * The migration flag still refuses startup first. A later approval that turns
 * that flag on must also confirm DiscoveryMetricCursor. This module does not
 * open a database or an RPC client.
 */

export class ActivationRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActivationRefused";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** True only when a prior read has shown public."DiscoveryMetricCursor". */
export function assertMetricCursorConfirmed(present: boolean | undefined): void {
  if (present !== true) {
    throw new ActivationRefused(
      "DiscoveryMetricCursor is absent or was not confirmed. Refusing writer activation.",
    );
  }
}
