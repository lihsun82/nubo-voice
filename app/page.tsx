import { NuboDeskText } from "@/components/NuboDeskText";
import { NUBO_WEB_VERSION } from "@/lib/nubo-web-releases";
import { cookies } from "next/headers";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { readDeskFaceAutoWakeEnabled } from "@/lib/nubo-desk-face-settings";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { resolveNuboVoiceProfile } from "@/lib/nubo-voice-profile-base";
import NuboX1Entry from "@/components/NuboX1Entry";
import { NuboAudioPrimeGuard } from "@/components/NuboAudioPrimeGuard";
import { NuboMultilingualRuntime } from "@/components/NuboMultilingualRuntime";
import { NuboSmartNoiseRuntime } from "@/components/NuboSmartNoiseRuntime";
import { NuboVoiceConsole } from "@/components/NuboVoiceConsole";
import { NuboGuestMusicSlot } from "@/components/NuboGuestMusicSlot";
import { NuboGuestConfigRuntime } from "@/components/NuboGuestConfigRuntime";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const request = { cookies: await cookies() };
  const [device, admin] = await Promise.all([getGuestDeviceSession(request), getAdminSession(request)]);
  const [room, config] = await Promise.all([
    device?.room ? readRoomProfile(device.room) : null,
    device || admin ? readGuestConfig() : null,
  ]);
  // A paired desk has a valid device cookie but no room. Keep its own
  // console even when the owner signs in to manage the device.
  const deskFaceAutoWakeEnabled = device?.room === null
    ? await readDeskFaceAutoWakeEnabled().catch(() => false)
    : false;
  const sharedTarget = device
    ? room?.enabled ? { room: room.roomNumber } : deskFaceAutoWakeEnabled ? { room: null } : null
    : admin ? { room: null } : null;
  const liveTarget = sharedTarget && (await readWebVoice()).settings.enabled ? sharedTarget : null;
  const profile = resolveNuboVoiceProfile(Boolean(room?.enabled), config?.voiceProfile ?? null);
  const voiceRoom = room?.enabled && profile.engine === "openai" ? room.roomNumber : undefined;
  const consoleView = <NuboVoiceConsole profile={profile} voiceRoom={voiceRoom} liveTarget={liveTarget}
        deskFaceAutoWakeEnabled={Boolean(deskFaceAutoWakeEnabled && liveTarget?.room === null)} />;
  const voice = device?.room === null || liveTarget?.room === null
    ? <NuboDeskText>{consoleView}</NuboDeskText> : consoleView;
  return (
    <main className="shell nubo-guest-shell nubo-concierge-shell" data-paired-room={room?.enabled || undefined}>
      <NuboGuestConfigRuntime authorized={Boolean(device || admin)} wakeEnabled={Boolean(deskFaceAutoWakeEnabled && liveTarget)} />
      <NuboSmartNoiseRuntime />
      <NuboAudioPrimeGuard />
      <NuboMultilingualRuntime />
      <NuboGuestMusicSlot />
      {voice}
      <NuboX1Entry>
        <img className="nubo-release-wordmark" src="/images/dunray-wordmark.png" alt="DUNRAY" width="143" height="27" />
        <img className="nubo-release-round-mark" src="/images/ainubo-hotels-mark.webp" alt="AINUBO HOTELS" width="32" height="32" />
        <span>{`DUNRAY . AINUBO ${NUBO_WEB_VERSION}版`}</span>
      </NuboX1Entry>
    </main>
  );
}
