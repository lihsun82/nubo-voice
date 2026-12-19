import { controlGoogleHome, getDefaultGoogleHomeRoom } from "./google-home-native.ts";

// A binding is not evidence of consent or of a physical state change.
// Never send the native Home name, device list or an exception to the model.
export function roomLightBridge() {
  try {
    const native = (window as unknown as {NuboNative?: {googleHomeControl?: unknown}}).NuboNative;
    if (!native) return "web";
    if (typeof native.googleHomeControl !== "function") return "missing";
    return getDefaultGoogleHomeRoom() ? "bound" : "unbound";
  } catch { return "unavailable"; }
}

export async function executeRoomLight(enabled: boolean, args: Record<string,unknown>) {
  const action = args.action;
  if (!enabled || (action !== "on" && action !== "off") ||
      Object.keys(args).some(key=>key!=="action")) {
    return {ok:false, error:"room_light_unavailable", message:"目前無法操作這盞燈。"};
  }
  try {
    // On X1, use only the locally selected Home room. In a browser the
    // server resolves the paired room profile. Never guess a room or retry.
    const bridge = roomLightBridge();
    if (bridge === "unbound") return {ok:false, error:"unbound",message:"這台裝置尚未綁定燈光房間，請聯絡櫃檯。"};
    if (bridge === "missing" || bridge === "unavailable")
      return {ok:false, error:"bridge",message:"本機暫時無法使用燈光控制，請聯絡櫃檯。"};
    const result = await controlGoogleHome({action});
    if (result.ok !== true || !Number.isInteger(result.controlled) || !(Number(result.controlled)>0) ||
        result.failures?.length || (result.matched !== undefined && result.controlled !== result.matched)) {
      return {ok:false, error:"unconfirmed", message:"無法確認燈光是否全部執行，請查看現場燈光。"};
    }
    return {ok:true, action, controlled:result.controlled, message:action==="on" ? "已送出開燈指令。" : "已送出關燈指令。"};
  } catch (error) {
    const permission = error instanceof Error &&
      /HomeException\s+(?:7|16)\b|PERMISSION_DENIED|UNAUTHENTICATED|未授權|沒有權限/i.test(error.message);
    return permission ? {ok:false,error:"permission",message:"燈光控制需要重新授權，請聯絡櫃檯。"} :
      {ok:false,error:"unconfirmed",message:"沒有收到燈具執行確認，請確認現場燈光或聯絡櫃檯。"};
  }
}
