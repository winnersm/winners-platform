import { NextRequest, NextResponse } from "next/server";
import { assertScope, ForbiddenError } from "@/lib/guards";
import { getActiveOperationId } from "@/lib/operation";
import { guardarDetalle, leerDetalle } from "@/lib/cloner-catalogo";

/**
 * Detalle de una campaña ya leída de Meta (adsets, anuncios, idiomas), guardado
 * en la base. La primera vez se lee de Meta con `/api/cloner/campana/cargar` y
 * la pantalla lo guarda aquí; las siguientes sale de la base al instante.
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

export async function GET(req: NextRequest) {
  const no = await permiso();
  if (no) return no;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "ID de campaña no válido" });
  try {
    return NextResponse.json(await leerDetalle(await getActiveOperationId(), id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer la campaña" });
  }
}

export async function POST(req: NextRequest) {
  const no = await permiso();
  if (no) return no;
  let cuerpo: { id?: unknown; detalle?: { campana?: { id?: unknown } } };
  try {
    cuerpo = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo ilegible" });
  }
  const id = typeof cuerpo.id === "string" ? cuerpo.id : "";
  // Solo se guarda un detalle que es de verdad de esa campaña.
  if (!/^\d+$/.test(id) || cuerpo.detalle?.campana?.id !== id) {
    return NextResponse.json({ error: "Detalle de campaña no válido" });
  }
  try {
    await guardarDetalle(await getActiveOperationId(), id, cuerpo.detalle);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo guardar la campaña" });
  }
}
