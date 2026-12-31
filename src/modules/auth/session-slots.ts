// Keputusan slot sesi per perangkat untuk batas limits.devices.
// Pure function: diuji tanpa MongoDB dan dipakai oleh AuthRepository
// di dalam transaksi penerbitan sesi.
export interface ActiveSessionSlot {
  _id: string;
  deviceId?: string;
  createdAt?: Date;
  expiresAt: Date;
}

export interface SessionSlotDecision {
  allowed: boolean;
  /** Sesi aktif milik perangkat yang sama; selalu diganti slotnya. */
  replaceIds: string[];
  /** Sesi lain yang paling lama untuk dikeluarkan saat batas tercapai. */
  kickId?: string;
}

export function sessionSlotDecision(
  active: ActiveSessionSlot[],
  maxDevices: number | undefined,
  deviceId: string | undefined,
): SessionSlotDecision {
  const replaceIds = deviceId
    ? active.filter((s) => s.deviceId === deviceId).map((s) => s._id)
    : [];
  const remaining = active.filter(
    (s) => !(deviceId !== undefined && s.deviceId === deviceId),
  );
  if (
    typeof maxDevices !== 'number' ||
    !Number.isSafeInteger(maxDevices) ||
    maxDevices <= 0
  ) {
    return { allowed: true, replaceIds };
  }
  const devices = new Set(
    remaining.filter((s) => s.deviceId).map((s) => s.deviceId!),
  );
  // Sesi lama tanpa identitas perangkat dihitung satu slot per sesi
  // (kompatibilitas) dan diprioritaskan untuk dikeluarkan lebih dahulu.
  const legacy = remaining.filter((s) => !s.deviceId);
  if (devices.size + legacy.length < maxDevices) {
    return { allowed: true, replaceIds };
  }
  const byAge = (a: ActiveSessionSlot, b: ActiveSessionSlot) => {
    const aTime = a.createdAt?.getTime() ?? a.expiresAt.getTime();
    const bTime = b.createdAt?.getTime() ?? b.expiresAt.getTime();
    if (aTime !== bTime) return aTime - bTime;
    return 0;
  };
  const oldest = [
    ...legacy.sort(byAge),
    ...[...remaining.filter((s) => s.deviceId)].sort(byAge),
  ][0];
  return oldest
    ? { allowed: true, replaceIds, kickId: oldest._id }
    : { allowed: false, replaceIds };
}
