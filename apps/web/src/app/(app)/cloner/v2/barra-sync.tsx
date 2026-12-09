"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { esViejo, haceCuanto, type Catalogo } from "./catalogo";

/**
 * Aviso de que lo que se ve es una copia guardada, con cuándo se tomó y el
 * botón para sincronizar con Meta. Mientras sincroniza, enseña el avance.
 */
export function BarraSync({
  catalogo,
  recuentoPaginas,
  contandoPaginas,
  onSincronizar,
}: {
  catalogo: Catalogo | null;
  recuentoPaginas: string | null;
  contandoPaginas: boolean;
  onSincronizar: () => void;
}) {
  // Para que «hace X min» avance sin recargar.
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  if (!catalogo) {
    return <div className="h-14 animate-pulse rounded-xl border bg-muted/40" />;
  }

  const { sync, sincronizado, cuentas } = catalogo;
  const corriendo = sync.corriendo || contandoPaginas;
  const viejo = esViejo(sincronizado, ahora);
  const nunca = !sincronizado;
  const pct = sync.total ? Math.round((sync.hechas / sync.total) * 100) : 0;

  const tono = corriendo
    ? "border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100"
    : viejo
      ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
      : "border-border bg-card";

  return (
    <div className={`overflow-hidden rounded-xl border transition-colors ${tono}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        {corriendo ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
        ) : viejo ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        ) : (
          <Database className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1 text-sm">
          {corriendo ? (
            <p>
              <strong>Sincronizando con Meta…</strong>{" "}
              <span className="opacity-80">
                {sync.corriendo ? sync.avance || "Empezando" : "Contando anuncios por página"}
              </span>
              <span className="block text-xs opacity-70">
                Puedes seguir trabajando con los datos guardados mientras tanto.
              </span>
            </p>
          ) : nunca ? (
            <p>
              <strong>Aún no hay datos guardados.</strong>{" "}
              <span className="opacity-80">
                Sincroniza con Meta una vez para cargar las cuentas y campañas de todos los BMs.
              </span>
            </p>
          ) : (
            <p>
              <strong>Los datos pudieron haber cambiado.</strong>{" "}
              <span className="opacity-80">
                Copia guardada {haceCuanto(sincronizado, ahora)} · {cuentas.length} cuentas
                {recuentoPaginas && ` · anuncios por página ${haceCuanto(recuentoPaginas, ahora)}`}
              </span>
            </p>
          )}
          {!corriendo && sync.error && <p className="mt-0.5 text-xs text-destructive">{sync.error}</p>}
          {!corriendo && !sync.error && sync.fallos.length > 0 && (
            <p className="mt-0.5 text-xs opacity-80" title={sync.fallos.join("\n")}>
              {sync.fallos.length} cuenta(s) o BM(s) no se pudieron leer; se conserva lo anterior.
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant={viejo && !corriendo ? "default" : "outline"}
          onClick={onSincronizar}
          disabled={corriendo}
        >
          {corriendo ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : sincronizado && !viejo ? (
            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          )}
          Sincronizar con Meta
        </Button>
      </div>
      {sync.corriendo && (
        <div className="h-1 w-full bg-sky-100 dark:bg-sky-900/50">
          <div
            className="h-full bg-sky-500 transition-[width] duration-500"
            style={{ width: `${sync.total ? pct : 8}%` }}
          />
        </div>
      )}
    </div>
  );
}
