import NuboX1Entry from "@/components/NuboX1Entry";
import { NuboAudioPrimeGuard } from "@/components/NuboAudioPrimeGuard";
import { NuboMultilingualRuntime } from "@/components/NuboMultilingualRuntime";
import { NuboSmartNoiseRuntime } from "@/components/NuboSmartNoiseRuntime";
import { NuboVoiceConsole } from "@/components/NuboVoiceConsole";
import { NuboGuestMusicSlot } from "@/components/NuboGuestMusicSlot";
import { NuboGuestConfigRuntime } from "@/components/NuboGuestConfigRuntime";
import { NuboNearbyResults } from "@/components/NuboNearbyResults";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <main className="shell nubo-guest-shell nubo-concierge-shell">
      <NuboGuestConfigRuntime />
      <NuboSmartNoiseRuntime />
      <NuboAudioPrimeGuard />
      <NuboMultilingualRuntime />
      <NuboGuestMusicSlot />
      <NuboVoiceConsole />
      <NuboNearbyResults />
      <NuboX1Entry>
        <img className="nubo-release-wordmark" src="/images/dunray-wordmark.png" alt="DUNRAY" width="143" height="27" />
        <img className="nubo-release-round-mark" src="/images/ainubo-hotels-mark.webp" alt="AINUBO HOTELS" width="32" height="32" />
        <span>DUNRAY . AINUBO16.8V版</span>
      </NuboX1Entry>
    </main>
  );
}
