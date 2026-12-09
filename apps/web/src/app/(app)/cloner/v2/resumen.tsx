"use client";

import { Check, Circle, FlaskConical, Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LIMITE_DIARIO } from "../api";
import type { Prevision } from "../prevision";

export interface Requisito {
  texto: string;
  hecho: boolean;
}

/**
 * Lo que se va a crear y los botones, siempre a la vista: a la derecha en
 * pantallas anchas, al pie en las estrechas.
 */
export function Resumen({
  requisitos,
  prevision,
  activo,
  encolando,
  onLanzar,
}: {
  requisitos: Requisito[];
  prevision: Prevision | null;
  activo: boolean;
  encolando: boolean;
  onLanzar: (dryRun: boolean) => void;
}) {
  const caro = prevision && prevision.diario > LIMITE_DIARIO;

  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold">Resumen</h2>

      <ul className="mb-4 space-y-1.5 text-sm">
        {requisitos.map((r) => (
          <li key={r.texto} className={`flex items-center gap-2 ${r.hecho ? "" : "text-muted-foreground"}`}>
            {r.hecho ? (
              <Check className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <Circle className="h-4 w-4 shrink-0 opacity-50" />
            )}
            <span className="min-w-0 truncate">{r.texto}</span>
          </li>
        ))}
      </ul>

      {prevision && (
        <div className="mb-4 grid grid-cols-3 gap-2 text-center animate-in fade-in-0">
          <Cifra valor={prevision.destinos} etiqueta="campañas" />
          <Cifra valor={prevision.adsets} etiqueta="adsets" />
          <Cifra valor={prevision.ads} etiqueta="anuncios" />
          <p className={`col-span-3 text-xs ${caro ? "text-amber-700" : "text-muted-foreground"}`}>
            {prevision.faltaPresupuesto
              ? "Falta el presupuesto de cada adset."
              : prevision.diario > 0
                ? `${prevision.diario.toFixed(2)}/día si lo activas todo${caro ? ` (tu límite: ${LIMITE_DIARIO})` : ""}.`
                : ""}{" "}
            Todo se crea en PAUSED.
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          variant="outline"
          className="flex-1"
          disabled={!activo || encolando}
          onClick={() => onLanzar(true)}
          title="Prueba sin crear nada en Meta"
        >
          <FlaskConical className="mr-1.5 h-4 w-4" /> Simular
        </Button>
        <Button className="flex-1" disabled={!activo || encolando} onClick={() => onLanzar(false)}>
          {encolando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}
          Clonar
        </Button>
      </div>
    </div>
  );
}

function Cifra({ valor, etiqueta }: { valor: number; etiqueta: string }) {
  return (
    <div className="rounded-lg bg-muted/50 py-2">
      <p className="text-lg font-semibold tabular-nums">{valor}</p>
      <p className="text-[11px] text-muted-foreground">{etiqueta}</p>
    </div>
  );
}
