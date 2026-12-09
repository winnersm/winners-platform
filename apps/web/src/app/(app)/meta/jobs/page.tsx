import { canScope } from "@winners/auth";
import { requireScope } from "@/lib/guards";
import JobsView from "./view";

export default async function Page() {
  const user = await requireScope("META", "jobs");
  // Las clonaciones van por el motor del clonador: solo las ve quien puede clonar.
  const clonaciones = canScope(user, "CLONER", "clonar")
    ? { puedeEscribir: canScope(user, "CLONER", "clonar", "WRITE") }
    : null;
  return <JobsView clonaciones={clonaciones} />;
}
