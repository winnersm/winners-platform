"use client";

import Link from "next/link";
import { CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { get, type TokenInfo } from "../api";
import { useDatos } from "../use-datos";

/**
 * Tokens con los que clona el clonador: los Business Managers de Ajustes de la
 * operación activa. Solo lectura — el clonador no guarda credenciales propias,
 * así no hay tokens paralelos que nadie revisa. Se gestionan en Ajustes.
 */
export function TokensView() {
  const { datos, cargando, recargar } = useDatos(
    () => get<{ tokens: TokenInfo[] }>("tokens"),
    { tokens: [] as TokenInfo[] },
  );
  const tokens = datos.tokens;

  return (
    <div className="space-y-6">
      <section className="rounded-lg border bg-card p-5 text-sm text-muted-foreground">
        Para añadir, cambiar o quitar un token, hazlo en{" "}
        <Link href="/admin/settings" className="font-medium text-foreground underline">
          Ajustes → Business Managers
        </Link>
        . El clonador usa exactamente esos.
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-medium">Business Managers disponibles</h2>
          <Button size="sm" variant="ghost" onClick={recargar} disabled={cargando}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Actualizar
          </Button>
        </div>

        {cargando && !tokens.length ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : tokens.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            No hay Business Managers en Ajustes para esta operación.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Business Manager</TableHead>
                  <TableHead>ID del BM</TableHead>
                  <TableHead>Token</TableHead>
                  <TableHead>Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.map((t) => (
                  <TableRow key={t.alias}>
                    <TableCell className="font-medium">{t.nombre}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {t.bm_id || "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {t.token_pista}
                    </TableCell>
                    <TableCell>
                      {t.valido ? (
                        <Badge variant="secondary" className="gap-1">
                          <CheckCircle2 className="h-3 w-3 text-green-600" />
                          activo
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="gap-1" title={t.error}>
                          <XCircle className="h-3 w-3" />
                          {t.error || "inactivo"}
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  );
}
