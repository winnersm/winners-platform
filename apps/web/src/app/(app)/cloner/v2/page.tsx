import { canScope } from "@winners/auth";
import { requireScope } from "@/lib/guards";
import { PageHeader } from "@/components/page-header";
import { ClonerV2View } from "./view";

export const dynamic = "force-dynamic";

export default async function ClonerV2Page() {
  const user = await requireScope("CLONER", "clonar");
  const puedeEscribir = canScope(user, "CLONER", "clonar", "WRITE");

  return (
    <div>
      <PageHeader
        title="Clonado exprés"
        description="Elige campaña y destinos y clona: cada destino recibe sola una página libre. Cuentas y campañas de todos los BMs salen de la copia guardada; sincroniza cuando necesites lo último de Meta. Todo se crea en PAUSED."
      />
      <ClonerV2View puedeEscribir={puedeEscribir} />
    </div>
  );
}
