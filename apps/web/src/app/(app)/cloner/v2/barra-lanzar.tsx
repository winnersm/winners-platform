"use client";

import { FlaskConical, Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LIMITE_DIARIO } from "../api";
import type { Prevision } from "../prevision";

/**
 * Resumen y botones, siempre a la vista al pie: en la v1 estaban a ocho
 * pantallas de scroll del principio.
 */
export function BarraLanzar({
  prevision,
  pendiente,
  activo,
  encolando,
  onLanzar,
}: {
  prevision: Prevision | null;
  /** Qué falta, si no hay previsión todavía. */
  pendiente: string;
  activo: boolean;
  encolando: boolean;
  onLanzar: (dryRun: boolean) => void;
}) {
  return (
    <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-3 shadow-sm backdrop-blur">
      <div className="min-w-0 flex-1 text-sm">
        {prevision ? (
          <p className={prevision.diario > LIMITE_DIARIO ? "text-amber-700" : ""}>
            <strong>{prevision.destinos}</strong> campaña(s) · <strong>{prevision.adsets}</strong>{" "}
            adset(s) · <strong>{prevision.ads}</strong> anuncio(s)
            {prevision.faltaPresupuesto
              ? " · falta el presupuesto de cada adset"
              : prevision.diario > 0
                ? ` · ${prevision.diario.toFixed(2)}/día si lo activas todo`
                : ""}
            <span className="text-muted-foreground"> · todo en PAUSED</span>
          </p>
        ) : (
          <p className="text-muted-foreground">{pendiente}</p>
        )}
      </div>
      <Button variant="outline" disabled={!activo || encolando} onClick={() => onLanzar(true)}>
        <FlaskConical className="mr-1.5 h-4 w-4" /> Simular
      </Button>
      <Button disabled={!activo || encolando} onClick={() => onLanzar(false)}>
        {encolando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}
        Clonar
      </Button>
    </div>
  );
}
