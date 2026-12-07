import { cookies } from "next/headers";
import { getAdminSession, getGuestDeviceSession } from "@/lib/nubo-admin-auth";
import { readGuestConfig } from "@/lib/nubo-guest-config-server";
import { readWebVoice } from "@/lib/nubo-web-voice-server";
import { readRoomProfile } from "@/lib/nubo-room-profiles";
import { resolveNuboVoiceProfile } from "@/lib/nubo-voice-profile-base";
import NuboX1Entry from "@/components/NuboX1Entry";
import { NuboAudioPrimeGuard } from "@/components/NuboAudioPrimeGuard";
import { NuboMultilingualRuntime } from "@/components/NuboMultilingualRuntime";
import { NuboSmartNoiseRuntime } from "@/components/NuboSmartNoiseRuntime";
import { NuboVoiceConsole } from "@/components/NuboVoiceConsole";
import { NuboGuestMusicSlot } from "@/components/NuboGuestMusicSlot";
import { NuboGuestConfigRuntime } from "@/components/NuboGuestConfigRuntime";
import { NuboNearbyResults } from "@/components/NuboNearbyResults";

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
  const sharedTarget = device ? (room?.enabled ? { room: room.roomNumber } : null) : admin ? { room: null } : null;
  const liveTarget = sharedTarget && (await readWebVoice()).settings.enabled ? sharedTarget : null;
  const profile = resolveNuboVoiceProfile(Boolean(room?.enabled), config?.voiceProfile ?? null);
  const voiceRoom = room?.enabled && profile.engine === "openai" ? room.roomNumber : undefined;
  return (
    <main className="shell nubo-guest-shell nubo-concierge-shell">
      <NuboGuestConfigRuntime />
      <NuboSmartNoiseRuntime />
      <NuboAudioPrimeGuard />
      <NuboMultilingualRuntime />
      <NuboGuestMusicSlot />
      <NuboVoiceConsole profile={profile} voiceRoom={voiceRoom} liveTarget={liveTarget} />
      <NuboNearbyResults />
      <NuboX1Entry>
        <img className="nubo-release-wordmark" src="/images/dunray-wordmark.png" alt="DUNRAY" width="143" height="27" />
        <img className="nubo-release-round-mark" src="/images/ainubo-hotels-mark.webp" alt="AINUBO HOTELS" width="32" height="32" />
        <span>DUNRAY . AINUBO16.8V版</span>
      </NuboX1Entry>
    </main>
  );
}
