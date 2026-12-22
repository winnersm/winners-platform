import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getInsights, isStaleResult, type MetaInsights } from "@/lib/meta-api";
import { getActiveOperationId } from "@/lib/operation";
import { readSnapshotWithAge, saveListingSnapshot, behindParent, behindDashboard } from "@/lib/listing-sync";
import { errorResponse } from "@/lib/api-error";
import { MetaApiError, serializeError, userLine } from "@/lib/meta-errors";
import { markMetaSource } from "@/lib/meta-calls";

// Métricas por nivel y periodo. Misma política que /api/meta/campaigns: copia de
// DB si es reciente; si no, Meta en vivo; refresh=true salta los cachés.
// Una copia reciente pero más vieja que la de su nivel superior (p. ej. anuncios de las
// 5:30 con ad sets de las 7:20) se renueva en vivo: si no, los totales no cuadran.
// Lo mismo con «hoy» si Rendimiento tiene una lectura más reciente y con otro gasto.
// Con refresh=true o al renovar, lo que no sea de ahora (copia de respaldo por límite de
// Meta) se devuelve marcado stale y no se guarda.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");
  const level = searchParams.get("level") as "campaign" | "adset" | "ad" | null;
  const datePreset = searchParams.get("datePreset") ?? "last_7d";
  const refresh = searchParams.get("refresh") === "true";
  if (refresh) markMetaSource("sincronizar");
  const bmId = searchParams.get("bmId") ?? undefined;
  const op = (await getActiveOperationId()) ?? undefined;

  if (!accountId || !level || !["campaign", "adset", "ad"].includes(level)) {
    return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
  }
  const kind = `ins:${level}`;

  try {
    const snap = op ? await readSnapshotWithAge<MetaInsights[]>(op, accountId, kind, datePreset) : null;
    const behind = snap?.fresh && !refresh && op
      ? (await behindParent(op, accountId, kind, datePreset, snap.syncedAt)) ?? (await behindDashboard(op, accountId, datePreset, snap))
      : null;
    const staleSnap = (info: ReturnType<typeof serializeError>) => {
      const title = behind?.title ?? info.title;
      return NextResponse.json({
        data: snap!.data, count: snap!.data.length, syncedAt: snap!.syncedAt, source: "db",
        stale: true, staleReason: userLine({ ...info, title }), errorInfo: { ...info, title },
      });
    };
    if (snap?.fresh && !refresh && !behind) {
      return NextResponse.json({ data: snap.data, count: snap.data.length, syncedAt: snap.syncedAt, source: "db" });
    }
    // Atrasada pero la cuenta se está enfriando por cuota: no insistir, avisar.
    if (behind?.cooling) {
      return staleSnap(serializeError(new MetaApiError({ code: 17, message: behind.cooling, endpoint: `GET act_${accountId}/insights` })));
    }
    const live = refresh || !!behind;
    let backup: MetaInsights[] | null = null; // copia de respaldo de Redis: hora desconocida
    try {
      const data = await getInsights(accountId, level, datePreset, bmId, op, { force: live });
      if (live && isStaleResult(data)) {
        backup = data;
        throw new MetaApiError({ code: 17, message: "Meta limitó la cuenta y no devolvió datos nuevos", endpoint: `GET act_${accountId}/insights` });
      }
      if (live && op) await saveListingSnapshot(op, accountId, kind, datePreset, data);
      return NextResponse.json({ data, count: data.length, syncedAt: new Date(), source: "meta" });
    } catch (e) {
      const info = serializeError(e);
      if (snap) return staleSnap(info);
      if (!backup) throw e;
      return NextResponse.json({
        data: backup, count: backup.length, syncedAt: null, source: "cache",
        stale: true, staleReason: userLine(info), errorInfo: info,
      });
    }
  } catch (err) {
    return errorResponse(err, `insights ${level}`, { data: [] });
  }
}
