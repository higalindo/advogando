import type { Metadata } from "next";
import { SupportInbox, type InboxParams } from "../inbox";

export const metadata: Metadata = { title: "Conversa com o suporte" };

/** Endereço direto de uma conversa (avisos e links antigos): a mesma caixa, com a conversa aberta à direita. */
export default async function Chamado({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<InboxParams> }) {
  const { id } = await params;
  return <SupportInbox sp={await searchParams} conversaId={id} />;
}
