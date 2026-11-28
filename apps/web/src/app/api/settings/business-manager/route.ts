import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@winners/db";
import { encrypt, decrypt } from "@/lib/crypto";
import { verifyToken, invalidateAccountsCache } from "@/lib/meta-api";
import { requireActiveOperationId, getActiveOperationId } from "@/lib/operation";
import { z } from "zod";
import { assertGrant, ForbiddenError } from "@/lib/guards";
import { metaFetch } from "@/lib/meta-calls";

const META_API_BASE = "https://graph.facebook.com/v21.0";

const createSchema = z.object({
  name: z.string().trim().min(1),
  bmIdMeta: z.string().trim().min(1),
  token: z.string().trim().min(1),
  // ID real del System User (Configuración del negocio). Vacío: se trae de Meta.
  systemUserBmId: z.string().trim().regex(/^\d*$/, "El ID del System User solo lleva dígitos").optional(),
});

// Editar: nombre, token y/o ID real del System User. Sin token se conserva el actual.
const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  token: z.string().trim().min(1).optional(),
  // "" lo borra; un número lo fija a mano.
  systemUserBmId: z.string().trim().regex(/^\d*$/, "El ID del System User solo lleva dígitos").optional(),
  // true: buscarlo en /{bm}/system_users con el token guardado (o el nuevo).
  fetchSystemUserBmId: z.boolean().optional(),
});

async function fetchSystemUser(token: string): Promise<{ id: string; name: string } | null> {
  try {
    const res = await metaFetch(`${META_API_BASE}/me?fields=id,name&access_token=${encodeURIComponent(token)}`);
    const json = await res.json() as { id?: string; name?: string; error?: unknown };
    if (!json.id) return null;
    return { id: json.id, name: json.name ?? json.id };
  } catch {
    return null;
  }
}

/**
 * ID real del System User dentro del BM. /me con un token de System User da un
 * ID distinto del que muestra Configuración del negocio; el real sale de
 * /{bm}/system_users. Se cruza por ID (por si coinciden) y si no por nombre,
 * y solo se acepta si el nombre es único en el BM.
 */
async function fetchSystemUserBmId(
  token: string, bmIdMeta: string, me: { id: string; name: string },
): Promise<{ id: string } | { error: string }> {
  try {
    const res = await metaFetch(
      `${META_API_BASE}/${encodeURIComponent(bmIdMeta)}/system_users?fields=id,name&limit=200&access_token=${encodeURIComponent(token)}`,
    );
    const json = await res.json() as { data?: { id: string; name?: string }[]; error?: { message?: string } };
    if (!json.data) return { error: json.error?.message ?? "Meta no devolvió los System Users del BM" };
    const byId = json.data.find((u) => u.id === me.id);
    if (byId) return { id: byId.id };
    const norm = (v: string) => v.trim().toLowerCase();
    const byName = json.data.filter((u) => norm(u.name ?? "") === norm(me.name));
    if (byName.length === 1) return { id: byName[0].id };
    if (byName.length > 1) {
      return { error: `Hay ${byName.length} System Users llamados «${me.name}» en el BM: escribe el ID a mano` };
    }
    return { error: `No se encontró «${me.name}» entre los System Users del BM: escribe el ID a mano` };
  } catch {
    return { error: "No se pudieron consultar los System Users del BM" };
  }
}

/** Verifica el token contra el BM y devuelve su System User, o un mensaje de error. */
async function checkToken(token: string, bmIdMeta: string) {
  const { valid, name: bmName } = await verifyToken(token, bmIdMeta);
  if (!valid) return { error: "Token inválido o sin acceso a ese BM ID" } as const;
  const systemUser = await fetchSystemUser(token);
  if (!systemUser) return { error: "No se pudo obtener el System User del token" } as const;
  return { bmName, systemUser } as const;
}

export async function GET(req: NextRequest) {
  // Configurar tokens es administración: se exige permiso de administración
  // sobre Meta, no el rol ADMIN del modelo de roles antiguo.
  let actor;
  try {
    actor = await assertGrant("META", "ADMIN");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    throw e;
  }
  const op = (await getActiveOperationId()) ?? undefined;
  // ?trash=1 devuelve la papelera; por defecto solo los vigentes.
  const trash = new URL(req.url).searchParams.get("trash") === "1";
  const bms = await prisma.businessManager.findMany({
    where: { ...(op ? { operationId: op } : {}), deletedAt: trash ? { not: null } : null },
    orderBy: trash ? { deletedAt: "desc" } : { createdAt: "asc" },
    select: {
      id: true, name: true, bmIdMeta: true, systemUserId: true, systemUserBmId: true, status: true, tokenLast4: true,
      createdAt: true, updatedAt: true,
      deletedAt: true, deletedByName: true, deletedReason: true,
    },
  });
  return NextResponse.json(bms);
}

export async function POST(req: NextRequest) {
  // Configurar tokens es administración: se exige permiso de administración
  // sobre Meta, no el rol ADMIN del modelo de roles antiguo.
  let actor;
  try {
    actor = await assertGrant("META", "ADMIN");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    throw e;
  }

  const body = await req.json();
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos", details: parsed.error.flatten() }, { status: 400 });
  }

  const { name, bmIdMeta, token, systemUserBmId: manualSuBmId } = parsed.data;
  const op = await requireActiveOperationId();
  const check = await checkToken(token, bmIdMeta);
  if ("error" in check) return NextResponse.json({ error: check.error }, { status: 400 });
  const { bmName, systemUser } = check;

  const encryptedToken = encrypt(token);
  const tokenLast4 = token.slice(-4);
  const displayName = name || `${bmName ?? bmIdMeta} · ${systemUser.name}`;
  // A mano manda; si no, se intenta traer de Meta (sin bloquear el alta si falla).
  let systemUserBmId: string | null = manualSuBmId || null;
  let systemUserBmIdWarning: string | undefined;
  if (!systemUserBmId) {
    const r = await fetchSystemUserBmId(token, bmIdMeta, systemUser);
    if ("id" in r) systemUserBmId = r.id;
    else systemUserBmIdWarning = r.error;
  }

  // systemUserId es único: si el token ya estaba registrado, se reutiliza esa
  // fila. Antes el upsert la actualizaba sin sacarla de la papelera, así que el
  // BM «se guardaba» pero no aparecía en la lista.
  const existing = await prisma.businessManager.findUnique({ where: { systemUserId: systemUser.id } });
  if (existing && existing.operationId && existing.operationId !== op) {
    const other = await prisma.operation.findUnique({ where: { id: existing.operationId }, select: { name: true } });
    return NextResponse.json({
      error: `Este token ya está registrado en la operación «${other?.name ?? existing.operationId}»`,
    }, { status: 409 });
  }
  if (existing && !existing.deletedAt) {
    return NextResponse.json({
      error: `Este token ya está registrado como «${existing.name}». Usa «Editar» para cambiarlo.`,
    }, { status: 409 });
  }

  const bm = existing
    ? await prisma.businessManager.update({
        where: { id: existing.id },
        data: {
          name: displayName, bmIdMeta, encryptedToken, tokenLast4, status: "active", operationId: op,
          systemUserBmId,
          deletedAt: null, deletedById: null, deletedByName: null, deletedReason: null,
        },
      })
    : await prisma.businessManager.create({
        data: { name: displayName, bmIdMeta, systemUserId: systemUser.id, systemUserBmId, encryptedToken, tokenLast4, status: "active", operationId: op },
      });

  // Sin argumento: la clave real es meta:accounts:{op}:{bm}, el patrón por bm no casa.
  await invalidateAccountsCache();

  await prisma.auditLog.create({
    data: {
      module: "META",
      userId: actor.id,
      action: existing ? "BM_RESTORED" : "BM_CONFIGURED",
      entityType: "BusinessManager",
      entityId: bm.id,
      payload: { name: bm.name, bmIdMeta, systemUserId: systemUser.id, systemUserBmId },
    },
  });

  return NextResponse.json({
    id: bm.id, name: bm.name, status: bm.status, restored: !!existing,
    systemUserBmId, systemUserBmIdWarning,
  });
}

// Editar nombre y/o token sin tener que borrar y volver a crear el BM.
export async function PUT(req: NextRequest) {
  let actor;
  try {
    actor = await assertGrant("META", "ADMIN");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    throw e;
  }

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID requerido" }, { status: 400 });

  const parsed = updateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos inválidos", details: parsed.error.flatten() }, { status: 400 });
  }
  const { name, token, systemUserBmId: manualSuBmId, fetchSystemUserBmId: wantFetch } = parsed.data;
  if (!name && !token && manualSuBmId === undefined && !wantFetch) return NextResponse.json({ error: "Nada que actualizar" }, { status: 400 });

  const op = (await getActiveOperationId()) ?? undefined;
  const bm = await prisma.businessManager.findFirst({
    where: { id, deletedAt: null, ...(op ? { operationId: op } : {}) },
  });
  if (!bm) return NextResponse.json({ error: "Business Manager no encontrado" }, { status: 404 });

  const data: {
    name?: string; encryptedToken?: string; tokenLast4?: string; systemUserId?: string; status?: string;
    systemUserBmId?: string | null;
  } = {};
  if (name) data.name = name;
  if (manualSuBmId !== undefined) data.systemUserBmId = manualSuBmId || null;
  // Token con el que se pedirá el ID real a Meta (el nuevo, o el guardado).
  let tokenForFetch: string | undefined;
  let meForFetch: { id: string; name: string } | null = null;

  if (token) {
    const check = await checkToken(token, bm.bmIdMeta);
    if ("error" in check) return NextResponse.json({ error: check.error }, { status: 400 });
    // El token puede ser de otro System User; no puede pisar a otro BM registrado.
    if (check.systemUser.id !== bm.systemUserId) {
      const other = await prisma.businessManager.findUnique({ where: { systemUserId: check.systemUser.id } });
      if (other) {
        return NextResponse.json({
          error: `Ese token ya está registrado como «${other.name}»${other.deletedAt ? " (en la papelera)" : ""}`,
        }, { status: 409 });
      }
      data.systemUserId = check.systemUser.id;
      // Otro System User: el ID real anterior ya no vale.
      if (manualSuBmId === undefined) data.systemUserBmId = null;
    }
    tokenForFetch = token;
    meForFetch = check.systemUser;
    data.encryptedToken = encrypt(token);
    data.tokenLast4 = token.slice(-4);
    data.status = "active";
  }

  // Traerlo de Meta si se pidió, o si el token es de otro System User (o aún no
  // había ID real) y no se dio a mano.
  let systemUserBmIdWarning: string | undefined;
  const shouldFetch = manualSuBmId === undefined
    && (wantFetch || (!!token && (data.systemUserBmId === null || !bm.systemUserBmId)));
  if (shouldFetch) {
    if (!tokenForFetch) {
      tokenForFetch = decrypt(bm.encryptedToken);
      meForFetch = await fetchSystemUser(tokenForFetch);
    }
    if (!meForFetch) {
      systemUserBmIdWarning = "No se pudo leer el System User del token guardado";
    } else {
      const r = await fetchSystemUserBmId(tokenForFetch, bm.bmIdMeta, meForFetch);
      if ("id" in r) data.systemUserBmId = r.id;
      else systemUserBmIdWarning = r.error;
    }
    // Si lo único pedido era traerlo y no se pudo, es un error, no un aviso.
    if (wantFetch && systemUserBmIdWarning && !name && !token) {
      return NextResponse.json({ error: systemUserBmIdWarning }, { status: 400 });
    }
  }

  const updated = await prisma.businessManager.update({ where: { id }, data });
  if (token) await invalidateAccountsCache();

  await prisma.auditLog.create({
    data: {
      module: "META", userId: actor.id, action: "BM_UPDATED",
      entityType: "BusinessManager", entityId: updated.id,
      payload: {
        name: updated.name, tokenChanged: !!token,
        ...(data.systemUserBmId !== undefined
          ? { systemUserBmId: data.systemUserBmId, previousSystemUserBmId: bm.systemUserBmId }
          : {}),
        ...(data.systemUserId ? { systemUserId: data.systemUserId, previousSystemUserId: bm.systemUserId } : {}),
      },
    },
  });

  return NextResponse.json({
    id: updated.id, name: updated.name, status: updated.status,
    systemUserBmId: updated.systemUserBmId, systemUserBmIdWarning,
  });
}

export async function DELETE(req: NextRequest) {
  // Configurar tokens es administración: se exige permiso de administración
  // sobre Meta, no el rol ADMIN del modelo de roles antiguo.
  let actor;
  try {
    actor = await assertGrant("META", "ADMIN");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    throw e;
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID requerido" }, { status: 400 });

  // El motivo es obligatorio: una papelera sin el porqué no sirve de nada.
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  const reason = (body.reason ?? "").trim();
  if (reason.length < 3) {
    return NextResponse.json({ error: "Indica el motivo de la eliminación" }, { status: 400 });
  }

  const bm = await prisma.businessManager.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      deletedById: actor.id,
      deletedByName: actor.name ?? actor.email,
      deletedReason: reason,
    },
  });

  await prisma.auditLog.create({
    data: {
      module: "META", userId: actor.id, action: "BM_DELETED",
      entityType: "BusinessManager", entityId: bm.id,
      payload: { name: bm.name, reason },
    },
  });

  return NextResponse.json({ ok: true });
}

// Restaurar desde la papelera.
export async function PATCH(req: NextRequest) {
  let actor;
  try {
    actor = await assertGrant("META", "ADMIN");
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
    }
    throw e;
  }

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "ID requerido" }, { status: 400 });

  const bm = await prisma.businessManager.update({
    where: { id },
    data: { deletedAt: null, deletedById: null, deletedByName: null, deletedReason: null },
  });

  await prisma.auditLog.create({
    data: {
      module: "META", userId: actor.id, action: "BM_RESTORED",
      entityType: "BusinessManager", entityId: bm.id,
      payload: { name: bm.name },
    },
  });

  return NextResponse.json({ ok: true });
}
