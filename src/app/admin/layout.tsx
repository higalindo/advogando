import Link from "next/link";
import type { Metadata } from "next";
import { requirePlatformAdmin } from "@/lib/auth";

export const metadata: Metadata = { title: { default: "Admin", template: "%s · Admin | Advogando" }, robots: { index: false, follow: false } };

const NAV = [
  ["/admin", "Visão geral"], ["/admin/escritorios", "Escritórios"], ["/admin/usuarios", "Usuários"], ["/admin/assinaturas", "Assinaturas"],
  ["/admin/ia", "Consumo de IA"], ["/admin/djen", "Captura DJEN"], ["/admin/atividade", "Atividade"], ["/admin/leads", "Leads e chat"], ["/admin/suporte", "Suporte"], ["/admin/configuracoes", "Configurações"],
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requirePlatformAdmin();
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-ink text-sheet">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3">
          <Link href="/admin" className="font-display text-xl">Advogando <span className="text-sm opacity-70">admin</span></Link>
          <span className="ml-auto text-xs opacity-70">{user.email}</span>
          <Link href="/app/hoje" className="text-sm underline-offset-4 hover:underline">Ir para o app</Link>
        </div>
        <nav className="relative mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2 text-sm" aria-label="Admin">
          {NAV.map(([h, l]) => <Link key={h} href={h} className="whitespace-nowrap rounded-lg px-3 py-1.5 hover:bg-white/10">{l}</Link>)}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
