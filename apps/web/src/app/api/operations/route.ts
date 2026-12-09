import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@winners/db";
import { z } from "zod";
import { allowedOperationIds, getActiveOperationId, isOwner, uniqueOperationSlug } from "@/lib/operation";
import { audit } from "@/lib/audit";

// Lista las operaciones a las que el usuario tiene acceso + la activa.
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const allowed = await allowedOperationIds(session.user);
  const operations = await prisma.operation.findMany({
    where: { id: { in: allowed } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true },
  });
  const active = await getActiveOperationId();
  return NextResponse.json({ operations, active, canManage: await isOwner(session.user) });
}

// Crea una operación nueva. Solo el dueño.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!(await isOwner(session.user))) {
    return NextResponse.json({ error: "Solo el dueño puede crear operaciones" }, { status: 403 });
  }

  const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nombre requerido" }, { status: 400 });

  const operation = await prisma.operation.create({
    data: { name: parsed.data.name, slug: await uniqueOperationSlug(parsed.data.name) },
    select: { id: true, name: true, slug: true },
  });
  await audit({
    userId: session.user.id ?? null, module: "ADMIN", action: "operation.create",
    entityType: "Operation", entityId: operation.id, payload: { name: operation.name },
  });
  return NextResponse.json({ operation });
}
