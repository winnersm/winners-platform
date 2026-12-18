import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getAds, isStaleResult, type MetaAd } from "@/lib/meta-api";
import { getActiveOperationId } from "@/lib/operation";
import { readSnapshotWithAge, saveListingSnapshot, behindParent } from "@/lib/listing-sync";
import type { MetaAdSet } from "@/lib/meta-api";
import { errorResponse } from "@/lib/api-error";
import { MetaApiError, serializeError, userLine } from "@/lib/meta-errors";
import { markMetaSource } from "@/lib/meta-calls";
import { refreshStructure } from "@/lib/structure-sync";

// Anuncios de una cuenta (o de un ad set). Misma política que /api/meta/campaigns, y
// además se renuevan en vivo si la copia va atrasada respecto a ad sets o campañas.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");
  const adsetId = searchParams.get("adsetId");
  const campaignId = searchParams.get("campaignId");
  const refresh = searchParams.get("refresh") === "true";
  if (refresh) markMetaSource("sincronizar");
  const bmId = searchParams.get("bmId") ?? undefined;
  const op = (await getActiveOperationId()) ?? undefined;

  if (!accountId) {
    return NextResponse.json({ error: "accountId requerido" }, { status: 400 });
  }

  try {
    const snap = op ? await readSnapshotWithAge<MetaAd[]>(op, accountId, "ads") : null;
    // Anuncios de una campaña: por su campaign_id o, en copias viejas sin él, por los ad sets de esa campaña.
    let campAdsets: Set<string> | null = null;
    if (campaignId && op) {
      const as = await readSnapshotWithAge<MetaAdSet[]>(op, accountId, "adsets");
      if (as) campAdsets = new Set(as.data.filter((a) => a.campaign_id === campaignId).map((a) => a.id));
    }
    const pick = (rows: MetaAd[]) => {
      if (adsetId) return rows.filter((a) => a.adset_id === adsetId);
      if (campaignId) return rows.filter((a) => a.campaign_id === campaignId || (!!a.adset_id && !!campAdsets?.has(a.adset_id)));
      return rows;
    };
    // Una copia sin campaign_id ni lista de ad sets no sirve para filtrar por campaña: se pide a Meta.
    const canPick = !campaignId || !!campAdsets || (snap?.data.some((a) => a.campaign_id) ?? false);
    // Copia más vieja que la de ad sets o campañas: se renueva la lista completa de la cuenta.
    const behind = snap?.fresh && !refresh && canPick && op ? await behindParent(op, accountId, "ads", "", snap.syncedAt) : null;
    const staleSnap = (info: ReturnType<typeof serializeError>) => {
      const title = behind?.title ?? info.title;
      return NextResponse.json({
        ads: pick(snap!.data), syncedAt: snap!.syncedAt, source: "db",
        stale: true, staleReason: userLine({ ...info, title }), errorInfo: { ...info, title },
      });
    };
    if (snap?.fresh && !refresh && canPick && !behind) {
      return NextResponse.json({ ads: pick(snap.data), syncedAt: snap.syncedAt, source: "db" });
    }
    if (behind?.cooling) {
      return staleSnap(serializeError(new MetaApiError({ code: 17, message: behind.cooling, endpoint: `GET act_${accountId}/ads` })));
    }
    const live = refresh || !!behind;
    // Al renovar por atraso se pide la cuenta entera (es lo que se guarda) y se filtra aquí.
    const whole = !!behind || (!adsetId && !campaignId);
    let backup: MetaAd[] | null = null;
    try {
      // Lista de la cuenta: sync incremental (lo cambiado y lo vivo, mezclado con la copia).
      if (op && whole) {
        const origin = behind ? "Copia atrasada respecto a ad sets o campañas" : refresh ? "Sincronizar (anuncios)" : "Copia vencida (al abrir)";
        const { rows } = await refreshStructure(op, { id: accountId, bmId }, "ads", { origin });
        return NextResponse.json({ ads: pick(rows as MetaAd[]), syncedAt: new Date(), source: "meta" });
      }
      const ads = whole
        ? await getAds(accountId, undefined, bmId, op, { force: live })
        : await getAds(accountId, adsetId ?? undefined, bmId, op, { force: live, campaignId: campaignId ?? undefined });
      if (live && isStaleResult(ads)) {
        backup = ads;
        throw new MetaApiError({ code: 17, message: "Meta limitó la cuenta y no devolvió datos nuevos", endpoint: `GET act_${accountId}/ads` });
      }
      if (live && op && whole) await saveListingSnapshot(op, accountId, "ads", "", ads);
      return NextResponse.json({ ads: whole ? pick(ads) : ads, syncedAt: new Date(), source: "meta" });
    } catch (e) {
      const info = serializeError(e);
      if (snap && canPick) return staleSnap(info);
      if (!backup) throw e;
      return NextResponse.json({ ads: whole ? pick(backup) : backup, syncedAt: null, source: "cache", stale: true, staleReason: userLine(info), errorInfo: info });
    }
  } catch (err) {
    return errorResponse(err, "ads");
  }
}
