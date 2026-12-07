import Link from "@/components/link";
import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth";
import { Logo } from "@/components/logo";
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
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur supports-[backdrop-filter]:bg-canvas/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 pb-3">
          <span className="flex items-center gap-3">
            <Logo href="/admin" size="sm" />
            <span className="rounded-full border border-line bg-sheet px-2.5 py-0.5 text-overline text-ink-2 shadow-sheet">Admin</span>
          </span>
          <span className="ml-auto truncate font-mono text-[0.75rem] text-muted max-sm:hidden">{user.email}</span>
          <Link href="/app/hoje" className="btn-ghost px-3 py-1.5 text-small max-sm:ml-auto">
            Ir para o app<ArrowUpRight className="size-4" strokeWidth={1.5} aria-hidden />
          </Link>
        </div>
        <AdminNav items={NAV} />
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:py-10">{children}</main>
    </div>
  );
}
