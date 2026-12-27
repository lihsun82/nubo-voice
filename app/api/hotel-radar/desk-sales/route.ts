import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {readFile,mkdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
export const runtime="nodejs";
const botDigest = "b863f0a78be032654ff9ef4b6f661615dda7361b46acb058dbad1616e12a4739";
const groupDigest = "6a9db0e3188c8abe96b4cbe43be3e3bef25c59d67b8522c2fcd04b504d0e80c0";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
function reply(status:string,http=200){
  return Response.json({status},{status:http,headers:{"Cache-Control":"no-store"}});
}
const titles={price:"房價詢問",availability:"房況／房型詢問",booking:"訂房需求",test:"系統測試，無需處理",check:"權限確認"};
export async function POST(req:Request){
  const secret=process.env.NUBO_HOTEL_LINE_RELAY_SECRET?.trim();
  if(!secret)return reply("unconfigured",503);
  const signed=req.headers.get("x-desk-signature")||"";
  if(!/^[a-f0-9]{64}$/.test(signed)||Number(req.headers.get("content-length"))>512)return reply("unauthorized",401);
  const raw=await req.text();
  const expected=createHmac("sha256",secret).update("desk-sales-v1:"+raw).digest();
  if(raw.length>512||!timingSafeEqual(expected,Buffer.from(signed,"hex")))return reply("unauthorized",401);
  const {kind,id,at}=JSON.parse(raw);
  if(!Object.hasOwn(titles,kind)||typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id)||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>150000)return reply("invalid",400);
  const mode=kind==="check"?"check":"deliver";
  const text=["🛎️ NUBO｜"+titles[kind as keyof typeof titles],"來源：錦新館櫃檯 · 語音",new Date(at).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false}),kind==="test"?"詢房、問價及訂房群組通知測試，非旅客需求。":"請協助確認日期、人數及房況，尚未成立訂單。"].join("\n");
  const token = process.env.NUBO_TELEGRAM_BOT_TOKEN?.trim() ||
    (await readFile("/etc/secrets/NUBO_TELEGRAM_BOT_TOKEN", "utf8").catch(() => "")).trim();
  const chat = process.env.NUBO_TELEGRAM_CHAT_ID?.trim();
  if (!token || !chat || !/^-\d+$/.test(chat)) return reply("configuration", 503);
  async function call(method: string, body: Record<string, unknown>) {
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    const r = await response.json();
    if (!response.ok || r.ok !== true || !r.result) throw new Error("telegram");
    return r.result;
  }
  let stage = "bot_lookup";
  try {
    const bot = await call("getMe", {});
    if (!bot.is_bot || digest(String(bot.username).toLowerCase()) !== botDigest)
      return reply("bot_mismatch", 409);
    stage = "group_lookup";
    const group = await call("getChat", { chat_id: chat });
    if (!["group", "supergroup"].includes(group.type) || String(group.id) !== chat ||
        digest(String(group.title).normalize("NFKC").replace(/\s+/gu, "")) !== groupDigest)
      return reply("group_mismatch", 409);
    stage = "membership";
    const self = await call("getChatMember", { chat_id: chat, user_id: bot.id });
    const allowed = self.status === "administrator" || self.status === "creator" ||
      (self.status === "member" && group.permissions?.can_send_messages !== false) ||
      (self.status === "restricted" && self.is_member === true && self.can_send_messages === true);
    if (!allowed || self.user?.id !== bot.id) return reply("not_writable", 409);
    if (mode === "check") return reply("matched");

    const key=kind==="test"?"test-225-20261228":id;
    try{await mkdir(join(tmpdir(),"desk-sales-"+key),{mode:0o700});}
    catch{return reply("already_claimed",409);}
    stage="delivery_uncertain";
    const sent=await call("sendMessage",{chat_id:chat,text});
    if(String(sent.chat?.id)!==chat||!Number.isSafeInteger(sent.message_id)||sent.message_id<=0)return reply(stage,502);
    return Response.json({status:"sent",messageId:sent.message_id});
  }catch{return reply(stage,502);}
}
