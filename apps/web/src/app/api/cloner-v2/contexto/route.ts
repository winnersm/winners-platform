import { NextResponse } from "next/server";
import { prisma } from "@winners/db";
import { assertScope, ForbiddenError } from "@/lib/guards";
import { getActiveOperationId } from "@/lib/operation";

/**
 * Lo que el clonador v2 necesita saber de los clonados ya hechos:
 *
 * - `recientes`: los últimos clonados desde una campaña (90 días), para
 *   «Repetir» con un clic. El motor guarda la petición entera en `CloneJob.input`, así que basta
 *   leerla; las ediciones y los vídeos se dejan fuera porque pesan cientos de KB
 *   y los vídeos pertenecen a la cuenta donde se subieron.
 * - `paginasUsadas`: páginas asignadas en clonados de los últimos 30 días. La
 *   copia nace en PAUSED y el recuento de Fanpages puede no haberla visto aún:
 *   sin esto, la misma página «libre» se repartiría otra vez.
 *
 * Solo se miran clonados hechos con BMs de la operación activa.
 */

export const dynamic = "force-dynamic";

interface Destino {
  cuenta?: string;
  alias?: string;
  page_id?: string;
  page_nombre?: string;
}

interface Entrada {
  alias_origen?: string;
  campana?: string;
  plantilla?: string;
  destinos?: Destino[];
  nombre_campana?: string;
  dry_run?: boolean;
  copias_por_adset?: Record<string, number>;
  nombres_por_adset?: Record<string, string>;
  presupuestos_por_adset?: Record<string, string>;
  presupuesto_campana?: string;
  un_ad_por_adset?: boolean;
  forzar_abo?: boolean;
  presupuesto_abo?: string;
  v2?: { nombre_origen?: string; cuenta_origen?: string };
}

interface Fila {
  id: string;
  status: string;
  createdAt: Date;
  input: Entrada | null;
  sourceName: string | null;
  ultimoMes: boolean;
}

export async function GET() {
  try {
    await assertScope("CLONER", "clonar", "READ");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "No tienes permiso para esto." }, { status: 403 });
    }
    throw e;
  }

  const op = await getActiveOperationId();
  const bms = await prisma.businessManager.findMany({
    where: { deletedAt: null, ...(op ? { operationId: op } : {}) },
    select: { id: true },
  });
  const permitidos = new Set(bms.map((b) => b.id));

  // El nombre de la campaña de origen lo guarda el historial (CloneRun) de los
  // clonados ya hechos; los lanzados desde la v2 lo traen además en `input.v2`.
  const filas = await prisma.$queryRaw<Fila[]>`
    SELECT j.id, j.status, j."createdAt",
           (j."createdAt" > now() - interval '30 days') AS "ultimoMes",
           (j.input - 'ediciones' - 'videos' - 'adsets_extra') AS input,
           (SELECT r."sourceName" FROM cloner."CloneRun" r
             WHERE r."jobId" = j.id AND r."sourceName" <> '' LIMIT 1) AS "sourceName"
      FROM cloner."CloneJob" j
     WHERE NOT (j.input ? 'leer_campana')
       AND j."createdAt" > now() - interval '90 days'
     ORDER BY j."createdAt" DESC
     LIMIT 300
  `;

  const paginasUsadas = new Set<string>();
  const recientes = [];
  const vistos = new Set<string>();

  for (const f of filas) {
    const e = f.input ?? {};
    const destinos = (e.destinos ?? []).filter((d) => d?.cuenta);
    const aliases = [e.alias_origen, ...destinos.map((d) => d.alias)].filter(Boolean) as string[];
    if (!aliases.every((a) => permitidos.has(a))) continue;

    const valido = f.status !== "error" && f.status !== "cancelled";
    if (valido && !e.dry_run && f.ultimoMes) {
      for (const d of destinos) if (d.page_id) paginasUsadas.add(d.page_id);
    }

    // «Repetir» solo tiene sentido para clonados desde una campaña que no
    // fallaron; las plantillas tienen su propio lanzador.
    if (!e.campana || !e.alias_origen || !valido || recientes.length >= 8) continue;
    const clave = `${e.campana}|${destinos.map((d) => d.cuenta).sort().join(",")}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);

    recientes.push({
      id: f.id,
      creado: f.createdAt.toISOString(),
      estado: f.status,
      simulacion: Boolean(e.dry_run),
      alias_origen: e.alias_origen,
      campana: e.campana,
      nombre_origen: e.v2?.nombre_origen || f.sourceName || "",
      cuenta_origen: e.v2?.cuenta_origen || "",
      destinos: destinos.map((d) => ({ cuenta: d.cuenta ?? "", alias: d.alias ?? "" })),
      nombre_campana: e.nombre_campana ?? "",
      copias_por_adset: e.copias_por_adset ?? {},
      nombres_por_adset: e.nombres_por_adset ?? {},
      presupuestos_por_adset: e.presupuestos_por_adset ?? {},
      presupuesto_campana: e.presupuesto_campana ?? "",
      un_ad_por_adset: Boolean(e.un_ad_por_adset),
      forzar_abo: Boolean(e.forzar_abo),
      presupuesto_abo: e.presupuesto_abo ?? "",
    });
  }

  return NextResponse.json({ recientes, paginasUsadas: [...paginasUsadas] });
}
