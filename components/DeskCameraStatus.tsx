"use client";
import type { FaceWakeStatus } from "@/lib/nubo-face-wake-gate";
import { deskHealth, type DeskHealth } from "@/lib/nubo-desk-health";
import { useNuboKioskLanguage } from "@/lib/nubo-kiosk-language";

export type LocalDetection = FaceWakeStatus | "adjust" | "greeting";
const zh = {
  waiting: "鏡頭正常 · 迎賓待命", approaching: "已偵測人臉 · 確認中",
  adjust: "請靠近並面向鏡頭", busy: "鏡頭正常 · 通話中", greeting: "已偵測人臉 · 正在迎賓",
  suppressed: "鏡頭正常 · 暫緩重複迎賓", locked: "鏡頭正常 · 等待下一位", clearing: "鏡頭正常 · 準備待命",
} satisfies Record<LocalDetection, string>;
const copy = {
  en:["Camera starting", "Camera paused · Tap to talk", "Camera ready", "Face detected", "Face the camera", "Camera active", "Waiting for next guest"],
  ja:["カメラ準備中", "カメラ停止中・タップで通話", "カメラ待機中", "顔を検出しました", "カメラを見てください", "カメラ作動中", "次のお客様をお待ちしています"],
  ko:["카메라 준비 중", "카메라 중지 · 눌러서 대화", "카메라 대기 중", "얼굴 감지됨", "카메라를 바라보세요", "카메라 작동 중", "다음 고객 대기 중"],
  vi:["Đang mở camera", "Camera tạm dừng · Chạm để nói", "Camera sẵn sàng", "Đã thấy khuôn mặt", "Hãy nhìn vào camera", "Camera đang hoạt động", "Đang chờ khách tiếp theo"],
};

export function DeskCameraStatus({state, detection}: {state:DeskHealth; detection:LocalDetection}) {
  const {language} = useNuboKioskLanguage();
  const ok = state === "running";
  const pending = ["checking","opening","loading","first"].includes(state);
  const color = ok ? "#98ead6" : pending ? "#f2d79b" : "#ffb2a6";
  const index = !ok ? pending ? 0 : 1 : detection === "waiting" ? 2 :
    detection === "approaching" || detection === "greeting" ? 3 : detection === "adjust" ? 4 : detection === "busy" ? 5 : 6;
  const text = language === "zh" ? ok ? zh[detection] : deskHealth[state] : copy[language][index];
  return <div data-desk-camera={state} data-local-detection={ok ? detection : undefined}
    style={{alignSelf:"center",display:"flex",gap:7,alignItems:"center",fontSize:13,fontWeight:500,
      lineHeight:1.45,color,pointerEvents:"none",textAlign:"center",overflowWrap:"anywhere"}}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z"/>
      <circle cx="12" cy="13" r="4"/>{!ok && !pending && <path d="m2 2 20 20"/>}
    </svg>
    <span>{text}</span>
  </div>;
}
