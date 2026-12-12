import assert from "node:assert/strict";
import test from "node:test";
import { KIOSK_CONCIERGE_INSTRUCTION, LIVE_CONCIERGE_INSTRUCTION, KIOSK_MAP_TOOL, isKioskTool, readGuestGuide } from "../lib/nubo-kiosk-session.ts";
import { NUBOSCI_GUEST_GUIDE } from "../lib/nubosci-guest-guide.ts";
import { NUBO_JINXIN_LOCAL_GUIDE } from "../lib/nubo-jinxin-local-guide.ts";

test("the public kiosk keeps guest operations and excludes private tools", () => {
  for (const tool of ["pms_check_availability", "pms_check_rest_availability", "pms_lookup_reservation", "pms_group_inquiry", "get_jinxin_room_rates", "notify_arrival_intent", "guest_service_alert", "get_guest_kiosk_buttons"]) {
    assert.equal(isKioskTool(tool, false), true, tool);
  }
  for (const tool of ["gmail_search", "gmail_confirm_send", "open_desktop_app", "hotel_market_report", "delegate_work"]) {
    assert.equal(isKioskTool(tool, true), false, tool);
  }
  assert.equal(isKioskTool("open_youtube", false), false);
  assert.equal(isKioskTool("open_youtube", true), true);
  assert.deepEqual(KIOSK_MAP_TOOL.parameters.properties.app.enum, ["maps"]);
});

test("specialized guest guides are available by topic and omitted at connection time", () => {
  for (const [topic, guide] of [["self_checkin", NUBOSCI_GUEST_GUIDE], ["neighborhood", NUBO_JINXIN_LOCAL_GUIDE]]) {
    assert.deepEqual(readGuestGuide(topic), { ok: true, guide });
    assert.ok(!KIOSK_CONCIERGE_INSTRUCTION.includes(guide));
  }
  assert.equal(readGuestGuide("toString").ok, false);
});
