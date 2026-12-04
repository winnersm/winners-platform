import { requireScope } from "@/lib/guards";
import { PageHeader } from "@/components/page-header";
import { TokensView } from "./view";

export const dynamic = "force-dynamic";

export default async function TokensPage() {
  await requireScope("CLONER", "tokens");

  return (
    <div>
      <PageHeader
        title="Tokens de Meta"
        description="El clonador usa los tokens de los Business Managers configurados en Ajustes. Aquí no se añaden ni se borran."
      />
      <TokensView />
    </div>
  );
}
