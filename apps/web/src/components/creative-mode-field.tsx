"use client";

import { Label } from "@/components/ui/label";

export type CreativeMode = "keep" | "new";

const OPTIONS: Array<{ value: CreativeMode; title: string; hint: string }> = [
  {
    value: "keep",
    title: "Mantener el creative ID",
    hint: "Los anuncios copiados usan el mismo creativo y la misma publicación (conservan la prueba social).",
  },
  {
    value: "new",
    title: "Cambiar el creative ID",
    hint: "Cada anuncio de cada copia lleva un creativo nuevo con el mismo contenido: ninguna copia comparte creative ID.",
  },
];

/** Elección al duplicar: reutilizar el creativo original o crear uno nuevo por copia. */
export function CreativeModeField({ value, onChange }: { value: CreativeMode; onChange: (v: CreativeMode) => void }) {
  return (
    <div className="space-y-1.5">
      <Label>Creative ID</Label>
      <div role="radiogroup" aria-label="Creative ID" className="grid gap-2 sm:grid-cols-2">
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
      {value === "new" && (
        <p className="text-[11px] text-muted-foreground">
          Cada creativo nuevo genera una publicación nueva, sin reacciones ni comentarios (si el anuncio original
          usa una publicación ya existente, se conserva esa publicación). Crear cada creativo suma una llamada a Meta
          por anuncio.
        </p>
      )}
    </div>
  );
}
