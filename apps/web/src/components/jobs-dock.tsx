"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Briefcase, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { Cola } from "@/app/(app)/cloner/cola";
import { listarTrabajos } from "@/app/(app)/cloner/api";
import { playJobDone } from "@/lib/job-sound";
import { Button } from "@/components/ui/button";
import { JobList, JobTabs, type Job } from "@/components/job-list";
import { groupJobs, splitByTab, tabCounts, type JobTab } from "@/lib/job-groups";
import { JOBS_DOCK_EVENTS, type JobsDockSeccion } from "@/lib/jobs-dock-events";

// Panel flotante de Trabajos, disponible en toda la plataforma. No bloquea la
// pantalla: se puede seguir trabajando con él abierto.
//  - Cerrado solo pide contadores (?summary=1), porque corre en todas las páginas.
//  - Abierto pide la lista completa.
//  - La pestaña Clonaciones muestra la cola del clonador, que va por otro motor;
//    solo pregunta por ella mientras está a la vista.
const POLL_OPEN_MS = 4_000;
const POLL_ACTIVE_MS = 8_000;
const POLL_IDLE_MS = 60_000;
const SEEN_KEY = "jobs_seen_at";
const DAY_MS = 24 * 3600 * 1000;

const isActive = (j: Job) => j.status === "pending" || j.status === "processing";
const isFailed = (j: Job) => j.status === "failed";

export function JobsDock({
  meta,
  clonaciones,
}: {
  /** Puede ver los trabajos de Meta. */
  meta: boolean;
  /** null si no tiene acceso al clonador. */
  clonaciones: { puedeEscribir: boolean } | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [seccion, setSeccion] = useState<JobsDockSeccion>(meta ? "meta" : "clonaciones");
  // Sube cuando alguien avisa de un cambio, para que la cola se refresque ya.
  const [versionCola, setVersionCola] = useState(0);
  const conClonaciones = clonaciones !== null;
  const conClonacionesRef = useRef(conClonaciones);
  const [tab, setTab] = useState<JobTab>("active");
  const [summary, setSummary] = useState({ active: 0, failed: 0, lastFailedAt: null as string | null });
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [nowTs, setNowTs] = useState(0);
  const openRef = useRef(open);
  const activeRef = useRef(0);
  const wakeRef = useRef<() => void>(() => { });
  // Lo último completado que ya se conoce. null = aún no se ha mirado: lo que ya
  // estaba terminado al cargar la página no suena.
  const lastCompletedRef = useRef<string | null>(null);
  const clonesDoneRef = useRef<Set<string> | null>(null);
  const clonesActiveRef = useRef(0);
  // Clonaciones en cola o en curso: cuentan en el botón aunque el panel esté cerrado.
  const [clonesActive, setClonesActive] = useState(0);

  // Un trabajo de Meta completado desde la última consulta → sonido.
  const noteCompleted = useCallback((at: string | null) => {
    const prev = lastCompletedRef.current;
    lastCompletedRef.current = at ?? prev ?? "";
    if (prev !== null && at && at > prev) playJobDone();
  }, []);

  // Igual con las clonaciones, que van por otro motor.
  const refreshClones = useCallback(async () => {
    try {
      const lista = await listarTrabajos();
      clonesActiveRef.current = lista.filter(t => t.estado === "en cola" || t.estado === "en curso").length;
      setClonesActive(clonesActiveRef.current);
      const done = new Set(lista.filter(t => t.estado === "terminado").map(t => t.id));
      const prev = clonesDoneRef.current;
      clonesDoneRef.current = done;
      if (prev && [...done].some(id => !prev.has(id))) playJobDone();
    } catch { /* se reintenta en la siguiente consulta */ }
  }, []);

  const refresh = useCallback(async () => {
    if (conClonacionesRef.current) void refreshClones();
    if (!meta) return;
    try {
      if (openRef.current) {
        const res = await fetch("/api/jobs");
        if (!res.ok) { setError(true); return; }
        const json = await res.json();
        const list = (json.jobs ?? []) as Job[];
        const now = Date.now();
        const failed = list.filter(j => isFailed(j) && now - new Date(j.updatedAt).getTime() < DAY_MS);
        const active = list.filter(isActive).length;
        activeRef.current = active;
        setJobs(list);
        setNowTs(now);
        setError(false);
        setSummary(s => ({ active, failed: failed.length, lastFailedAt: failed[0]?.updatedAt ?? s.lastFailedAt }));
        const completed = list.filter(j => j.status === "completed").map(j => String(j.updatedAt)).sort();
        noteCompleted(completed.at(-1) ?? null);
      } else {
        const res = await fetch("/api/jobs?summary=1");
        if (!res.ok) return;
        const json = await res.json();
        activeRef.current = json.active ?? 0;
        setSummary({ active: json.active ?? 0, failed: json.failed ?? 0, lastFailedAt: json.lastFailedAt ?? null });
        noteCompleted(json.lastCompletedAt ?? null);
      }
    } catch {
      if (openRef.current) setError(true);
    }
  }, [meta, noteCompleted, refreshClones]);

  // Consulta periódica; más lenta si no pasa nada y en pausa si la pestaña no se ve.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState === "visible") await refresh();
      if (stopped) return;
      timer = setTimeout(tick, openRef.current ? POLL_OPEN_MS : activeRef.current + clonesActiveRef.current > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    };
    wakeRef.current = () => { clearTimeout(timer); void tick(); };
    timer = setTimeout(tick, 0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [refresh]);

  useEffect(() => {
    openRef.current = open;
    if (open) wakeRef.current();
  }, [open]);

  useEffect(() => {
    const show = (e: Event) => {
      const pedida = (e as CustomEvent<JobsDockSeccion | undefined>).detail;
      if (pedida === "meta" && meta) setSeccion("meta");
      if (pedida === "clonaciones" && conClonaciones) setSeccion("clonaciones");
      setOpen(true);
    };
    const changed = () => { wakeRef.current(); setVersionCola(v => v + 1); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const load = () => { try { setSeenAt(localStorage.getItem(SEEN_KEY)); } catch { /* sin almacenamiento */ } };
    window.addEventListener(JOBS_DOCK_EVENTS.OPEN, show);
    window.addEventListener(JOBS_DOCK_EVENTS.CHANGED, changed);
    window.addEventListener("keydown", esc);
    const t = setTimeout(load, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener(JOBS_DOCK_EVENTS.OPEN, show);
      window.removeEventListener(JOBS_DOCK_EVENTS.CHANGED, changed);
      window.removeEventListener("keydown", esc);
    };
  }, [meta, conClonaciones]);

  function toggle() {
    if (!open) {
      // Al abrir: la pestaña útil (errores nuevos antes que nada) y errores vistos.
      const nowIso = new Date().toISOString();
      setTab(hasNewErrors ? "failed" : "active");
      // Abre donde está lo que pide atención: errores de Meta, si no lo que esté
      // en marcha (si solo hay clonaciones, en Clonaciones).
      if (hasNewErrors) setSeccion("meta");
      else if (clonaciones && clonesActive > 0 && summary.active === 0) setSeccion("clonaciones");
      else if (meta && summary.active > 0) setSeccion("meta");
      setSeenAt(nowIso);
      try { localStorage.setItem(SEEN_KEY, nowIso); } catch { /* sin almacenamiento */ }
    }
    setOpen(o => !o);
  }

  async function manualRefresh() {
    setRefreshing(true);
    setVersionCola(v => v + 1);
    await refresh();
    setRefreshing(false);
  }

  const totalActive = summary.active + clonesActive;
  const hasNewErrors = summary.failed > 0 && !!summary.lastFailedAt && (!seenAt || summary.lastFailedAt > seenAt);

  // La página de Trabajos ya muestra todo esto.
  if (pathname === "/meta/jobs") return null;

  const recent = (j: Job) => nowTs - new Date(j.updatedAt).getTime() < DAY_MS;
  const list = jobs ?? [];
  const running = list.filter(j => j.status === "processing").length;
  const queued = list.filter(j => j.status === "pending").length;
  const doneToday = list.filter(j => j.status === "completed" && recent(j)).length;
  const failedToday = list.filter(j => isFailed(j) && recent(j)).length;

  const tabs = splitByTab(groupJobs(list), nowTs);

  return (
    <>
      {open && (
        <section
          aria-label="Trabajos"
          className="fixed z-40 bottom-16 right-2 left-2 sm:left-auto sm:right-4 sm:w-[580px] max-h-[75vh] flex flex-col rounded-xl border bg-card shadow-2xl"
        >
          <header className="flex items-center gap-2 border-b px-3 py-2">
            <Briefcase className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Trabajos</h2>
            <div className="ml-auto flex items-center gap-0.5">
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={manualRefresh} title="Actualizar">
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              </Button>
              <Link href="/meta/jobs" className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground" title="Abrir página completa">
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setOpen(false)} title="Cerrar (Esc)">
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </header>

          {meta && clonaciones && (
            <div className="flex gap-1 border-b px-3 py-1.5" role="tablist" aria-label="Tipo de trabajo">
              {([["meta", "Meta"], ["clonaciones", "Clonaciones"]] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={seccion === k}
                  onClick={() => setSeccion(k)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    seccion === k ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                  {k === "meta" && summary.active > 0 && ` (${summary.active})`}
                  {k === "clonaciones" && clonesActive > 0 && ` (${clonesActive})`}
                </button>
              ))}
            </div>
          )}

          {seccion === "clonaciones" && clonaciones ? (
            <>
              <div className="flex items-center justify-end border-b px-3 py-1.5">
                <Link href="/cloner/historial" className="text-xs text-primary hover:underline">Ver historial</Link>
              </div>
              <div className="flex-1 overflow-y-auto bg-muted/20 p-2">
                <Cola version={versionCola} puedeEscribir={clonaciones.puedeEscribir} />
              </div>
            </>
          ) : (
          <>
          {/* Resumen rápido */}
          <div className="grid grid-cols-4 divide-x border-b text-center">
            <Stat label="En curso" value={running} className="text-info" />
            <Stat label="En cola" value={queued} />
            <Stat label="Listos 24 h" value={doneToday} className="text-success" />
            <Stat label="Con error 24 h" value={failedToday} className={failedToday > 0 ? "text-danger" : ""} />
          </div>

          <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
            <JobTabs tab={tab} onChange={setTab} counts={tabCounts(tabs)} withHistory={false} />
            <Link href="/meta/jobs" className="text-xs text-primary hover:underline">Ver historial</Link>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto bg-muted/20 p-2">
            {error && <p className="px-2 py-1 text-xs text-destructive">No se pudo actualizar. Se reintenta solo.</p>}
            {!jobs && !error && (
              <p className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando…
              </p>
            )}
            {jobs && <JobList groups={tabs[tab].slice(0, 30)} tab={tab} now={nowTs} onChanged={refresh} compact />}
          </div>
          </>
          )}
        </section>
      )}

      <button
        type="button" onClick={toggle} aria-expanded={open}
        title="Trabajos"
        className={`fixed bottom-4 right-4 z-40 inline-flex h-10 items-center gap-2 rounded-full border bg-card px-3 text-xs font-medium shadow-lg transition-colors hover:bg-muted ${hasNewErrors ? "border-danger/40" : ""}`}
      >
        {totalActive > 0
          ? <Loader2 className="h-4 w-4 animate-spin text-info" />
          : <Briefcase className="h-4 w-4 text-muted-foreground" />}
        {totalActive > 0 && <span>{totalActive} activo{totalActive > 1 ? "s" : ""}</span>}
        {hasNewErrors && (
          <span className="inline-flex items-center gap-1 text-danger">
            <span className="h-2 w-2 rounded-full bg-danger" /> {summary.failed} con error
          </span>
        )}
        {totalActive === 0 && !hasNewErrors && <span className="text-muted-foreground">Trabajos</span>}
      </button>
    </>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: number; className?: string }) {
  return (
    <div className="px-2 py-2">
      <p className={`text-base font-semibold tabular-nums ${className}`}>{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}
