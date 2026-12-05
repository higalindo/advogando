import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/security";
import { processAiQueue } from "@/lib/sync";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await processAiQueue(40));
}
