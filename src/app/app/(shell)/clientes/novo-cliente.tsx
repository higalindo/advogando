"use client";
import { useEffect, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Plus } from "lucide-react";
import { Modal } from "./_components/modal";
import { ClientForm } from "./[id]/editor";

/**
 * "+ Novo cliente": abre o cadastro numa janela centralizada (também por ?novo=1, vindo do "+ Novo" ou do atalho).
 * Cancelar, X ou Esc com algo preenchido pedem confirmação antes de descartar. Ao cadastrar, abre a ficha.
 */
export function NovoCliente({ abrir = false, semNovoHref, label = "Novo cliente", className = "btn-primary inline-flex items-center gap-1.5" }: {
  abrir?: boolean;
  /** URL atual sem o ?novo=1 (para a janela não reabrir ao atualizar a página). */
  semNovoHref?: string;
  label?: string; className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(abrir);
  useEffect(() => { if (abrir) setOpen(true); }, [abrir]);

  const fechar = () => {
    setOpen(false);
    if (abrir && semNovoHref) router.replace(semNovoHref, { scroll: false });
  };

  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />{label}
      </button>
      <Modal open={open} onClose={fechar} title="Novo cliente" sub="Só o nome é obrigatório. O resto dá para completar depois, na ficha." wide>
        {({ fechar: cancelar, fecharJa }) => (
          <ClientForm submitLabel="Cadastrar cliente" onCancel={cancelar}
            onSaved={(id) => { fecharJa(); router.push(`/app/clientes/${id}`); }} />
        )}
      </Modal>
    </>
  );
}
