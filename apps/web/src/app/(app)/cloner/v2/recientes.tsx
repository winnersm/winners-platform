"use client";

import { Repeat } from "lucide-react";
import type { Reciente } from "./tipos";

/** Los últimos clonados, para repetirlos con un clic. */
export function Recientes({
  recientes,
  nombreCuenta,
  onRepetir,
}: {
  recientes: Reciente[];
  nombreCuenta: (id: string) => string;
  onRepetir: (r: Reciente) => void;
}) {
  if (!recientes.length) return null;

  return (
    <section>
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <Repeat className="h-3.5 w-3.5" /> Repetir un clonado reciente
      </h2>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {recientes.slice(0, 8).map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onRepetir(r)}
            className="group w-64 shrink-0 rounded-lg border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-primary/50 hover:bg-accent"
          >
            <p className="truncate font-medium">{r.nombre_origen || r.campana}</p>
            <p className="truncate text-xs text-muted-foreground">
              → {r.destinos.length === 1 ? nombreCuenta(r.destinos[0].cuenta) : `${r.destinos.length} cuentas`}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {new Date(r.creado).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}
              {r.simulacion && " · simulación"}
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}
