import { prisma, Prisma } from "@winners/db";
import { redis } from "@/lib/redis";
import { listStructure, type MetaFilter, type StructureLevel, type StructureRow } from "@/lib/meta-api";
import { countMetaCalls } from "@/lib/meta-calls";
import { serializeError, type SerializedError } from "@/lib/meta-errors";

// Sync incremental de la estructura (campañas, ad sets y anuncios) de una cuenta.
//
// En vez de bajar la lista entera en cada pasada, se piden a Meta solo:
//  1. lo cambiado desde la copia anterior (updated_time, con margen), incluidos archivados y
//     borrados, que la lista normal no trae y hay que quitar de la copia;
//  2. lo vivo (activo, con problemas, en revisión, rechazado…): Meta puede cambiarle el estado
//     por su cuenta, y es lo que gasta;
//  3. los hijos de un padre que cambió de estado (pausar una campaña no cambia el
//     updated_time de sus ad sets y anuncios, pero sí su estado efectivo);
//  4. lo que en la copia estaba vivo y ya no salió en 2: se vuelve a leer por id.
// y se mezcla con la copia. Una pasada completa (como antes) cada ~20 h hace de red de
// seguridad, y también si no hay copia, si es de una versión anterior o si Meta rechaza
// un filtro. Cada pasada deja un rastro legible en «Ver como desarrollador».

const VERSION = 2; // copias con updated_time y effective_status en los tres niveles
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const MARGIN_MS = 10 * MIN;
const FULL_EVERY_MS = 20 * HOUR;
const CHANGE_TTL_SEC = 3 * 24 * 3600;
const TRACE_MAX = 60;
const TRACE_TTL_SEC = 14 * 24 * 3600;
const IDS_PER_CALL = 50;
const SAMPLE = 12;

export const LIVE_STATUSES = [
  "ACTIVE", "WITH_ISSUES", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO", "IN_PROCESS",
];
const GONE_STATUSES = ["ARCHIVED", "DELETED"];
const ALL_STATUSES = [...LIVE_STATUSES, "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", ...GONE_STATUSES];
const isLive = (r: StructureRow) => LIVE_STATUSES.includes(r.effective_status ?? r.status);
const isGone = (r: StructureRow) => GONE_STATUSES.includes(r.effective_status ?? r.status);

const PARENTS: Record<StructureLevel, Array<{ level: StructureLevel; field: string }>> = {
  campaigns: [],
  adsets: [{ level: "campaigns", field: "campaign.id" }],
  ads: [{ level: "campaigns", field: "campaign.id" }, { level: "adsets", field: "adset.id" }],
};

const k = (op: string, acct: string) => `${op}:${acct}`;
const fullKey = (op: string, acct: string, level: StructureLevel) => `meta:struct:full:${k(op, acct)}:${level}`;
const changeKey = (op: string, acct: string, level: StructureLevel) => `meta:struct:chg:${k(op, acct)}:${level}`;
const lockKey = (op: string, acct: string, level: StructureLevel) => `meta:struct:lock:${k(op, acct)}:${level}`;
const traceKey = (op: string, acct: string) => `meta:sync-trace:${k(op, acct)}`;

// ─── Rastro ──────────────────────────────────────────────────────────────────

export interface EntityRef { id: string; name: string; from?: string; to?: string }

export interface StructureTrace {
  kind: "estructura";
  at: string;
  origin: string;
  level: StructureLevel;
  mode: "completa" | "incremental" | "error";
  /** Por qué completa o incremental. */
  reason: string;
  /** Desde cuándo se pidieron cambios (incremental). */
  since?: string;
  /** Hora de la copia anterior. */
  prevAt?: string;
  fetched?: { cambiados: number; vivos: number; hijos: number; revisados: number };
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  total: number;
  calls: number;
  ms: number;
  samples?: { added: EntityRef[]; updated: EntityRef[]; removed: EntityRef[] };
  /** Padres cuyo cambio de estado obligó a releer sus hijos. */
  parents?: number;
  error?: SerializedError;
}

export interface InsightTrace {
  kind: "métricas";
  at: string;
  origin: string;
  preset: string;
  action: "pedido" | "saltado" | "error";
  reason: string;
  levels: Array<{ level: string; rows?: number; error?: string }>;
  calls: number;
  ms: number;
}

export type SyncTraceEvent = StructureTrace | InsightTrace;

export async function pushTrace(op: string, acct: string, ev: SyncTraceEvent): Promise<void> {
  try {
    const key = traceKey(op, acct.replace("act_", ""));
    await redis.pipeline().lpush(key, JSON.stringify(ev)).ltrim(key, 0, TRACE_MAX - 1).expire(key, TRACE_TTL_SEC).exec();
  } catch { /* el rastro nunca rompe el sync */ }
}

export async function readTrace(op: string, acct: string): Promise<SyncTraceEvent[]> {
  const raw = await redis.lrange(traceKey(op, acct.replace("act_", "")), 0, TRACE_MAX - 1);
  return raw.flatMap((r) => { try { return [JSON.parse(r) as SyncTraceEvent]; } catch { return []; } });
}

/** Última pasada completa de un nivel (null si no hay o es de una versión anterior). */
export async function lastFullAt(op: string, acct: string, level: StructureLevel): Promise<Date | null> {
  const v = await redis.get(fullKey(op, acct.replace("act_", ""), level));
  if (!v) return null;
  const [ver, iso] = v.split("|");
  return Number(ver) === VERSION && iso ? new Date(iso) : null;
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

const hoursAgo = (d: Date) => {
  const h = (Date.now() - d.getTime()) / HOUR;
  return h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`;
};

/** Candado por cuenta y nivel: dos pasadas a la vez se pisarían la mezcla. */
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const token = `${process.pid}:${Math.random()}`;
  for (let i = 0; i < 90; i++) {
    const ok = await redis.set(key, token, "EX", 180, "NX").catch(() => "OK");
    if (ok) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  try {
    return await fn();
  } finally {
    const cur = await redis.get(key).catch(() => null);
    if (cur === token) await redis.del(key).catch(() => {});
  }
}

const statusOf = (r?: StructureRow) => (r ? `${r.status}/${r.effective_status ?? "?"}` : "");

// ─── Pasada de un nivel ──────────────────────────────────────────────────────

export interface RefreshOpts {
  /** Quién la pidió, para el rastro («Programada 12:00», «Sincronizar (cuenta)», …). */
  origin: string;
  /** Forzar lista completa (pasada de las 5:30). */
  full?: boolean;
}

/**
 * Renueva un nivel de la estructura de la cuenta y lo guarda como copia vigente.
 * Devuelve la lista completa resultante. Si Meta falla, lanza el error y la copia
 * anterior queda intacta (el rastro lo registra).
 */
export async function refreshStructure(
  operationId: string, account: { id: string; bmId?: string }, level: StructureLevel, opts: RefreshOpts,
): Promise<{ rows: StructureRow[]; trace: StructureTrace }> {
  const acct = account.id.replace("act_", "");
  return withLock(lockKey(operationId, acct, level), () => refreshUnlocked(operationId, acct, account.bmId, level, opts));
}

async function refreshUnlocked(
  op: string, acct: string, bmId: string | undefined, level: StructureLevel, opts: RefreshOpts,
): Promise<{ rows: StructureRow[]; trace: StructureTrace }> {
  const started = Date.now();
  const at = new Date(started).toISOString();
  const snap = await prisma.listingSnapshot.findUnique({
    where: { operationId_accountId_kind_datePreset: { operationId: op, accountId: acct, kind: level, datePreset: "" } },
    select: { data: true, syncedAt: true },
  });
  const prev = Array.isArray(snap?.data) ? (snap!.data as unknown as StructureRow[]) : null;
  const full = await lastFullAt(op, acct, level);

  let fullReason: string | null = null;
  if (opts.full) fullReason = "pasada completa programada";
  else if (!prev || !snap) fullReason = "no había copia guardada";
  else if (!full) fullReason = "sin pasada completa registrada con esta versión";
  else if (Date.now() - full.getTime() > FULL_EVERY_MS) fullReason = `la última completa fue hace ${hoursAgo(full)} (máx. 20 h)`;
  else if (Date.now() - snap.syncedAt.getTime() > FULL_EVERY_MS) fullReason = `la copia tiene ${hoursAgo(snap.syncedAt)}`;

  const base: Omit<StructureTrace, "mode" | "reason" | "calls" | "ms"> = {
    kind: "estructura", at, origin: opts.origin, level,
    prevAt: snap?.syncedAt.toISOString(),
    added: 0, updated: 0, removed: 0, unchanged: 0, total: prev?.length ?? 0,
  };

  const counter = { n: 0 };
  let result: { rows: StructureRow[]; trace: StructureTrace };
  try {
    result = (await countMetaCalls(async () => {
      if (fullReason) return doFull(op, acct, bmId, level, prev, base, fullReason);
      try {
        return await doIncremental(op, acct, bmId, level, prev!, snap!.syncedAt, base);
      } catch (e) {
        // Meta rechazó un filtro (parámetro inválido): se cae a la lista completa.
        const info = serializeError(e);
        if (info.detail?.code !== 100) throw e;
        return doFull(op, acct, bmId, level, prev, base, `Meta rechazó el filtro (${info.detail.message ?? "código 100"})`);
      }
    }, counter)).result;
  } catch (e) {
    await pushTrace(op, acct, {
      ...base, mode: "error", reason: fullReason ?? "incremental", error: serializeError(e), calls: counter.n, ms: Date.now() - started,
    });
    throw e;
  }
  const calls = counter.n;
  result.trace.calls = calls;
  result.trace.ms = Date.now() - started;
  await pushTrace(op, acct, result.trace);
  return result;
}

async function save(op: string, acct: string, level: StructureLevel, rows: StructureRow[]) {
  const data = rows as unknown as Prisma.InputJsonValue;
  await prisma.listingSnapshot.upsert({
    where: { operationId_accountId_kind_datePreset: { operationId: op, accountId: acct, kind: level, datePreset: "" } },
    create: { operationId: op, accountId: acct, kind: level, datePreset: "", data, syncedAt: new Date() },
    update: { data, syncedAt: new Date() },
  });
}

/** Anota los cambios de estado de este nivel: sus hijos los releen en su pasada. */
async function noteStatusChanges(op: string, acct: string, level: StructureLevel, ids: string[]) {
  if (level === "ads") return;
  const key = changeKey(op, acct, level);
  const now = Date.now();
  const p = redis.pipeline();
  for (const group of chunk(ids, 500)) p.zadd(key, ...group.flatMap((id) => [now, id]));
  p.zremrangebyscore(key, 0, now - CHANGE_TTL_SEC * 1000).expire(key, CHANGE_TTL_SEC);
  await p.exec();
}

/** Compara copia anterior y nueva: altas, cambios y bajas (con muestra para el rastro). */
function diff(prev: StructureRow[] | null, next: StructureRow[]) {
  const before = new Map((prev ?? []).map((r) => [r.id, r]));
  const after = new Map(next.map((r) => [r.id, r]));
  const added: EntityRef[] = [];
  const updated: EntityRef[] = [];
  const removed: EntityRef[] = [];
  const statusChanged: string[] = [];
  let unchanged = 0;
  for (const r of next) {
    const o = before.get(r.id);
    if (!o) { added.push({ id: r.id, name: r.name, to: statusOf(r) }); statusChanged.push(r.id); continue; }
    if (statusOf(o) !== statusOf(r)) statusChanged.push(r.id);
    if (JSON.stringify(o) !== JSON.stringify(r)) updated.push({ id: r.id, name: r.name, from: statusOf(o), to: statusOf(r) });
    else unchanged++;
  }
  for (const [id, o] of before) if (!after.has(id)) { removed.push({ id, name: o.name, from: statusOf(o) }); statusChanged.push(id); }
  return { added, updated, removed, unchanged, statusChanged };
}

async function doFull(
  op: string, acct: string, bmId: string | undefined, level: StructureLevel, prev: StructureRow[] | null,
  base: Omit<StructureTrace, "mode" | "reason" | "calls" | "ms">, reason: string,
): Promise<{ rows: StructureRow[]; trace: StructureTrace }> {
  const { rows } = await listStructure(level, acct, bmId, op, null);
  const d = diff(prev, rows);
  await save(op, acct, level, rows);
  await redis.set(fullKey(op, acct, level), `${VERSION}|${new Date().toISOString()}`, "EX", 7 * 24 * 3600);
  // Sin copia anterior no se sabe qué cambió: los hijos harán su propia completa.
  if (prev) await noteStatusChanges(op, acct, level, d.statusChanged);
  return {
    rows,
    trace: {
      ...base, mode: "completa", reason, calls: 0, ms: 0,
      added: d.added.length, updated: d.updated.length, removed: d.removed.length, unchanged: d.unchanged, total: rows.length,
      samples: { added: d.added.slice(0, SAMPLE), updated: d.updated.slice(0, SAMPLE), removed: d.removed.slice(0, SAMPLE) },
    },
  };
}

async function doIncremental(
  op: string, acct: string, bmId: string | undefined, level: StructureLevel, prev: StructureRow[], prevAt: Date,
  base: Omit<StructureTrace, "mode" | "reason" | "calls" | "ms">,
): Promise<{ rows: StructureRow[]; trace: StructureTrace }> {
  const since = new Date(prevAt.getTime() - MARGIN_MS);
  const sinceSec = Math.floor(since.getTime() / 1000);
  const anyStatus: MetaFilter = { field: "effective_status", operator: "IN", value: ALL_STATUSES };

  // 1. Cambiados (incluye archivados y borrados).
  const changed = (await listStructure(level, acct, bmId, op, [
    { field: "updated_time", operator: "GREATER_THAN", value: sinceSec }, anyStatus,
  ])).rows;
  // 2. Vivos.
  const live = (await listStructure(level, acct, bmId, op, [
    { field: "effective_status", operator: "IN", value: LIVE_STATUSES },
  ])).rows;
  // 3. Hijos de padres que cambiaron de estado desde la copia anterior.
  const cascade: StructureRow[] = [];
  let parents = 0;
  for (const p of PARENTS[level]) {
    const ids = await redis.zrangebyscore(changeKey(op, acct, p.level), since.getTime(), "+inf");
    parents += ids.length;
    for (const group of chunk(ids, IDS_PER_CALL)) {
      cascade.push(...(await listStructure(level, acct, bmId, op, [{ field: p.field, operator: "IN", value: group }, anyStatus])).rows);
    }
  }
  // 4. Lo que estaba vivo y no salió en ninguna de las anteriores: se relee por id.
  const seen = new Set([...changed, ...live, ...cascade].map((r) => r.id));
  const missing = prev.filter((r) => isLive(r) && !seen.has(r.id)).map((r) => r.id);
  const recheck: StructureRow[] = [];
  for (const group of chunk(missing, IDS_PER_CALL)) {
    recheck.push(...(await listStructure(level, acct, bmId, op, [{ field: "id", operator: "IN", value: group }, anyStatus])).rows);
  }
  const recheckFound = new Set(recheck.map((r) => r.id));

  // Mezcla: lo traído sustituye a lo guardado; lo archivado o borrado sale de la copia.
  const fresh = new Map<string, StructureRow>();
  for (const r of [...changed, ...live, ...cascade, ...recheck]) fresh.set(r.id, r);
  const goneIds = new Set([...fresh.values()].filter(isGone).map((r) => r.id));
  for (const id of missing) if (!recheckFound.has(id)) goneIds.add(id); // ya no existe en Meta
  const prevIds = new Set(prev.map((r) => r.id));
  const newOnes = [...fresh.values()].filter((r) => !prevIds.has(r.id) && !goneIds.has(r.id))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)); // los más nuevos primero, como Meta
  const rows = [
    ...newOnes,
    ...prev.filter((r) => !goneIds.has(r.id)).map((r) => fresh.get(r.id) ?? r),
  ];

  const d = diff(prev, rows);
  await save(op, acct, level, rows);
  await noteStatusChanges(op, acct, level, d.statusChanged);
  return {
    rows,
    trace: {
      ...base, mode: "incremental", calls: 0, ms: 0,
      reason: `copia de hace ${hoursAgo(prevAt)}; última completa reciente`,
      since: since.toISOString(),
      fetched: { cambiados: changed.length, vivos: live.length, hijos: cascade.length, revisados: missing.length },
      parents,
      added: d.added.length, updated: d.updated.length, removed: d.removed.length, unchanged: d.unchanged, total: rows.length,
      samples: { added: d.added.slice(0, SAMPLE), updated: d.updated.slice(0, SAMPLE), removed: d.removed.slice(0, SAMPLE) },
    },
  };
}
