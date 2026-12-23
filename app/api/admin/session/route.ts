import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  clearAdminSession,
  getAdminSession,
  isSameOriginAdminWrite,
  setAdminSession,
  verifyGoogleAdminCredential,
} from "@/lib/nubo-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

const challengeCookie = "__Host-nubo-desk-nonce";
function testButton() {
  return process.env.RAILWAY_SERVICE_ID === "a4c92987-dcf5-4bf8-9bf7-4fd26e90f768" &&
    process.env.RAILWAY_ENVIRONMENT_ID === "270ec68e-c228-4998-b520-9afc1bfea2ed" &&
    !process.env.GOOGLE_CLIENT_SECRET;
}

export async function GET(request: NextRequest) {
  const session = await getAdminSession(request);
  const popup = testButton();
  const configured = Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.NUBO_ADMIN_GOOGLE_EMAIL?.trim() && (popup || process.env.GOOGLE_CLIENT_SECRET));
  if (popup && configured && !session && request.nextUrl.searchParams.get("challenge")==="1" && request.headers.get("x-nubo-admin-action")==="1") {
    const nonce = randomBytes(32).toString("base64url");
    const response = NextResponse.json({nonce}, {headers:noStore});
    response.cookies.set(challengeCookie,nonce,{secure:true,httpOnly:true,sameSite:"strict",path:"/",maxAge:600});
    return response;
  }
  return NextResponse.json({
    popup,
    authenticated: Boolean(session),
    email: session?.email || null,
    clientId: process.env.GOOGLE_CLIENT_ID || null,
    configured,
  }, { headers: noStore });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) {
    return NextResponse.json({ error: "登入來源無效" }, { status: 403, headers: noStore });
  }
  const body = await request.json().catch(() => ({}));
  const credential = typeof body.credential === "string" ? body.credential : "";
  try {
    const popup = testButton();
    const nonce = popup ? request.cookies.get(challengeCookie)?.value : undefined;
    if (popup && !nonce) throw new Error("登入已逾時，請重新整理頁面。");
    const identity = await verifyGoogleAdminCredential(credential, nonce);
    const response = NextResponse.json({ authenticated: true, email: identity.email }, { headers: noStore });
    await setAdminSession(response, identity);
    if (popup) response.cookies.set(challengeCookie,"",{secure:true,httpOnly:true,sameSite:"strict",path:"/",maxAge:0});
    return response;
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Google 登入失敗",
    }, { status: 401, headers: noStore });
  }
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginAdminWrite(request)) {
    return NextResponse.json({ error: "登出來源無效" }, { status: 403, headers: noStore });
  }
  const response = NextResponse.json({ authenticated: false }, { headers: noStore });
  clearAdminSession(response);
  return response;
}
