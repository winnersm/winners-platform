import { Prisma } from "@winners/db";
import { prisma } from "@winners/db";
import {
  getAdAccounts, getInsights, getAccountCooldown, isStaleResult,
  type MetaAdAccount, type MetaInsights, type StructureLevel,
} from "@/lib/meta-api";
import { serializeError } from "@/lib/meta-errors";
import { countMetaCalls } from "@/lib/meta-calls";
import { refreshStructure, pushTrace } from "@/lib/structure-sync";

// Calendario de pasadas (hora Colombia):
//  - Estructura y «hoy»: 5:30 (estructura completa), 12:00 y 17:30 (estructura incremental,
//    ver structure-sync.ts).
//  - Ayer, 7 y 14 días: cada día a las 5:20, después de Rendimiento (5:10): un periodo
//    cerrado en el que la cuenta gastó 0 no se pide a Meta.
//  - 30 días: los lunes a las 5:20. La pasada diaria de las 5:20 recupera además las copias
//    vencidas (p. ej. una cuenta que el lunes tenía un pago pendiente y ya está activa).
// Una copia vale hasta su siguiente pasada (con margen), así que entre pasadas solo se
// pide a Meta con «Sincronizar con Meta» o, en «hoy», al abrir Campañas si Rendimiento va por
// delante (behindDashboard).
export const LISTING_PRESETS = ["today"];
export const DAILY_HISTORY_PRESETS = ["yesterday", "last_7d", "last_14d"];
export const WEEKLY_HISTORY_PRESETS = ["last_30d"];

const HOUR_MS = 60 * 60 * 1000;

/** Vigencia de una copia según su periodo; sin periodo es estructura, que va con «hoy». */
export function listingMaxAgeMs(datePreset: string): number {
  if (DAILY_HISTORY_PRESETS.includes(datePreset)) return 25 * HOUR_MS;
  if (WEEKLY_HISTORY_PRESETS.includes(datePreset)) return 7 * 24 * HOUR_MS + HOUR_MS;
  return 12.5 * HOUR_MS; // el mayor hueco entre pasadas: de 17:30 a 5:30
}

/** light = campañas, ad sets y sus métricas («Sincronizar con Meta»); deep = anuncios y sus métricas; all = todo (pasadas programadas). */
export type SyncScope = "light" | "deep" | "all";

// Un fallo de sync no debe romper la pasada, pero sí dejar rastro legible.
function logSyncError(what: string, accountId: string, e: unknown) {
  const s = serializeError(e);
  console.warn(`[listing-sync] ${what} cuenta ${accountId}: ${s.title} (${s.kind}) ${JSON.stringify(s.detail)}`);
}

// Lee un snapshot de listado de la DB (o null si no existe).
export async function readListingSnapshot<T = unknown>(
  operationId: string, accountId: string, kind: string, datePreset = "",
): Promise<{ data: T; syncedAt: Date } | null> {
  const row = await prisma.listingSnapshot.findUnique({
    where: { operationId_accountId_kind_datePreset: { operationId, accountId, kind, datePreset } },
    select: { data: true, syncedAt: true },
  });
  if (!row) return null;
  return { data: row.data as T, syncedAt: row.syncedAt };
}

/**
 * Lee la copia de un listado y dice si sigue vigente. Las rutas la sirven tal
 * cual si es reciente; si es vieja, intentan Meta en vivo y solo vuelven a la
 * copia (marcada como "stale") si Meta falla.
 */
export async function readSnapshotWithAge<T = unknown>(
  operationId: string, accountId: string, kind: string, datePreset = "",
): Promise<{ data: T; syncedAt: Date; fresh: boolean } | null> {
  const snap = await readListingSnapshot<T>(operationId, accountId, kind, datePreset);
  if (!snap) return null;
  return { ...snap, fresh: Date.now() - snap.syncedAt.getTime() < listingMaxAgeMs(datePreset) };
}

/** Guarda una lectura en vivo como copia (lo usan las rutas al pulsar «Sincronizar con Meta»). */
export async function saveListingSnapshot(operationId: string, accountId: string, kind: string, datePreset: string, data: unknown) {
  try { await saveUnlessStale(operationId, accountId.replace("act_", ""), kind, datePreset, data); }
  catch (e) { console.warn("[listing-sync] no se pudo guardar la copia", kind, e); }
}

/**
 * Guarda la lectura salvo que venga de la copia de respaldo de Redis (Meta limitó la
 * cuenta): esa no es de ahora, y guardarla con hora nueva haría pasar datos viejos por
 * recientes. Se conserva la copia anterior, que tiene su hora real.
 */
async function saveUnlessStale(
  operationId: string, accountId: string, kind: string, datePreset: string, data: unknown, stale = isStaleResult(data),
) {
  if (stale) {
    console.warn(`[listing-sync] ${kind}${datePreset ? `/${datePreset}` : ""} cuenta ${accountId}: Meta limitó la cuenta; se conserva la copia anterior`);
    return;
  }
  await upsertSnapshot(operationId, accountId, kind, datePreset, data);
}

// Niveles superiores de cada copia: campaña > ad set > anuncio, en estructura y en métricas.
const PARENT_KINDS: Record<string, string[]> = {
  adsets: ["campaigns"],
  ads: ["adsets", "campaigns"],
  "ins:adset": ["ins:campaign"],
  "ins:ad": ["ins:adset", "ins:campaign"],
};
const BEHIND_MARGIN_MS = 5 * 60 * 1000;

/**
 * Si la copia de un nivel es más vieja (por más de 5 min) que la de alguno de sus niveles
 * superiores del mismo periodo, devuelve la hora de la más reciente de esas. Pasa cuando
 * una sincronización renovó campañas y ad sets pero no anuncios: servirla tal cual
 * mostraría totales que no cuadran entre pestañas. Solo se mira hacia arriba, para que
 * renovar un nivel no deje «atrasado» al de arriba y se pidan unos a otros sin fin.
 */
export async function parentSyncedAfter(
  operationId: string, accountId: string, kind: string, datePreset: string, syncedAt: Date,
): Promise<Date | null> {
  const parents = PARENT_KINDS[kind];
  if (!parents) return null;
  const row = await prisma.listingSnapshot.findFirst({
    where: {
      operationId, accountId: accountId.replace("act_", ""), kind: { in: parents }, datePreset,
      syncedAt: { gt: new Date(syncedAt.getTime() + BEHIND_MARGIN_MS) },
    },
    orderBy: { syncedAt: "desc" },
    select: { syncedAt: true },
  });
  return row?.syncedAt ?? null;
}

/** «10:05» en hora Colombia, para los avisos. */
export function hhmmBogota(d: Date): string {
  return d.toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false });
}

/**
 * Lo que necesita una ruta para decidir si renueva en vivo una copia atrasada respecto a
 * su nivel superior: la hora de ese nivel y, si la cuenta se está enfriando por cuota, el
 * motivo (entonces no se pide a Meta y se avisa). null = la copia no va atrasada.
 */
export async function behindParent(
  operationId: string, accountId: string, kind: string, datePreset: string, syncedAt: Date,
): Promise<{ parentAt: Date; title: string; cooling: string | null } | null> {
  const parentAt = await parentSyncedAfter(operationId, accountId, kind, datePreset, syncedAt);
  if (!parentAt) return null;
  const cd = await getAccountCooldown(accountId.replace("act_", ""));
  return {
    parentAt,
    title: `Datos de las ${hhmmBogota(syncedAt)}; el nivel superior es de las ${hhmmBogota(parentAt)}`,
    cooling: cd.seconds > 0 ? (cd.reason ?? "cuota alta") : null,
  };
}

// Rendimiento lee «hoy» cada hora; con más de esto se considera atrasado y no sirve de aviso.
const DASHBOARD_FRESH_MS = 90 * 60 * 1000;

/**
 * ¿Rendimiento tiene una lectura de «hoy» más reciente que esta copia y con otro gasto?
 * Mismo formato que behindParent. Solo cuenta si Rendimiento está al día (leído hoy y en la
 * última hora y media). Tras renovar, la copia pasa a ser la más nueva: como mucho se pide
 * a Meta una vez por nivel entre lecturas de Rendimiento.
 */
export async function behindDashboard(
  operationId: string, accountId: string, datePreset: string, snap: { data: MetaInsights[]; syncedAt: Date },
): Promise<{ parentAt: Date; title: string; cooling: string | null } | null> {
  if (datePreset !== "today") return null;
  const rawId = accountId.replace("act_", "");
  const [row, op] = await Promise.all([
    prisma.accountInsightSnapshot.findUnique({
      where: { accountId_operationId_datePreset: { accountId: rawId, operationId, datePreset } },
      select: { spend: true, syncedAt: true },
    }),
    prisma.operation.findUnique({ where: { id: operationId }, select: { timezone: true } }),
  ]);
  if (!row || row.syncedAt <= snap.syncedAt) return null;
  const day = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: op?.timezone ?? "America/Bogota" }).format(d);
  const now = new Date();
  if (now.getTime() - row.syncedAt.getTime() > DASHBOARD_FRESH_MS || day(row.syncedAt) !== day(now)) return null;
  const spend = snap.data.reduce((sum, i) => sum + (parseFloat(i.spend ?? "0") || 0), 0);
  if (Math.abs(row.spend - spend) < 0.01) return null;
  const cd = await getAccountCooldown(rawId);
  return {
    parentAt: row.syncedAt,
    title: `Datos de las ${hhmmBogota(snap.syncedAt)}; Rendimiento es de las ${hhmmBogota(row.syncedAt)}`,
    cooling: cd.seconds > 0 ? (cd.reason ?? "cuota alta") : null,
  };
}

async function upsertSnapshot(operationId: string, accountId: string, kind: string, datePreset: string, data: unknown) {
  const payload = data as unknown as Prisma.InputJsonValue;
  await prisma.listingSnapshot.upsert({
    where: { operationId_accountId_kind_datePreset: { operationId, accountId, kind, datePreset } },
    create: { operationId, accountId, kind, datePreset, data: payload, syncedAt: new Date() },
    update: { data: payload, syncedAt: new Date() },
  });
}

// Periodos cerrados: su gasto ya no cambia en el día. «hoy» nunca se salta: Rendimiento
// lo lee cada hora y una cuenta pudo empezar a gastar después.
const CLOSED_PRESETS = ["yesterday", "last_7d", "last_14d", "last_30d"];

/**
 * ¿Gastó 0 la cuenta en este periodo cerrado? Lo dice Rendimiento (AccountInsightSnapshot),
 * pero solo si lo leyó hoy: una lectura de ayer es de otro periodo. Sin dato, se pide a Meta.
 */
async function closedPeriodWithoutSpend(operationId: string, accountId: string, preset: string): Promise<{ skip: boolean; reason: string }> {
  if (!CLOSED_PRESETS.includes(preset)) return { skip: false, reason: preset === "today" ? "«hoy» siempre se pide" : "periodo sin regla de ahorro" };
  try {
    const [row, op] = await Promise.all([
      prisma.accountInsightSnapshot.findUnique({
        where: { accountId_operationId_datePreset: { accountId, operationId, datePreset: preset } },
        select: { spend: true, syncedAt: true },
      }),
      prisma.operation.findUnique({ where: { id: operationId }, select: { timezone: true } }),
    ]);
    if (!row) return { skip: false, reason: "Rendimiento no tiene dato de este periodo" };
    const day = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: op?.timezone ?? "America/Bogota" }).format(d);
    const read = `${day(row.syncedAt)} ${hhmmBogota(row.syncedAt)}`;
    if (day(row.syncedAt) !== day(new Date())) return { skip: false, reason: `el dato de Rendimiento no es de hoy (leído ${read})` };
    if (row.spend > 0) return { skip: false, reason: `la cuenta gastó ${row.spend.toFixed(2)} en el periodo (Rendimiento, ${read})` };
    return { skip: true, reason: `gasto 0 en el periodo según Rendimiento (leído ${read})` };
  } catch {
    return { skip: false, reason: "no se pudo consultar Rendimiento" };
  }
}

// Sincroniza estructura + insights de UNA cuenta → snapshots en DB.
// force: saltarse el caché de Redis (lo pide «Traer de Meta»). Sin force, la
// estructura y los insights de "hoy" se piden frescos igualmente; el resto de
// presets aprovecha el caché (≤1 h) para no gastar cuota de más.
// structure=false: solo métricas (pasadas de datos históricos).
export async function syncListingsForAccount(
  operationId: string, account: { id: string; bmId: string }, presets: string[] = LISTING_PRESETS,
  opts: { force?: boolean; scope?: SyncScope; structure?: boolean; fullStructure?: boolean; origin?: string } = {},
): Promise<{ skipped?: string }> {
  const origin = opts.origin ?? "Sincronización";
  const scope = opts.scope ?? "all";
  const doLight = scope !== "deep";
  const doDeep = scope !== "light";
  const structure = opts.structure ?? true;
  const rawId = account.id.replace("act_", "");
  const bmId = account.bmId;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // Cuenta enfriándose por cuota: no insistir (se conserva la copia anterior).
  const cd = await getAccountCooldown(rawId);
  if (cd.seconds > 0) {
    console.log(`[listing-sync] cuenta ${rawId} omitida: ${cd.reason ?? "cuota alta"} (${cd.seconds}s)`);
    return { skipped: cd.reason ?? "cuota alta" };
  }

  // Estructura: incremental salvo la pasada completa de las 5:30 (structure-sync.ts).
  // Los niveles van en orden: un hijo relee lo que cuelga de un padre que cambió de estado.
  if (structure) {
    const levels: StructureLevel[] = [...(doLight ? ["campaigns", "adsets"] as const : []), ...(doDeep ? ["ads"] as const : [])];
    for (const level of levels) {
      try {
        await refreshStructure(operationId, { id: rawId, bmId }, level, { origin, full: opts.fullStructure });
      } catch (e) { logSyncError(level, rawId, e); /* conservar snapshot anterior */ }
      await wait(200);
    }
  }

  // Insights por nivel × preset.
  for (const preset of presets) {
    const levels = (["campaign", "adset", "ad"] as const).filter((l) => (l === "ad" ? doDeep : doLight));
    if (!levels.length) continue;
    const started = Date.now();
    const at = new Date(started).toISOString();
    const skip = await closedPeriodWithoutSpend(operationId, rawId, preset);
    if (skip.skip) {
      // Sin gasto en el periodo no hay métricas que pedir: copia vacía, sin llamar a Meta.
      for (const level of levels) await upsertSnapshot(operationId, rawId, `ins:${level}`, preset, []);
      await pushTrace(operationId, rawId, {
        kind: "métricas", at, origin, preset, action: "saltado", reason: skip.reason,
        levels: levels.map((level) => ({ level, rows: 0 })), calls: 0, ms: Date.now() - started,
      });
      continue;
    }
    const done: Array<{ level: string; rows?: number; error?: string }> = [];
    const { calls } = await countMetaCalls(async () => {
      for (const level of levels) {
        try {
          const force = opts.force || preset === "today";
          const ins: MetaInsights[] = await getInsights(rawId, level, preset, bmId, operationId, { force });
          await saveUnlessStale(operationId, rawId, `ins:${level}`, preset, ins);
          done.push({ level, rows: ins.length, ...(isStaleResult(ins) ? { error: "Meta limitó la cuenta: se conserva la copia" } : {}) });
        } catch (e) {
          logSyncError(`insights ${level}/${preset}`, rawId, e);
          done.push({ level, error: serializeError(e).title });
        }
        await wait(200);
      }
    });
    await pushTrace(operationId, rawId, {
      kind: "métricas", at, origin, preset, action: done.some((d) => d.error) ? "error" : "pedido", reason: skip.reason,
      levels: done, calls, ms: Date.now() - started,
    });
  }
  return {};
}

// Al cambiar estado de una entidad, reflejarlo en el snapshot para que un reload
// no muestre el estado viejo (la UI ya es optimista; esto mantiene la DB consistente).
export async function patchListingSnapshotStatus(
  operationId: string, accountId: string,
  entityType: "campaign" | "adset" | "ad", entityId: string, status: string,
): Promise<void> {
  const kind = entityType === "campaign" ? "campaigns" : entityType === "adset" ? "adsets" : "ads";
  const rawId = accountId.replace("act_", "");
  const where = { operationId_accountId_kind_datePreset: { operationId, accountId: rawId, kind, datePreset: "" } };
  const row = await prisma.listingSnapshot.findUnique({ where, select: { data: true } });
  if (!row || !Array.isArray(row.data)) return;
  const arr = row.data as Array<{ id: string; status?: string }>;
  let changed = false;
  for (const e of arr) if (e.id === entityId) { e.status = status; changed = true; }
  if (changed) await prisma.listingSnapshot.update({ where, data: { data: arr as unknown as Prisma.InputJsonValue } });
}

/** Opciones de una pasada programada. catchUp: periodos que se piden solo si su copia está vencida. */
export interface ListingPass { fullStructure?: boolean; origin?: string; catchUp?: string[] }

/** ¿Falta o está vencida la copia de métricas de este periodo en algún nivel? */
async function insightsExpired(operationId: string, accountId: string, preset: string): Promise<boolean> {
  const kinds = ["ins:campaign", "ins:adset", "ins:ad"];
  const vigentes = await prisma.listingSnapshot.count({
    where: {
      operationId, accountId, kind: { in: kinds }, datePreset: preset,
      syncedAt: { gt: new Date(Date.now() - listingMaxAgeMs(preset)) },
    },
  });
  return vigentes < kinds.length;
}

// Estados de cuenta de Meta, para explicar en el registro por qué se omite una.
const ACCOUNT_STATUS: Record<number, string> = {
  2: "deshabilitada", 3: "pago pendiente", 7: "en revisión de riesgo", 8: "liquidación pendiente",
  9: "en periodo de gracia", 100: "cierre pendiente", 101: "cerrada",
};

export async function syncListingsForOperation(
  operationId: string, presets: string[] = LISTING_PRESETS, scope: SyncScope = "all", structure = true,
  { catchUp = [], ...pass }: ListingPass = {},
): Promise<{ synced: number; skipped: string[]; recovered: string[] }> {
  const accounts: MetaAdAccount[] = await getAdAccounts(undefined, operationId);
  const skipped: string[] = [];
  const recovered: string[] = [];
  let synced = 0;
  for (const a of accounts) {
    const rawId = a.id.replace("act_", "");
    const label = `${a.name} (${rawId})`;
    if (a.account_status !== 1) {
      skipped.push(`${label}: ${ACCOUNT_STATUS[a.account_status] ?? "no activa"} (estado ${a.account_status})`);
      continue;
    }
    const account = { id: a.id, bmId: a.bmId };
    const r = await syncListingsForAccount(operationId, account, presets, { scope, structure, force: !structure, ...pass });
    if (r.skipped) { skipped.push(`${label}: ${r.skipped}`); continue; }
    synced++;
    // Se mira después de lo demás: los lunes la pasada de 30 días corre a la vez y suele ir por delante.
    for (const preset of catchUp) {
      if (!(await insightsExpired(operationId, rawId, preset))) continue;
      const c = await syncListingsForAccount(operationId, account, [preset], {
        structure: false, force: true, origin: `${pass.origin ?? "Programada"}: copia vencida`,
      });
      if (c.skipped) skipped.push(`${label}, ${preset}: ${c.skipped}`);
      else if (await insightsExpired(operationId, rawId, preset)) skipped.push(`${label}, ${preset}: no se pudo renovar la copia vencida`);
      else recovered.push(`${label}, ${preset}`);
    }
  }
  return { synced, skipped, recovered };
}

export async function syncAllListings(
  scope: SyncScope = "all", presets: string[] = LISTING_PRESETS, structure = true,
  pass: ListingPass = {},
): Promise<void> {
  const ops = await prisma.operation.findMany({ where: { active: true }, select: { id: true, name: true } });
  for (const op of ops) {
    try {
      const r = await syncListingsForOperation(op.id, presets, scope, structure, pass);
      console.log(`[listing-sync] ${op.name} (${presets.join(", ")}): ${r.synced} cuentas sincronizadas, ${r.skipped.length} omitidas`);
      for (const s of r.skipped) console.log(`[listing-sync] ${op.name} omitida: ${s}`);
      for (const s of r.recovered) console.log(`[listing-sync] ${op.name} copia vencida renovada: ${s}`);
    } catch (e) {
      console.error(`[listing-sync] ${op.name} falló:`, e);
    }
  }
}
