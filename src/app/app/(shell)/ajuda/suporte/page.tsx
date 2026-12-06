import type { Metadata } from "next";
import { SupportInbox, type InboxParams } from "./inbox";

export const metadata: Metadata = { title: "Conversas com o suporte" };

/** Caixa de conversas com o suporte (dois painéis). ?conversa=<id>, ?nova=1, ?de=escritorio. */
export default async function Suporte({ searchParams }: { searchParams: Promise<InboxParams> }) {
  return <SupportInbox sp={await searchParams} />;
}
