import Link from "next/link";
import { Logo } from "@/components/logo";
import { SITE, legalIdentity } from "@/lib/site";
import { LANDINGS } from "@/lib/landings";

const linkCls = "text-ink-2 hover:text-ink hover:underline underline-offset-4";

export function MarketingFooter() {
  return (
    <footer className="mt-24 border-t border-line bg-sheet">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:grid-cols-2 md:grid-cols-5">
        <div className="space-y-3 md:col-span-2">
          <Logo />
          <p className="max-w-xs text-sm text-muted">{SITE.tagline}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Link href="/comecar" className="btn-primary">Testar 7 dias grátis</Link>
            <Link href="/entrar" className="btn-ghost">Entrar</Link>
          </div>
        </div>
        <nav aria-label="Produto">
          <p className="eyebrow mb-3">Produto</p>
          <ul className="space-y-2 text-sm">
            {LANDINGS.map((l) => <li key={l.slug}><Link className={linkCls} href={`/${l.slug}`}>{l.navLabel}</Link></li>)}
            <li><Link className={linkCls} href="/planos">Planos e preços</Link></li>
            <li><Link className={linkCls} href="/seguranca">Segurança e LGPD</Link></li>
          </ul>
        </nav>
        <nav aria-label="Conteúdo grátis">
          <p className="eyebrow mb-3">Conteúdo grátis</p>
          <ul className="space-y-2 text-sm">
            <li><Link className={linkCls} href="/calculadora-de-prazo-processual">Calculadora de prazo</Link></li>
            <li><Link className={linkCls} href="/blog">Blog e guias</Link></li>
            <li><Link className={linkCls} href="/perguntas-frequentes">Perguntas frequentes</Link></li>
          </ul>
        </nav>
        <nav aria-label="Institucional">
          <p className="eyebrow mb-3">Institucional</p>
          <ul className="space-y-2 text-sm">
            <li><Link className={linkCls} href="/termos">Termos de uso</Link></li>
            <li><Link className={linkCls} href="/privacidade">Política de privacidade</Link></li>
            <li><a className={linkCls} href={`mailto:${SITE.email}`}>{SITE.email}</a></li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-line px-4 py-6 text-center text-xs leading-5 text-muted">
        <p>
          O {SITE.name} é um software de apoio à gestão de escritórios de advocacia e não presta serviço jurídico.
          Resumos e prazos sugeridos devem ser conferidos pelo advogado responsável.
        </p>
        <p className="mt-1">
          © {new Date().getFullYear()} {legalIdentity()}. Pagamentos processados pelo Pagar.me · Cancele quando quiser, sem multa.
        </p>
      </div>
    </footer>
  );
}
