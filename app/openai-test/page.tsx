import { notFound } from "next/navigation";
import { RealtimePreview } from "./RealtimePreview";

export const dynamic = "force-dynamic";
export const metadata = { title: "NUBO 語音試講", robots: { index: false, follow: false } };

export default function PreviewPage() {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== "testing" ||
      process.env.RAILWAY_SERVICE_NAME !== "nubo-jinxin-voice-test") notFound();

  return <RealtimePreview />;
}
