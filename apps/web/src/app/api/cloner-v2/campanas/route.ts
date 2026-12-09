import { NextRequest, NextResponse } from "next/server";
import { assertScope, ForbiddenError } from "@/lib/guards";
import { getActiveOperationId } from "@/lib/operation";
import { leerCampanas } from "@/lib/cloner-catalogo";

/** Campañas de una cuenta, de la copia guardada en la última sincronización. */

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await assertScope("CLONER", "clonar", "READ");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "No tienes permiso para esto." }, { status: 403 });
    }
    throw e;
  }
  const cuenta = req.nextUrl.searchParams.get("cuenta") ?? "";
  if (!cuenta) return NextResponse.json({ error: "Falta la cuenta" });
  try {
    return NextResponse.json(await leerCampanas(await getActiveOperationId(), cuenta));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudieron leer las campañas" });
  }
}
