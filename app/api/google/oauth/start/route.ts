import { NextResponse } from "next/server";
import { createGoogleAuthUrl } from "@/lib/google-auth";
import { createGoogleAdminAuthUrl } from "@/lib/nubo-admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const mode = new URL(request.url).searchParams.get("mode");
    if (mode === "admin") {
      return NextResponse.redirect(await createGoogleAdminAuthUrl());
    }
    return NextResponse.redirect(await createGoogleAuthUrl());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "無法啟動Google OAuth" },
      { status: 500 },
    );
  }
}
