"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ErrorDetails, toastApiError, type ErrorInfo } from "@/components/error-details";

// «Ver como desarrollador»: rastro del sync incremental de una cuenta (qué pidió a Meta,
// por qué, qué cambió y qué lleva quieto). Lee /api/meta/sync-trace, que no gasta cuota.

type Level = "campaigns" | "adsets" | "ads";
interface EntityRef { id: string; name: string; from?: string; to?: string }
interface StructureEvent {
  kind: "estructura"; at: string; origin: string; level: Level; mode: "completa" | "incremental" | "error";
  reason: string; since?: string; prevAt?: string;
  fetched?: { cambiados: number; vivos: number; hijos: number; revisados: number };
  parents?: number; added: number; updated: number; removed: number; unchanged: number; total: number;
  calls: number; ms: number; samples?: { added: EntityRef[]; updated: EntityRef[]; removed: EntityRef[] };
  error?: ErrorInfo;
}
interface InsightEvent {
  kind: "métricas"; at: string; origin: string; preset: string; action: "pedido" | "saltado" | "error";
  reason: string; levels: Array<{ level: string; rows?: number; error?: string }>; calls: number; ms: number;
}
type TraceEvent = StructureEvent | InsightEvent;
interface LevelState {
  level: Level; total: number; live: number; byStatus: Record<string, number>;
  quiet: { d1: number; d7: number; d30: number; sinFecha: number };
  recent: Array<{ id: string; name: string; status: string; updated_time?: string }>;
  syncedAt: string | null; lastFullAt: string | null;
  lastChange: { id: string; name: string; updated_time?: string } | null;
}
interface TraceResponse {
  structure: LevelState[];
  insights: Array<{ level: string; preset: string; rows: number; syncedAt: string }>;
  events: TraceEvent[];
}

const LEVEL_LABEL: Record<string, string> = {
  campaigns: "Campañas", adsets: "Ad sets", ads: "Anuncios", campaign: "campañas", adset: "ad sets", ad: "anuncios",
};
const PRESET_LABEL: Record<string, string> = {
  today: "Hoy", yesterday: "Ayer", last_7d: "7 días", last_14d: "14 días", last_30d: "30 días",
};

function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return "—";
  const t = Date.parse(iso.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (Number.isNaN(t)) return "—";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return "justo ahora";
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `hace ${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return `hace ${Math.floor(h / 24)} días`;
}
const clock = (iso: string) => new Date(iso).toLocaleString("es-CO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function Pill({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted" | "info"; children: React.ReactNode }) {
  const cls = {
    ok: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    warn: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    bad: "bg-red-500/10 text-red-600 dark:text-red-400",
    info: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
    muted: "bg-muted text-muted-foreground",
  }[tone];
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${cls}`}>{children}</span>;
}

export function SyncDevPanel({ open, onOpenChange, accountId, accountName }: {
  open: boolean; onOpenChange: (o: boolean) => void; accountId: string; accountName?: string;
}) {
  const [data, setData] = useState<TraceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/meta/sync-trace?accountId=${accountId}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { toastApiError(json, "No se pudo leer el rastro del sync"); return; }
      setData(json as TraceResponse);
      setNow(Date.now());
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga al abrir el panel
    if (open) void load();
  }, [open, load]);

  const last24 = (data?.events ?? []).filter((e) => now - Date.parse(e.at) < 24 * 3600 * 1000);
  const calls24 = last24.reduce((s, e) => s + e.calls, 0);
  const skipped24 = last24.filter((e) => e.kind === "métricas" && e.action === "saltado").length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-3xl overflow-y-auto gap-0 p-0">
        <SheetHeader className="border-b">
          <SheetTitle>Ver como desarrollador · sync de {accountName ?? accountId}</SheetTitle>
          <SheetDescription className="text-xs">
            Qué se pidió a Meta, por qué, qué cambió y qué lleva quieto. Leer esto no gasta cuota.
          </SheetDescription>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" />}
              Recargar
            </Button>
            {data && (
              <span className="text-muted-foreground">
                Últimas 24 h: <b className="text-foreground">{calls24}</b> llamadas de listados en {last24.length} pasos
                {skipped24 > 0 && <> · <b className="text-foreground">{skipped24}</b> periodos sin gasto no pedidos</>}
              </span>
            )}
          </div>
        </SheetHeader>

        {!data && loading && <p className="p-4 text-xs text-muted-foreground">Cargando…</p>}
        {data && (
          <div className="space-y-5 p-4">
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Estado de las copias</h3>
              <div className="overflow-x-auto rounded border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 text-left text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Nivel</th>
                      <th className="px-2 py-1.5 font-medium text-right">Total</th>
                      <th className="px-2 py-1.5 font-medium text-right">Vivos</th>
                      <th className="px-2 py-1.5 font-medium">Copia</th>
                      <th className="px-2 py-1.5 font-medium">Última completa</th>
                      <th className="px-2 py-1.5 font-medium">Sin cambios</th>
                      <th className="px-2 py-1.5 font-medium">Último cambio en Meta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.structure.map((s) => (
                      <tr key={s.level} className="border-t align-top">
                        <td className="px-2 py-1.5 font-medium">{LEVEL_LABEL[s.level]}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{s.total}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{s.live}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap">{ago(s.syncedAt, now)}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          {s.lastFullAt ? ago(s.lastFullAt, now) : <Pill tone="warn">ninguna aún</Pill>}
                        </td>
                        <td className="px-2 py-1.5 whitespace-nowrap text-muted-foreground">
                          {s.total ? <>
                            <span title="Sin cambios hace más de 1 día">&gt;1 d: <b className="text-foreground">{s.quiet.d1}</b></span>{" · "}
                            <span title="Sin cambios hace más de 7 días">&gt;7 d: <b className="text-foreground">{s.quiet.d7}</b></span>{" · "}
                            <span title="Sin cambios hace más de 30 días">&gt;30 d: <b className="text-foreground">{s.quiet.d30}</b></span>
                            {s.quiet.sinFecha > 0 && <> · <span title="Copia anterior a la versión con updated_time">sin fecha: {s.quiet.sinFecha}</span></>}
                          </> : "—"}
                        </td>
                        <td className="px-2 py-1.5">
                          {s.lastChange ? <span title={s.lastChange.id}>{ago(s.lastChange.updated_time, now)} · <span className="text-muted-foreground">{s.lastChange.name}</span></span> : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {data.structure.map((s) => (
                  <div key={s.level} className="rounded border p-2 text-[11px]">
                    <p className="mb-1 font-medium">{LEVEL_LABEL[s.level]} por estado</p>
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(s.byStatus).sort((a, b) => b[1] - a[1]).map(([st, n]) => (
                        <Pill key={st} tone={st === "ACTIVE" ? "ok" : st === "WITH_ISSUES" || st === "DISAPPROVED" ? "bad" : st.startsWith("PENDING") || st === "IN_PROCESS" ? "warn" : "muted"}>{st} {n}</Pill>
                      ))}
                      {!s.total && <span className="text-muted-foreground">sin copia</span>}
                    </div>
                    {s.recent.length > 0 && (
                      <details className="mt-1.5">
                        <summary className="cursor-pointer text-muted-foreground">Cambiados más recientes</summary>
                        <ul className="mt-1 space-y-0.5">
                          {s.recent.map((r) => (
                            <li key={r.id} className="truncate" title={`${r.id} · ${r.status}`}>
                              <span className="text-muted-foreground">{ago(r.updated_time, now)}</span> · {r.name}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Métricas guardadas</h3>
              {data.insights.length === 0 ? <p className="text-xs text-muted-foreground">Sin copias de métricas.</p> : (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {data.insights.map((i) => (
                    <span key={`${i.preset}:${i.level}`} className="rounded border px-1.5 py-0.5" title={clock(i.syncedAt)}>
                      {PRESET_LABEL[i.preset] ?? i.preset} · {LEVEL_LABEL[i.level] ?? i.level}: <b>{i.rows}</b> filas · {ago(i.syncedAt, now)}
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Qué hizo (más reciente primero)</h3>
              {data.events.length === 0 ? (
                <p className="text-xs text-muted-foreground">Aún no hay pasadas registradas para esta cuenta. Aparecerán tras la próxima sincronización.</p>
              ) : (
                <ol className="space-y-1.5">
                  {data.events.map((e, i) => <EventRow key={`${e.at}:${i}`} e={e} now={now} />)}
                </ol>
              )}
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function EventRow({ e, now }: { e: TraceEvent; now: number }) {
  const [open, setOpen] = useState(false);
  const head = (
    <span className="text-muted-foreground tabular-nums" title={new Date(e.at).toLocaleString("es-CO")}>{clock(e.at)}</span>
  );
  if (e.kind === "métricas") {
    return (
      <li className="rounded border px-2 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {head}
          <Pill tone="muted">métricas</Pill>
          <b>{PRESET_LABEL[e.preset] ?? e.preset}</b>
          <Pill tone={e.action === "saltado" ? "info" : e.action === "error" ? "bad" : "ok"}>{e.action}</Pill>
          <span className="text-muted-foreground">· {e.origin}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">{e.calls} llamadas · {e.ms} ms</span>
        </div>
        <p className="mt-0.5 text-muted-foreground">
          {e.reason}{" · "}
          {e.levels.map((l) => `${LEVEL_LABEL[l.level] ?? l.level}: ${l.error ? `error (${l.error})` : `${l.rows ?? 0} filas`}`).join(" · ")}
        </p>
      </li>
    );
  }
  const hasSamples = !!e.samples && (e.samples.added.length + e.samples.updated.length + e.samples.removed.length > 0);
  return (
    <li className="rounded border px-2 py-1.5 text-xs">
      <button type="button" className="flex w-full flex-wrap items-center gap-1.5 text-left" onClick={() => setOpen((o) => !o)} disabled={!hasSamples && !e.error}>
        {hasSamples || e.error ? (open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />) : <span className="w-3" />}
        {head}
        <Pill tone="muted">estructura</Pill>
        <b>{LEVEL_LABEL[e.level]}</b>
        <Pill tone={e.mode === "error" ? "bad" : e.mode === "completa" ? "warn" : "ok"}>{e.mode}</Pill>
        <span className="text-muted-foreground">· {e.origin}</span>
        <span className="ml-auto text-muted-foreground tabular-nums">{e.calls} llamadas · {e.ms} ms</span>
      </button>
      <p className="mt-0.5 pl-[18px] text-muted-foreground">
        Por qué: {e.reason}
        {e.since && <> · cambios desde {clock(e.since)} ({ago(e.since, now)})</>}
      </p>
      {e.mode !== "error" && (
        <p className="pl-[18px]">
          {e.fetched && (
            <span className="text-muted-foreground">
              Traído: {e.fetched.cambiados} cambiados · {e.fetched.vivos} vivos · {e.fetched.hijos} hijos{e.parents ? ` (de ${e.parents} padres que cambiaron de estado)` : ""} · {e.fetched.revisados} revisados por id{" → "}
            </span>
          )}
          <span className="text-emerald-600 dark:text-emerald-400">+{e.added}</span>{" "}
          <span className="text-amber-600 dark:text-amber-400">~{e.updated}</span>{" "}
          <span className="text-red-600 dark:text-red-400">−{e.removed}</span>{" "}
          <span className="text-muted-foreground">= {e.unchanged} sin cambios · {e.total} en la copia</span>
        </p>
      )}
      {open && e.error && <div className="mt-1 pl-[18px]"><ErrorDetails info={e.error} /></div>}
      {open && hasSamples && (
        <div className="mt-1 grid gap-2 pl-[18px] sm:grid-cols-3">
          {([["Nuevos", e.samples!.added], ["Cambiados", e.samples!.updated], ["Quitados (archivados/borrados)", e.samples!.removed]] as const).map(([t, list]) => (
            <div key={t}>
              <p className="font-medium">{t} ({list.length}{list.length >= 12 ? "+" : ""})</p>
              <ul className="space-y-0.5">
                {list.map((r) => (
                  <li key={r.id} className="truncate text-muted-foreground" title={r.id}>
                    {r.name}{r.from || r.to ? <> · <span className="font-mono text-[10px]">{r.from ?? ""}{r.from && r.to ? " → " : ""}{r.to ?? ""}</span></> : null}
                  </li>
                ))}
                {list.length === 0 && <li className="text-muted-foreground">—</li>}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}
