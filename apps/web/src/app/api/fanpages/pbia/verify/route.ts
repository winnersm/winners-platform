import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@winners/db";
import { duplicationsQueue, JOB_TYPES } from "@/lib/queue";
import { hasFanpageToken, NO_BM_TOKEN_MSG } from "@/lib/fanpages-api";
import { getActiveOperationId } from "@/lib/operation";
import { z } from "zod";

const schema = z.object({ pageIds: z.array(z.string().min(1)).max(5000).optional() });

// Encola un job que verifica el PBIA de las páginas en el servidor y lo guarda
// en la tabla. Sin `pageIds`, todas las de la operación. No depende de que la
// pestaña siga abierta.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const op = (await getActiveOperationId()) ?? undefined;
  if (!(await hasFanpageToken(op))) {
    return NextResponse.json({ error: NO_BM_TOKEN_MSG }, { status: 409 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Lista de páginas no válida" }, { status: 400 });
  const pageIds = parsed.data.pageIds;

  const dbJob = await prisma.metaJob.create({
    data: {
      type: JOB_TYPES.VERIFY_PBIA,
      status: "pending",
      input: { pageIds: pageIds ?? [], operationId: op },
      logs: [],
      createdBy: session.user.id,
    },
  });
  await duplicationsQueue.add(
    JOB_TYPES.VERIFY_PBIA,
    { jobId: dbJob.id, pageIds, operationId: op },
    { attempts: 1 },
  );

  return NextResponse.json({ jobId: dbJob.id });
}
