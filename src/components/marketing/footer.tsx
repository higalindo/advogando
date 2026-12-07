import { noApp } from "@/lib/dominio";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { SITE, legalIdentity } from "@/lib/site";
import { LANDINGS } from "@/lib/landings";
import { PreferenciasCookies } from "@/components/tracking";

const linkCls = "rounded-sm text-ink-2 decoration-brand transition-colors duration-200 hover:text-ink hover:underline underline-offset-4";

export function MarketingFooter() {
  return (
    <footer className="mt-28 border-t border-line bg-canvas">
      <div className="revela-grupo mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:grid-cols-3 lg:grid-cols-5">
        <div className="space-y-4 sm:col-span-3 lg:col-span-2">
          <Logo />
          <p className="max-w-xs font-serif text-[1.0625rem] leading-[1.5rem] italic text-brand-700">{SITE.tagline}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href={noApp("/comecar")} className="btn-primary">Testar 7 dias grátis</Link>
            <Link href={noApp("/entrar")} className="btn-ghost">Entrar</Link>
          </div>
        </div>
        <nav aria-label="Produto">
          <p className="overline-rule mb-4 text-overline text-muted">Produto</p>
          <ul className="space-y-2.5 text-small">
            {LANDINGS.map((l) => <li key={l.slug}><Link className={linkCls} href={`/${l.slug}`}>{l.navLabel}</Link></li>)}
            <li><Link className={linkCls} href="/demonstracao">Demonstração sem cadastro</Link></li>
            <li><Link className={linkCls} href="/extensao">Extensão para o Chrome</Link></li>
            <li><Link className={linkCls} href="/planos">Planos e preços</Link></li>
            <li><Link className={linkCls} href="/seguranca">Segurança e LGPD</Link></li>
          </ul>
        </nav>
        <nav aria-label="Conteúdo grátis">
          <p className="overline-rule mb-4 text-overline text-muted">Conteúdo grátis</p>
          <ul className="space-y-2.5 text-small">
            <li><Link className={linkCls} href="/calculadora-de-prazo-processual">Calculadora de prazo</Link></li>
            <li><Link className={linkCls} href="/blog">Blog e guias</Link></li>
            {/* Categorias e autor: rotas estáticas de src/app/(marketing)/blog (slugs das categorias dos posts em content/blog). */}
            <li><Link className={linkCls} href="/blog/categoria/djen">Guias sobre o DJEN</Link></li>
            <li><Link className={linkCls} href="/blog/categoria/prazos">Guias sobre prazos</Link></li>
            <li><Link className={linkCls} href="/blog/categoria/gestao">Gestão do escritório</Link></li>
            <li><Link className={linkCls} href="/blog/autor/equipe-advogando">Equipe {SITE.name}</Link></li>
            <li><Link className={linkCls} href="/perguntas-frequentes">Perguntas frequentes</Link></li>
          </ul>
        </nav>
        <nav aria-label="Institucional">
          <p className="overline-rule mb-4 text-overline text-muted">Institucional</p>
          <ul className="space-y-2.5 text-small">
            <li><Link className={linkCls} href="/termos">Termos de uso</Link></li>
            <li><Link className={linkCls} href="/privacidade">Política de privacidade</Link></li>
            <li><PreferenciasCookies className={`${linkCls} cursor-pointer text-left`} /></li>
            <li><a className={`${linkCls} break-all`} href={`mailto:${SITE.email}`}>{SITE.email}</a></li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto max-w-6xl space-y-1 px-4 pb-24 pt-6 text-caption text-muted sm:pb-6">
          <p>
            O {SITE.name} é um software de apoio à gestão de escritórios de advocacia e não presta serviço jurídico.
          </p>
          <p>
            © {new Date().getFullYear()} {legalIdentity()}. Pagamentos processados pela Stripe · Cancele quando quiser, sem multa.
          </p>
        </div>
      </div>
    </footer>
  );
}
