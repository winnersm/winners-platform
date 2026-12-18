import { AlertTriangle } from "lucide-react";
import type { AdDetalle } from "./api";

/** Avisa, antes de clonar, de los anuncios que el motor no va a poder copiar. */
export function AvisoNoCopiables({ ads }: { ads: AdDetalle[] }) {
  const malos = ads.filter((a) => a.no_copiable);
  if (!malos.length) return null;

  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <p className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {malos.length === ads.length
          ? "Ningún anuncio de esta campaña se puede copiar"
          : `${malos.length} de ${ads.length} anuncio(s) no se pueden copiar`}
      </p>
      <ul className="mt-1 max-h-40 list-inside list-disc space-y-0.5 overflow-auto text-xs">
        {malos.map((a) => (
          <li key={a.id} className="break-words">
            <strong>{a.nombre}</strong>: {a.no_copiable}
          </li>
        ))}
      </ul>
    </div>
  );
}
