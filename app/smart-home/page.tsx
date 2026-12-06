import NuboV12Shell from "@/components/v12/NuboV12Shell";
import NuboGoogleHomePanel from "@/components/NuboGoogleHomePanel";

export default function SmartHomePage() {
  return (
    <NuboV12Shell title="Google Home 智慧家庭">
      <NuboGoogleHomePanel />
    </NuboV12Shell>
  );
}
