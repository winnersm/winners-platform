import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAdSets, isStaleResult, type MetaAdSet } from "@/lib/meta-api";
import { getActiveOperationId } from "@/lib/operation";
import { readSnapshotWithAge, saveListingSnapshot, behindParent } from "@/lib/listing-sync";
import { errorResponse } from "@/lib/api-error";
import { MetaApiError, serializeError, userLine } from "@/lib/meta-errors";
import { markMetaSource } from "@/lib/meta-calls";
import { refreshStructure } from "@/lib/structure-sync";

// Ad sets de una cuenta (o de una campaña). Misma política que /api/meta/campaigns:
// copia de DB si es reciente y no va atrasada respecto a las campañas; si no, Meta en
// vivo; refresh=true salta los cachés.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");
  const campaignId = searchParams.get("campaignId");
  const refresh = searchParams.get("refresh") === "true";
  if (refresh) markMetaSource("sincronizar");
  const bmId = searchParams.get("bmId") ?? undefined;
  const op = (await getActiveOperationId()) ?? undefined;

  if (!accountId) {
    return NextResponse.json({ error: "accountId requerido" }, { status: 400 });
  }

  const pick = (rows: MetaAdSet[]) => (campaignId ? rows.filter((a) => a.campaign_id === campaignId) : rows);

  try {
    const snap = op ? await readSnapshotWithAge<MetaAdSet[]>(op, accountId, "adsets") : null;
    // Copia más vieja que la de campañas: se renueva la lista completa, como en «Sincronizar».
    const behind = snap?.fresh && !refresh && op ? await behindParent(op, accountId, "adsets", "", snap.syncedAt) : null;
    const staleSnap = (info: ReturnType<typeof serializeError>) => {
      const title = behind?.title ?? info.title;
      return NextResponse.json({
        adsets: pick(snap!.data), syncedAt: snap!.syncedAt, source: "db",
        stale: true, staleReason: userLine({ ...info, title }), errorInfo: { ...info, title },
      });
    };
    if (snap?.fresh && !refresh && !behind) {
      return NextResponse.json({ adsets: pick(snap.data), syncedAt: snap.syncedAt, source: "db" });
    }
    if (behind?.cooling) {
      return staleSnap(serializeError(new MetaApiError({ code: 17, message: behind.cooling, endpoint: `GET act_${accountId}/adsets` })));
    }
    const live = refresh || !!behind;
    // Al renovar por atraso se pide la cuenta entera: es lo que se guarda como copia.
    const byCampaign = campaignId && !behind ? campaignId : undefined;
    let backup: MetaAdSet[] | null = null;
    try {
      // Lista de la cuenta: sync incremental (lo cambiado y lo vivo, mezclado con la copia).
      if (op && !byCampaign) {
        const origin = behind ? "Copia atrasada respecto a campañas" : refresh ? "Sincronizar (ad sets)" : "Copia vencida (al abrir)";
        const { rows } = await refreshStructure(op, { id: accountId, bmId }, "adsets", { origin });
        return NextResponse.json({ adsets: pick(rows as MetaAdSet[]), syncedAt: new Date(), source: "meta" });
      }
      const adsets = await getAdSets(accountId, byCampaign, bmId, op, { force: live });
      if (live && isStaleResult(adsets)) {
        backup = adsets;
        throw new MetaApiError({ code: 17, message: "Meta limitó la cuenta y no devolvió datos nuevos", endpoint: `GET act_${accountId}/adsets` });
      }
      // Lectura completa de la cuenta pedida en vivo: pasa a ser la copia vigente.
      if (live && op && !byCampaign) await saveListingSnapshot(op, accountId, "adsets", "", adsets);
      return NextResponse.json({ adsets: byCampaign ? adsets : pick(adsets), syncedAt: new Date(), source: "meta" });
    } catch (e) {
      const info = serializeError(e);
      if (snap) return staleSnap(info);
      if (!backup) throw e;
      return NextResponse.json({ adsets: byCampaign ? backup : pick(backup), syncedAt: null, source: "cache", stale: true, staleReason: userLine(info), errorInfo: info });
    }
  } catch (err) {
    return errorResponse(err, "adsets");
  }
}
