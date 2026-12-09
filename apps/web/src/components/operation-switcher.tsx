"use client";

import { useEffect, useState } from "react";
import { Building, Pencil, Plus, Settings2, Trash2, Check, X } from "lucide-react";
import { toast } from "sonner";
import {
  Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastApiError } from "@/components/error-details";

interface Op { id: string; name: string; slug: string }

export function OperationSwitcher() {
  const [ops, setOps] = useState<Op[]>([]);
  const [active, setActive] = useState<string>("");
  const [canManage, setCanManage] = useState(false);
  const [selectOpen, setSelectOpen] = useState(false);
  const [dialog, setDialog] = useState<null | "add" | "manage">(null);

  function load() {
    return fetch("/api/operations")
      .then((r) => (r.ok ? r.json() : { operations: [] }))
      .then((j) => { setOps(j.operations ?? []); setActive(j.active ?? ""); setCanManage(!!j.canManage); })
      .catch(() => {});
  }

  useEffect(() => { load(); }, []);

  if (ops.length === 0) return null;

  async function change(id: string) {
    if (!id || id === active) return;
    await fetch("/api/operations/active", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operationId: id }),
    }).catch(() => {});
    // Recargar para traer los datos de la nueva operación en toda la app.
    window.location.reload();
  }

  function openDialog(kind: "add" | "manage") {
    setSelectOpen(false);
    setDialog(kind);
  }

  const dialogs = canManage && (
    <OperationsDialog
      key={dialog ?? "cerrado"}
      mode={dialog}
      ops={ops}
      active={active}
      onClose={() => setDialog(null)}
      onChanged={load}
    />
  );

  // Con una sola operación y sin permisos de gestión: solo la etiqueta.
  if (ops.length === 1 && !canManage) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-medium">
        <Building className="h-4 w-4 text-muted-foreground" />
        {ops[0].name}
      </span>
    );
  }

  return (
    <>
      <Select open={selectOpen} onOpenChange={setSelectOpen} value={active} onValueChange={(v) => v && change(v as string)}>
        <SelectTrigger className="h-8 text-xs w-48 gap-1">
          <Building className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <SelectValue>{ops.find((o) => o.id === active)?.name ?? "Operación"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {ops.map((o) => <SelectItem key={o.id} value={o.id} className="text-xs">{o.name}</SelectItem>)}
          {canManage && (
            <>
              <SelectSeparator />
              <MenuAction icon={Plus} label="Agregar operación" onClick={() => openDialog("add")} />
              <MenuAction icon={Settings2} label="Editar operaciones" onClick={() => openDialog("manage")} />
            </>
          )}
        </SelectContent>
      </Select>
      {dialogs}
    </>
  );
}

function MenuAction({ icon: Icon, label, onClick }: { icon: typeof Plus; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground outline-none focus-visible:bg-accent"
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function OperationsDialog({
  mode, ops, active, onClose, onChanged,
}: {
  mode: null | "add" | "manage";
  ops: Op[];
  active: string;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    try {
      const r = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) { toastApiError(j, "No se pudo guardar"); return null; }
      await onChanged();
      return j;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const name = newName.trim();
    if (!name) return;
    if (await call("/api/operations", "POST", { name })) {
      toast.success(`Operación «${name}» creada`);
      setNewName("");
      if (mode === "add") onClose();
    }
  }

  async function rename(id: string) {
    const name = editName.trim();
    if (!name) return;
    if (await call(`/api/operations/${id}`, "PATCH", { name })) {
      toast.success("Operación renombrada");
      setEditingId(null);
    }
  }

  async function remove(op: Op) {
    if (!window.confirm(`¿Eliminar la operación «${op.name}»? Dejará de aparecer en el selector y en las sincronizaciones. Sus datos se conservan.`)) return;
    if (await call(`/api/operations/${op.id}`, "DELETE")) {
      toast.success(`Operación «${op.name}» eliminada`);
      if (op.id === active) window.location.reload();
    }
  }

  const addForm = (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <Input
        autoFocus={mode === "add"}
        placeholder="Nombre de la operación"
        value={newName}
        maxLength={80}
        onChange={(e) => setNewName(e.target.value)}
      />
      <Button type="submit" disabled={busy || !newName.trim()}>
        <Plus /> Agregar
      </Button>
    </form>
  );

  return (
    <Dialog open={mode !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === "add" ? "Agregar operación" : "Editar operaciones"}</DialogTitle>
          <DialogDescription>
            {mode === "add"
              ? "Crea una operación nueva. Después podrás asignarle usuarios en Administración."
              : "Renombra, elimina o agrega operaciones."}
          </DialogDescription>
        </DialogHeader>

        {mode === "manage" && (
          <ul className="flex flex-col gap-1">
            {ops.map((op) => (
              <li key={op.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted/50">
                {editingId === op.id ? (
                  <form className="flex flex-1 gap-1" onSubmit={(e) => { e.preventDefault(); rename(op.id); }}>
                    <Input autoFocus value={editName} maxLength={80} onChange={(e) => setEditName(e.target.value)} className="h-7" />
                    <Button type="submit" size="icon-sm" variant="ghost" disabled={busy || !editName.trim()} aria-label="Guardar">
                      <Check />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" onClick={() => setEditingId(null)} aria-label="Cancelar">
                      <X />
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className="flex-1 truncate text-sm">
                      {op.name}
                      {op.id === active && <span className="ml-2 text-xs text-muted-foreground">(activa)</span>}
                    </span>
                    <Button
                      size="icon-sm" variant="ghost" aria-label={`Editar ${op.name}`} disabled={busy}
                      onClick={() => { setEditingId(op.id); setEditName(op.name); }}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm" variant="ghost" aria-label={`Eliminar ${op.name}`}
                      disabled={busy || ops.length <= 1}
                      className="text-destructive hover:text-destructive"
                      onClick={() => remove(op)}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        {addForm}
      </DialogContent>
    </Dialog>
  );
}
