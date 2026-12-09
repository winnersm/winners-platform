import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@winners/db";
import { z } from "zod";
import { isOwner, uniqueOperationSlug } from "@/lib/operation";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

async function ownerSession() {
  const session = await auth();
  if (!session?.user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  if (!(await isOwner(session.user))) {
    return { error: NextResponse.json({ error: "Solo el dueño puede gestionar operaciones" }, { status: 403 }) };
  }
  return { session };
}

// Renombra una operación. Solo el dueño.
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { session, error } = await ownerSession();
  if (error) return error;
  const { id } = await params;

  const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nombre requerido" }, { status: 400 });

  const current = await prisma.operation.findFirst({ where: { id, active: true }, select: { name: true } });
  if (!current) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });

  const operation = await prisma.operation.update({
    where: { id },
    data: { name: parsed.data.name, slug: await uniqueOperationSlug(parsed.data.name, id) },
    select: { id: true, name: true, slug: true },
  });
  await audit({
    userId: session.user.id ?? null, module: "ADMIN", action: "operation.rename",
    entityType: "Operation", entityId: id, payload: { from: current.name, to: operation.name },
  });
  return NextResponse.json({ operation });
}

// "Elimina" una operación: la archiva (active = false). Sus datos se conservan,
// pero deja de aparecer en el selector y en las sincronizaciones programadas.
// No se permite eliminar la última operación activa.
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const { session, error } = await ownerSession();
  if (error) return error;
  const { id } = await params;

  const current = await prisma.operation.findFirst({ where: { id, active: true }, select: { name: true } });
  if (!current) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });

  const activas = await prisma.operation.count({ where: { active: true } });
  if (activas <= 1) {
    return NextResponse.json({ error: "No se puede eliminar la única operación" }, { status: 400 });
  }

  await prisma.operation.update({ where: { id }, data: { active: false } });
  await audit({
    userId: session.user.id ?? null, module: "ADMIN", action: "operation.archive",
    entityType: "Operation", entityId: id, payload: { name: current.name },
  });
  return NextResponse.json({ ok: true });
}
