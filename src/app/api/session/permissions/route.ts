import { NextResponse } from "next/server";
import { getActor } from "@/lib/permissions";

export async function GET() {
  const actor = await getActor();
  if (!actor)
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  return NextResponse.json(
    { permissions: actor.permissions },
    { headers: { "Cache-Control": "no-store" } },
  );
}
