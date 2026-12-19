// This visual trial is not a device pairing. Only the isolated test service
// may deliver it. No session, call capability, or admin access is granted.
export function onTrialService() {
  return process.env.RAILWAY_ENVIRONMENT_ID === "270ec68e-c228-4998-b520-9afc1bfea2ed"
    && process.env.RAILWAY_SERVICE_ID === "a4c92987-dcf5-4bf8-9bf7-4fd26e90f768"
    && Date.now() < Date.parse("2026-12-27T00:00:00+08:00");
}
