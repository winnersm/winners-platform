"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Ban, CheckCircle2, ChevronDown, ChevronRight, Clock, CopyPlus, ExternalLink, Loader2, Save, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorDetails } from "@/components/error-details";
import { COLUMNS, ProgressBar, TONE, type ExtraRow } from "@/components/job-list";
import { timeAgo, type JobTab, type JobTone } from "@/lib/job-groups";
import { cancelarTrabajo, type EstadoTrabajo, type ResultadoDestino, type TrabajoEnCola } from "@/app/(app)/cloner/api";
import { fechaMotor, horaColombia, leerProgreso } from "@/app/(app)/cloner/progreso-clonacion";

/**
 * Una clonación dentro de la lista de Trabajos, al lado de los trabajos de
 * Meta y con sus mismas columnas. Lo que antes era una consola con todo el
 * registro ahora se resume: qué hace, cuánto lleva y qué ha fallado. El
 * registro completo sigue a mano, plegado.
 */
export function ClonacionEntry({
  t, detalle, now, compact, puedeEscribir, onAbrir, onCambio, onGuardarPlantilla,
}: {
  t: TrabajoEnCola;
  detalle: EstadoTrabajo | undefined;
  now: number;
  compact: boolean;
  puedeEscribir: boolean;
  onAbrir: (id: string, abierto: boolean) => void;
  onCambio: () => void;
  onGuardarPlantilla?: (campanaId: string, alias: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [parando, setParando] = useState(false);

  const viva = t.estado === "en cola" || t.estado === "en curso";
  const enCurso = t.estado === "en curso";
  const prog = detalle ? leerProgreso(detalle.lineas, t.cuentas.length) : null;
  const resultados = detalle?.resultados ?? [];
  const fallos = resultados.flatMap(r => [...(r.error ? [`${r.cuenta}: ${r.error}`] : []), ...(r.fallos ?? [])]);
  // Al terminar, el motor resume los fallos por cuenta: se usan esos (más los
  // errores generales) en vez de las líneas sueltas, que dicen lo mismo.
  const errores = dedupe(
    !viva && fallos.length
      ? [...fallos, ...(prog?.errores ?? []).filter(e => e.startsWith("ERROR:"))]
      : prog?.errores ?? [],
  );
  const conIncidencias = t.estado === "terminado" && (errores.length > 0 || resultados.some(r => r.error));

  const estado = estadoDe(t.estado, conIncidencias, !!prog?.esperando);
  const creado = fechaMotor(t.creado);
  const terminado = fechaMotor(t.terminado);
  const titulo = t.nombre_campana || (t.plantilla ? "Desde plantilla" : t.campana) || "Clonación";
  const cuenta = t.cuentas.length === 1 ? t.cuentas[0].replace("act_", "") : `${t.cuentas.length} cuentas`;

  const adsCreados = resultados.reduce((n, r) => n + (r.creados?.ads ?? 0), 0);
  const resultado = enCurso && prog?.ads
    ? `${prog.ads.hechos}/${prog.ads.total} anuncios`
    : !viva && resultados.length
      ? `${adsCreados} anuncio${adsCreados === 1 ? "" : "s"}`
      : "";

  function alternar() {
    const nuevo = !abierto;
    setAbierto(nuevo);
    onAbrir(t.id, nuevo);
  }

  async function parar(e: React.MouseEvent) {
    e.stopPropagation();
    const pregunta = enCurso
      ? "¿Parar esta clonación? Se para al terminar la cuenta en curso. Lo ya creado en Meta se queda."
      : "¿Quitarla de la cola? Todavía no ha empezado: no se habrá creado nada.";
    if (!confirm(pregunta)) return;
    setParando(true);
    try {
      const r = await cancelarTrabajo(t.id);
      toast.success(r === "parando" ? "Se parará al terminar la cuenta en curso" : r === "cancelado" ? "Quitada de la cola" : "Ya había terminado");
      onCambio();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo cancelar");
    } finally {
      setParando(false);
    }
  }

  // Barra: anuncios de todas las cuentas (las terminadas cuentan enteras).
  const barra = prog?.ads
    ? (() => {
        const porCuenta = prog.ads.total;
        const total = porCuenta * prog.cuenta.total;
        const hechos = porCuenta * (prog.cuenta.actual - 1) + prog.ads.hechos;
        return { total, counts: { completed: hechos, failed: 0, cancelled: 0, processing: Math.min(1, total - hechos) } };
      })()
    : null;

  const nota = viva || errores.length > 0;

  return (
    <div className={compact ? "rounded-md border bg-card" : "border-b last:border-b-0"}>
      <div
        role="button" tabIndex={0} aria-expanded={abierto}
        onClick={alternar}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alternar(); } }}
        className={`cursor-pointer transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none ${compact ? "px-3 py-2" : "px-4 py-2.5"}`}
      >
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${compact ? "" : `lg:grid lg:gap-x-3 ${COLUMNS}`}`}>
          <span className={`inline-flex w-fit items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${TONE[estado.tono]}`}>
            {estado.girando && <Loader2 className="h-3 w-3 animate-spin" />}
            {estado.texto}
          </span>

          <span className={`flex min-w-0 items-center gap-1.5 w-full order-first ${compact ? "" : "lg:order-none lg:w-auto"}`}>
            <CopyPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="shrink-0 text-xs text-muted-foreground">Clonación</span>
            <span className="text-xs text-muted-foreground" aria-hidden>·</span>
            <span className="truncate text-sm font-medium" title={titulo}>{titulo}</span>
            {t.dry_run && <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">simulación</span>}
          </span>

          <span className="text-sm font-medium tabular-nums">{resultado}</span>
          <span className="truncate font-mono text-xs text-muted-foreground" title={t.cuentas.join(", ")}>{cuenta}</span>
          <span className="truncate text-xs text-muted-foreground">{t.autor}</span>
          <span className="text-xs text-muted-foreground" title={horaColombia(creado, true)}>
            {creado ? timeAgo(creado.toISOString(), now) : ""}
          </span>
          {abierto
            ? <ChevronDown className={`ml-auto h-4 w-4 text-muted-foreground ${compact ? "" : "lg:ml-0"}`} aria-hidden />
            : <ChevronRight className={`ml-auto h-4 w-4 text-muted-foreground ${compact ? "" : "lg:ml-0"}`} aria-hidden />}
        </div>

        {nota && (
          <div className={`mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${compact ? "" : "lg:pl-[116px]"}`}>
            {enCurso && barra && <ProgressBar counts={barra.counts} total={barra.total} />}
            {enCurso && prog && (
              <span className={`text-xs ${prog.esperando ? "text-warning" : "text-muted-foreground"}`}>
                {prog.cuenta.total > 1 && `Cuenta ${prog.cuenta.actual} de ${prog.cuenta.total} · `}
                {prog.fase}
              </span>
            )}
            {enCurso && !prog && <span className="text-xs text-muted-foreground">Trabajando…</span>}
            {t.estado === "en cola" && <span className="text-xs text-muted-foreground">Esperando turno: las clonaciones van de una en una</span>}
            {t.parando && <span className="text-xs text-warning">Parando al terminar la cuenta en curso…</span>}
            {errores.length > 0 && (
              <span className="text-xs text-danger">{errores.length} error{errores.length > 1 ? "es" : ""}</span>
            )}
            {viva && puedeEscribir && !t.parando && (
              <Button variant="ghost" size="sm" className="ml-auto h-7 px-2 text-danger hover:bg-danger-soft hover:text-danger" onClick={parar} disabled={parando}>
                {parando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                <span className="ml-1 text-xs">{enCurso ? "Parar" : "Quitar"}</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {abierto && (
        <div className="space-y-3 border-t bg-muted/30 p-3">
          {!detalle && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando…
            </p>
          )}

          {detalle && t.estado === "error" && (
            <ErrorDetails info={null} fallback={detalle.fallo || t.error || "La clonación falló"} />
          )}

          {detalle && (
            <ul className="space-y-1.5">
              {t.cuentas.map((c, i) => (
                <FilaCuenta
                  key={c}
                  cuenta={c}
                  r={resultados.find(r => r.cuenta === c)}
                  enCurso={enCurso && prog?.cuenta.id === c}
                  fase={prog?.fase}
                  pendiente={viva && (prog ? i >= prog.cuenta.actual : true)}
                  simulacion={t.dry_run}
                  onGuardarPlantilla={onGuardarPlantilla}
                />
              ))}
            </ul>
          )}

          {errores.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-danger">Errores</p>
              <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border border-danger/30 bg-danger-soft/40 p-2 font-mono text-[11px] text-danger">
                {errores.map((e, i) => <p key={i} className="break-words">{e}</p>)}
              </div>
            </div>
          )}

          {prog && prog.avisos.length > 0 && (
            <div className="space-y-0.5">
              {prog.avisos.map((a, i) => (
                <p key={i} className="flex items-start gap-1 text-[11px] text-warning">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {a}
                </p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <span>
              Lanzada {horaColombia(creado, true)}
              {terminado ? ` · terminó ${horaColombia(terminado)}` : ""}
            </span>
            {detalle && detalle.lineas.length > 0 && <RegistroCompleto lineas={detalle.lineas} />}
            <span className="ml-auto font-mono">ID: {t.id}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function FilaCuenta({
  cuenta, r, enCurso, fase, pendiente, simulacion, onGuardarPlantilla,
}: {
  cuenta: string;
  r: ResultadoDestino | undefined;
  enCurso: boolean;
  fase: string | undefined;
  pendiente: boolean;
  simulacion: boolean;
  onGuardarPlantilla?: (campanaId: string, alias: string) => void;
}) {
  const id = cuenta.replace("act_", "");
  let icono = <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
  let texto: React.ReactNode = <span className="text-muted-foreground">Pendiente</span>;

  if (r?.error) {
    icono = <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />;
    texto = <span className="text-danger">No se pudo clonar</span>;
  } else if (r) {
    icono = <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />;
    texto = (
      <span>
        {simulacion ? "Simulada" : "Campaña creada"}: {r.creados?.adsets ?? 0} adset{r.creados?.adsets === 1 ? "" : "s"} y{" "}
        {r.creados?.ads ?? 0} anuncio{r.creados?.ads === 1 ? "" : "s"}{simulacion ? "" : ", en PAUSED"}
      </span>
    );
  } else if (enCurso) {
    icono = <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-info" />;
    texto = <span className="text-muted-foreground">{fase ?? "Trabajando…"}</span>;
  } else if (!pendiente) {
    texto = <span className="text-muted-foreground">Sin resultado</span>;
  }

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-card px-2.5 py-1.5 text-xs">
      {icono}
      <span className="font-mono text-muted-foreground">{id}</span>
      {texto}
      {r?.campana_destino && !simulacion && (
        <a
          href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${id}&selected_campaign_ids=${r.campana_destino}`}
          target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-primary hover:underline"
        >
          <ExternalLink className="h-3 w-3" /> Ads Manager
        </a>
      )}
      {r?.campana_destino && onGuardarPlantilla && (
        <button
          type="button"
          onClick={() => onGuardarPlantilla(r.campana_destino!, r.alias ?? "")}
          className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
        >
          <Save className="h-3 w-3" /> Guardar como plantilla
        </button>
      )}
    </li>
  );
}

function RegistroCompleto({ lineas }: { lineas: string[] }) {
  const [ver, setVer] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setVer(v => !v)} className="text-primary hover:underline">
        {ver ? "Ocultar registro técnico" : "Ver registro técnico"}
      </button>
      {ver && (
        <pre className="order-last max-h-64 w-full overflow-auto whitespace-pre-wrap break-words rounded-md border bg-card p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {lineas.join("\n")}
        </pre>
      )}
    </>
  );
}

function estadoDe(estado: string, conIncidencias: boolean, esperando: boolean): { texto: string; tono: JobTone; girando?: boolean } {
  if (estado === "en curso") return esperando ? { texto: "Esperando a Meta", tono: "warning", girando: true } : { texto: "Clonando", tono: "info", girando: true };
  if (estado === "en cola") return { texto: "En cola", tono: "muted" };
  if (estado === "terminado") return conIncidencias ? { texto: "Con incidencias", tono: "warning" } : { texto: "Clonada", tono: "success" };
  if (estado === "cancelado") return { texto: "Cancelada", tono: "muted" };
  return { texto: "Falló", tono: "danger" };
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs.map(x => x.trim()).filter(Boolean))];
}

// ─── Reparto en las pestañas de Trabajos ─────────────────────────────────────

const VENTANA_ERRORES_MS = 7 * 24 * 3600 * 1000;

/** Mismo criterio que los trabajos de Meta: activos, fallidos de la última semana e historial. */
export function clonacionesPorPestana(lista: TrabajoEnCola[], now: number): Record<JobTab, TrabajoEnCola[]> {
  const viva = (t: TrabajoEnCola) => t.estado === "en cola" || t.estado === "en curso";
  const reciente = (t: TrabajoEnCola) => now - (fechaMotor(t.terminado ?? t.creado)?.getTime() ?? 0) < VENTANA_ERRORES_MS;
  return {
    active: lista.filter(viva),
    failed: lista.filter(t => t.estado === "error" && reciente(t)),
    history: lista.filter(t => !viva(t)),
  };
}

export function filasClonacion(
  lista: TrabajoEnCola[],
  props: Omit<React.ComponentProps<typeof ClonacionEntry>, "t" | "detalle"> & { detalles: Record<string, EstadoTrabajo> },
): ExtraRow[] {
  const { detalles, ...resto } = props;
  return lista.map(t => ({
    key: `clon-${t.id}`,
    at: fechaMotor(t.creado)?.getTime() ?? 0,
    node: <ClonacionEntry key={`clon-${t.id}`} t={t} detalle={detalles[t.id]} {...resto} />,
  }));
}
