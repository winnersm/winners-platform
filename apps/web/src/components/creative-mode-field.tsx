"use client";

import { Label } from "@/components/ui/label";

export type CreativeMode = "keep" | "samePost" | "newPost";

const OPTIONS: Array<{ value: CreativeMode; title: string; hint: string }> = [
  {
    value: "keep",
    title: "Mantener creativo y publicación",
    hint: "Los anuncios copiados usan el mismo creative ID y el mismo post ID (conservan la prueba social).",
  },
  {
    value: "samePost",
    title: "Creativo nuevo, misma publicación",
    hint: "Cada anuncio de cada copia lleva su propio creative ID, pero sobre la misma publicación: el post ID y la prueba social se conservan.",
  },
  {
    value: "newPost",
    title: "Creativo y publicación nuevos",
    hint: "Cada anuncio de cada copia lleva su propio creative ID y una publicación nueva con el mismo contenido: cambia también el post ID.",
  },
];

/** Elección al duplicar: reutilizar el creativo original o crear uno nuevo (con o sin publicación nueva) por copia. */
export function CreativeModeField({ value, onChange }: { value: CreativeMode; onChange: (v: CreativeMode) => void }) {
  return (
    <div className="space-y-1.5">
      <Label>Creative ID y post ID</Label>
      <div role="radiogroup" aria-label="Creative ID y post ID" className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm ${
              value === o.value ? "border-primary bg-primary/5" : "hover:bg-muted/50"
            }`}
          >
            <input
              type="radio" name="creative-mode" value={o.value} className="mt-1 h-3.5 w-3.5"
              checked={value === o.value} onChange={() => onChange(o.value)}
            />
            <span className="space-y-0.5">
              <span className="block font-medium">{o.title}</span>
              <span className="block text-[11px] text-muted-foreground">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {value === "samePost" && (
        <p className="text-[11px] text-muted-foreground">
          Los creativos dinámicos (varias variantes de texto o medios) no pueden reutilizar la publicación: en esos se
          crea una nueva. Crear cada creativo suma una llamada a Meta por anuncio.
        </p>
      )}
      {value === "newPost" && (
        <p className="text-[11px] text-muted-foreground">
          Las publicaciones nuevas empiezan sin reacciones ni comentarios. Si el anuncio original usa una publicación ya
          existente, se rehace a partir de ella (texto, enlace, imagen o video, carrusel y botón); si su formato no se
          puede rehacer, ese anuncio queda como incidencia. Crear cada creativo suma una llamada a Meta por anuncio.
        </p>
      )}
    </div>
  );
}
