import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getCampaigns, getAdSets, getAds, invalidateAccountCaches, isStaleResult,
  type MetaCampaign, type MetaAdSet, type MetaAd,
} from "@/lib/meta-api";
import { getActiveOperationId } from "@/lib/operation";
import { saveListingSnapshot } from "@/lib/listing-sync";
import { errorResponse } from "@/lib/api-error";
import { MetaApiError } from "@/lib/meta-errors";
import { markMetaSource } from "@/lib/meta-calls";
import { refreshStructure } from "@/lib/structure-sync";

// «Sincronizar con Meta» de UNA cuenta, paso a paso para que la UI muestre el progreso.
// Cada paso renueva el nivel con el sync incremental (lo cambiado y lo vivo, mezclado con
// la copia; completo si toca, ver structure-sync.ts), lo guarda como copia vigente y
// devuelve la lista completa. El general de todas las cuentas lo hace el job.
//   step=campaigns | adsets | ads
// Las métricas van por /api/meta/insights?refresh=true, que ya las guarda.
// Si Meta limita la cuenta y solo queda la copia de respaldo, el paso falla: no se guarda
// ni se da por sincronizado algo que no es de ahora.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const accountId = searchParams.get("accountId");
  const step = searchParams.get("step");
  const bmId = searchParams.get("bmId") ?? undefined;
  if (!accountId || !step || !["campaigns", "adsets", "ads"].includes(step)) {
    return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
  }
  markMetaSource("sincronizar");
  const op = (await getActiveOperationId()) ?? undefined;

  try {
    if (op) {
      const level = step as "campaigns" | "adsets" | "ads";
      if (level === "campaigns") await invalidateAccountCaches(accountId);
      const { rows, trace } = await refreshStructure(op, { id: accountId, bmId }, level, { origin: "Sincronizar (cuenta)" });
      return NextResponse.json({
        [level]: rows, count: rows.length, syncedAt: new Date(), source: "meta",
        sync: { mode: trace.mode, calls: trace.calls, added: trace.added, updated: trace.updated, removed: trace.removed },
      });
    }
    if (step === "campaigns") {
      await invalidateAccountCaches(accountId); // solo el primer paso; los demás ya van con force
      const all: MetaCampaign[] = [];
      let cursor: string | undefined;
      do {
        const r = await getCampaigns(accountId, cursor, bmId, op, { force: true });
        if (r.stale) notNow(accountId, "campaigns");
        all.push(...r.campaigns);
        cursor = r.nextCursor ?? undefined;
      } while (cursor);
      if (op) await saveListingSnapshot(op, accountId, "campaigns", "", all);
      return NextResponse.json({ campaigns: all, count: all.length, syncedAt: new Date(), source: "meta" });
    }
    if (step === "adsets") {
      const adsets: MetaAdSet[] = await getAdSets(accountId, undefined, bmId, op, { force: true });
      if (isStaleResult(adsets)) notNow(accountId, "adsets");
      if (op) await saveListingSnapshot(op, accountId, "adsets", "", adsets);
      return NextResponse.json({ adsets, count: adsets.length, syncedAt: new Date(), source: "meta" });
    }
    const ads: MetaAd[] = await getAds(accountId, undefined, bmId, op, { force: true });
    if (isStaleResult(ads)) notNow(accountId, "ads");
    if (op) await saveListingSnapshot(op, accountId, "ads", "", ads);
    return NextResponse.json({ ads, count: ads.length, syncedAt: new Date(), source: "meta" });
  } catch (err) {
    return errorResponse(err, `sync-account ${step}`);
  }
}

/** Meta limitó la cuenta y solo hay copia de respaldo: el paso no cuenta como sincronizado. */
function notNow(accountId: string, edge: string): never {
  throw new MetaApiError({ code: 17, message: "Meta limitó la cuenta y no devolvió datos nuevos", endpoint: `GET act_${accountId}/${edge}` });
}
