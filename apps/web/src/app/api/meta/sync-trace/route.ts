import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@winners/db";
import { canScope } from "@winners/auth";
import { currentUser } from "@/lib/guards";
import { getActiveOperationId } from "@/lib/operation";
import { errorResponse } from "@/lib/api-error";
import { LIVE_STATUSES, lastFullAt, readTrace } from "@/lib/structure-sync";
import type { StructureLevel, StructureRow } from "@/lib/meta-api";

// «Ver como desarrollador»: qué hizo el sync con una cuenta y en qué estado están sus
// copias. Solo lee DB y Redis: consultarlo no gasta cuota de Meta.
const DAY = 24 * 60 * 60 * 1000;

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!canScope(user, "META", "dashboard")) return NextResponse.json({ error: "Sin permiso" }, { status: 403 });

  const accountId = req.nextUrl.searchParams.get("accountId")?.replace("act_", "");
  if (!accountId) return NextResponse.json({ error: "accountId requerido" }, { status: 400 });
  const op = await getActiveOperationId();
  if (!op) return NextResponse.json({ error: "Sin operación activa" }, { status: 400 });

  try {
    const snaps = await prisma.listingSnapshot.findMany({
      where: { operationId: op, accountId },
      select: { kind: true, datePreset: true, data: true, syncedAt: true },
    });
    const now = Date.now();

    const structure = await Promise.all((["campaigns", "adsets", "ads"] as StructureLevel[]).map(async (level) => {
      const s = snaps.find((x) => x.kind === level && x.datePreset === "");
      const rows = Array.isArray(s?.data) ? (s!.data as unknown as StructureRow[]) : [];
      const byStatus: Record<string, number> = {};
      let live = 0;
      const quiet = { d1: 0, d7: 0, d30: 0, sinFecha: 0 };
      let lastChange: StructureRow | null = null;
      for (const r of rows) {
        const st = r.effective_status ?? r.status;
        byStatus[st] = (byStatus[st] ?? 0) + 1;
        if (LIVE_STATUSES.includes(st)) live++;
        const u = r.updated_time ? Date.parse(r.updated_time.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) : NaN;
        if (Number.isNaN(u)) { quiet.sinFecha++; continue; }
        const age = now - u;
        if (age > DAY) quiet.d1++;
        if (age > 7 * DAY) quiet.d7++;
        if (age > 30 * DAY) quiet.d30++;
        if (!lastChange?.updated_time || r.updated_time! > lastChange.updated_time) lastChange = r;
      }
      // Los cambiados más recientes, para ver qué se movió.
      const recent = rows.filter((r) => r.updated_time)
        .sort((a, b) => (a.updated_time! < b.updated_time! ? 1 : -1))
        .slice(0, 8)
        .map((r) => ({ id: r.id, name: r.name, status: r.effective_status ?? r.status, updated_time: r.updated_time }));
      return {
        level, total: rows.length, live, byStatus, quiet, recent,
        syncedAt: s?.syncedAt ?? null,
        lastFullAt: await lastFullAt(op, accountId, level),
        lastChange: lastChange ? { id: lastChange.id, name: lastChange.name, updated_time: lastChange.updated_time } : null,
      };
    }));

    const insights = snaps
      .filter((x) => x.kind.startsWith("ins:"))
      .map((x) => ({ level: x.kind.slice(4), preset: x.datePreset, rows: Array.isArray(x.data) ? x.data.length : 0, syncedAt: x.syncedAt }))
      .sort((a, b) => a.preset.localeCompare(b.preset) || a.level.localeCompare(b.level));

    return NextResponse.json({ structure, insights, events: await readTrace(op, accountId) });
  } catch (err) {
    return errorResponse(err, "sync-trace");
  }
}
