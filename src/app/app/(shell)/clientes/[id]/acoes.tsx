"use client";
import { useEffect, useState } from "react";
import { useRouter } from "@/lib/nav-painel";
import { Download, Merge, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Carimbo } from "@/components/app/bits";
import { Modal } from "../_components/modal";
import { MenuSuspenso, type ItemMenu } from "../_components/menu";
import { ClientForm, type ClientInitial } from "./editor";
import { JuntarClientes } from "./juntar";

/**
 * Ações do cabeçalho da ficha: "Editar contato" (janela com o formulário completo) e o menu "Mais ações do cliente"
 * (juntar com outro cadastro, exportar os dados do titular, excluir). `editar=1` na URL abre a edição.
 */
export function AcoesCliente({ id, nome, initial, vigiarNome, podeEditar, podeJuntar, podeExportar, podeExcluir, abrirEdicao = false, semEditarHref }: {
  id: string; nome: string; initial: ClientInitial; vigiarNome: boolean | null;
  podeEditar: boolean; podeJuntar: boolean; podeExportar: boolean; podeExcluir: boolean; abrirEdicao?: boolean;
  /** URL da ficha sem o ?editar=1 (para a janela não reabrir ao atualizar). */
  semEditarHref?: string;
}) {
  const router = useRouter();
  const [editar, setEditar] = useState(abrirEdicao && podeEditar);
  const [juntar, setJuntar] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => { if (abrirEdicao && podeEditar) setEditar(true); }, [abrirEdicao, podeEditar]);
  const fecharEdicao = () => {
    setEditar(false);
    if (abrirEdicao && semEditarHref) router.replace(semEditarHref, { scroll: false });
  };
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [aviso]);

  const itens: ItemMenu[] = [];
  if (podeJuntar) itens.push({ key: "juntar", label: "Juntar com outro cliente…", icon: <Merge size={15} aria-hidden />, onSelect: () => setJuntar(true) });
  if (podeExportar) itens.push({ key: "exportar", label: "Exportar dados do titular", icon: <Download size={15} aria-hidden />, onSelect: () => { window.location.href = `/app/clientes/${id}/exportar-titular`; } });
  if (podeExcluir) itens.push({ key: "excluir", label: "Excluir cliente…", danger: true, icon: <Trash2 size={15} aria-hidden />, onSelect: () => router.push(`/app/clientes/${id}?aba=privacidade#excluir`) });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {podeEditar && (
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" aria-haspopup="dialog" onClick={() => setEditar(true)}>
          <Pencil size={15} aria-hidden />Editar contato
        </button>
      )}
      {itens.length > 0 && (
        <MenuSuspenso label="Mais ações do cliente" trigger={<MoreHorizontal size={18} aria-hidden />} className="btn-ghost px-3" items={itens} />
      )}
      {aviso && <span role="status" className="basis-full text-right"><Carimbo>{aviso}</Carimbo></span>}

      <Modal open={editar} onClose={fecharEdicao} title="Editar contato" sub="Com telefone e e-mail completos, dá para avisar o cliente pelo canal que ele prefere." wide>
        {({ fechar, fecharJa }) => (
          <ClientForm id={id} initial={initial} vigiarNome={vigiarNome} submitLabel="Salvar contato" onCancel={fechar}
            onSaved={() => { fecharJa(); setAviso("Contato salvo."); }} />
        )}
      </Modal>
      <Modal open={juntar} onClose={() => setJuntar(false)} title="Juntar com outro cliente" sub={`Escolha o cadastro repetido. Ele é absorvido por ${nome} e sai da lista.`}>
        {({ fechar, fecharJa }) => (
          <JuntarClientes id={id} nome={nome} onCancel={fechar} onDone={(msg) => { fecharJa(); setAviso(msg); }} />
        )}
      </Modal>
    </div>
  );
}
