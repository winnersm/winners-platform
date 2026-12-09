"use client";

import { Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CuentaMeta } from "../api";
import type { Reciente } from "./tipos";

/** Los últimos clonados, para repetirlos con un clic. */
export function Recientes({
  recientes,
  cuentas,
  onRepetir,
}: {
  recientes: Reciente[];
  /** Para poner nombre a las cuentas de destino. */
  cuentas: CuentaMeta[];
  onRepetir: (r: Reciente) => void;
}) {
  if (!recientes.length) return null;
  const nombreCuenta = (id: string) => cuentas.find((c) => c.id === id)?.nombre ?? id;

  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Repeat className="h-4 w-4" /> Repetir un clonado reciente
      </h2>
      <div className="divide-y">
        {recientes.slice(0, 5).map((r) => (
          <div key={r.id} className="flex items-center gap-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate">
                {r.nombre_origen || r.campana}
                <span className="text-muted-foreground"> → </span>
                {r.destinos.length === 1 ? nombreCuenta(r.destinos[0].cuenta) : `${r.destinos.length} cuentas`}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {new Date(r.creado).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}
                {r.nombre_campana && ` · ${r.nombre_campana}`}
                {r.simulacion && " · simulación"}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => onRepetir(r)}>
              <Repeat className="mr-1 h-3.5 w-3.5" /> Repetir
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}
