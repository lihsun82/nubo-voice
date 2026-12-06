export type NuboRuntimeObservation = {
  candidateVersion: string;
  candidateObservations: number;
  baselineVersion: string;
  readyVersion: string;
};

export function observeNuboRuntimeVersion(input: {
  serverVersion: unknown;
  currentVersion: string | null;
  history: string[];
  candidateVersion: string;
  candidateObservations: number;
}): NuboRuntimeObservation {
  if (typeof input.serverVersion !== "string" || !input.serverVersion.trim()) {
    return {
      candidateVersion: input.candidateVersion,
      candidateObservations: input.candidateObservations,
      baselineVersion: "",
      readyVersion: "",
    };
  }

  const next = input.serverVersion.trim();
  if (input.currentVersion === null) {
    return {
      candidateVersion: "",
      candidateObservations: 0,
      baselineVersion: next,
      readyVersion: "",
    };
  }

  if (input.currentVersion === next || input.history.includes(next)) {
    return {
      candidateVersion: "",
      candidateObservations: 0,
      baselineVersion: "",
      readyVersion: "",
    };
  }

  const observations = input.candidateVersion === next
    ? input.candidateObservations + 1
    : 1;
  return {
    candidateVersion: next,
    candidateObservations: observations,
    baselineVersion: "",
    readyVersion: observations >= 2 ? next : "",
  };
}

export function canApplyNuboRuntimeUpdate(visibility: string, phase: string) {
  return visibility === "visible" && (phase === "idle" || phase === "error");
}
