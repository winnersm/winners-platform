import { NextResponse } from "next/server";
import { assertScope, ForbiddenError } from "@/lib/guards";
import { getActiveOperationId } from "@/lib/operation";
import { lanzarSincronizacion, leerCatalogo } from "@/lib/cloner-catalogo";

/**
 * Cuentas del clonador v2 guardadas en la base (GET) y sincronización con Meta
 * en segundo plano (POST). Abrir el clonador no llama a Meta: lee esto.
 */

export const dynamic = "force-dynamic";

async function permiso(): Promise<NextResponse | null> {
  try {
    await assertScope("CLONER", "clonar", "READ");
    return null;
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "No tienes permiso para esto." }, { status: 403 });
    }
    throw e;
  }
}

export async function GET() {
  const no = await permiso();
  if (no) return no;
  try {
    return NextResponse.json(await leerCatalogo(await getActiveOperationId()));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer el catálogo" });
  }
}

export async function POST() {
  const no = await permiso();
  if (no) return no;
  try {
    return NextResponse.json(await lanzarSincronizacion(await getActiveOperationId()));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo sincronizar" });
  }
}
