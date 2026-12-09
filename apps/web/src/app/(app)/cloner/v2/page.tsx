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
        description="Elige campaña y destinos y clona: a cada destino se le asigna sola una página libre de la sección Fanpages. Lo demás es opcional. Todo se crea en PAUSED."
      />
      <ClonerV2View puedeEscribir={puedeEscribir} />
    </div>
  );
}
