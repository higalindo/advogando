import Link from "next/link";
import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth";
import { AdminNav } from "./nav";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin | Advogando" }, robots: { index: false, follow: false } };

const NAV: [string, string][] = [
  ["/admin", "Visão geral"], ["/admin/escritorios", "Escritórios"], ["/admin/usuarios", "Usuários"], ["/admin/assinaturas", "Assinaturas"],
  ["/admin/ia", "Consumo de IA"], ["/admin/djen", "Captura DJEN"], ["/admin/atividade", "Atividade"], ["/admin/leads", "Leads e chat"], ["/admin/suporte", "Suporte"], ["/admin/configuracoes", "Configurações"],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePlatformAdmin();
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-ink text-sheet">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-4 pb-2">
          <Link href="/admin" className="flex items-baseline gap-2 rounded-sm focus-visible:outline-sheet">
            <span className="font-display text-xl font-semibold">Advogando</span>
            <span className="text-overline text-sheet/70">Admin</span>
          </Link>
          <span className="ml-auto truncate text-small text-sheet/75">{user.email}</span>
          <Link href="/app/hoje" className="inline-flex items-center gap-1 rounded-sm text-ui text-sheet underline-offset-4 hover:underline focus-visible:outline-sheet">
            Ir para o app<ArrowUpRight className="size-4" aria-hidden />
          </Link>
        </div>
        <AdminNav items={NAV} />
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8">{children}</main>
    </div>
  );
}
