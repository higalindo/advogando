/**
 * Modelos dos e-mails transacionais enviados pelo app (via Resend, src/lib/email.ts).
 * HTML simples (tabelas, estilos inline, sem imagens externas) + versão em texto. Funções puras.
 * Redefinição de senha, troca de e-mail e convite NÃO estão aqui: saem pelo SMTP do Supabase Auth.
 */

export type EmailPronto = { subject: string; html: string; text: string };

const COR = { tinta: "#1f2933", texto: "#3e4c59", suave: "#7b8794", linha: "#e4e7eb", fundo: "#f5f7fa", marca: "#1f4d3a" };

/** Escapa texto para HTML (nomes e e-mails vêm do usuário). */
export const escaparHtml = (v: string) =>
  String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const primeiroNome = (nome?: string | null) => String(nome ?? "").replace(/\s+/g, " ").trim().split(" ")[0]?.slice(0, 40) ?? "";

function botao(href: string, rotulo: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0"><tr><td style="border-radius:8px;background:${COR.marca}">`
    + `<a href="${escaparHtml(href)}" style="display:inline-block;padding:12px 22px;font-weight:600;font-size:15px;color:#ffffff;text-decoration:none;border-radius:8px">${escaparHtml(rotulo)}</a>`
    + `</td></tr></table>`;
}

function layout(titulo: string, corpoHtml: string, rodape: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaparHtml(titulo)}</title></head>`
    + `<body style="margin:0;padding:0;background:${COR.fundo};font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${COR.texto}">`
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${COR.fundo}"><tr><td align="center" style="padding:32px 16px">`
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid ${COR.linha};border-radius:12px">`
    + `<tr><td style="padding:28px 32px 0;font-size:18px;font-weight:700;letter-spacing:-0.01em;color:${COR.marca}">Advogando</td></tr>`
    + `<tr><td style="padding:16px 32px 28px;font-size:15px;line-height:1.6">`
    + `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:${COR.tinta}">${escaparHtml(titulo)}</h1>${corpoHtml}</td></tr>`
    + `<tr><td style="padding:16px 32px 24px;border-top:1px solid ${COR.linha};font-size:12px;line-height:1.5;color:${COR.suave}">${rodape}</td></tr>`
    + `</table></td></tr></table></body></html>`;
}

const p = (t: string) => `<p style="margin:0 0 12px">${t}</p>`;
const RODAPE = "Você recebeu este e-mail porque tem uma conta no Advogando. Esta caixa não recebe respostas.";

/** (a) Boas-vindas, enviado uma vez quando o primeiro acesso termina. Com link de verificação se o e-mail ainda não foi confirmado. */
export function emailBoasVindas(d: { nome?: string | null; appUrl: string; linkVerificacao?: string | null }): EmailPronto {
  const nome = primeiroNome(d.nome);
  const ola = nome ? `Olá, ${nome}!` : "Olá!";
  const app = `${d.appUrl.replace(/\/$/, "")}/app/hoje`;
  const subject = "Boas-vindas ao Advogando";
  const verif = d.linkVerificacao
    ? p("Falta um detalhe: confirme que este e-mail é seu. É por ele que você recupera a senha e recebe os avisos importantes.")
      + botao(d.linkVerificacao, "Confirmar meu e-mail")
    : "";
  const html = layout(subject,
    p(escaparHtml(ola))
    + p("Seu escritório foi criado. A partir de agora o Advogando lê as publicações do DJEN pela sua OAB, resume cada intimação e sugere o prazo com a conta explicada. Você confere e decide.")
    + p("Próximo passo: cadastre o cartão em Escritório › Plano para liberar os 7 dias grátis (a primeira cobrança é só no 8º dia).")
    + botao(app, "Abrir o Advogando")
    + verif,
    RODAPE);
  const text = [
    ola, "",
    "Seu escritório foi criado. A partir de agora o Advogando lê as publicações do DJEN pela sua OAB, resume cada intimação e sugere o prazo com a conta explicada. Você confere e decide.",
    "", "Próximo passo: cadastre o cartão em Escritório › Plano para liberar os 7 dias grátis (a primeira cobrança é só no 8º dia).",
    "", `Abrir o Advogando: ${app}`,
    ...(d.linkVerificacao ? ["", "Falta um detalhe: confirme que este e-mail é seu:", d.linkVerificacao] : []),
    "", "—", RODAPE,
  ].join("\n");
  return { subject, html, text };
}

/** (b) "Confirme que este e-mail é seu" (não bloqueia nada; o link vale 7 dias). */
export function emailVerificacao(d: { link: string; nome?: string | null }): EmailPronto {
  const nome = primeiroNome(d.nome);
  const subject = "Confirme que este e-mail é seu";
  const intro = "Clique no botão para confirmar que este endereço é seu. É por ele que você recupera a senha e recebe os avisos de segurança.";
  const html = layout(subject,
    p(escaparHtml(nome ? `Olá, ${nome}!` : "Olá!"))
    + p(intro)
    + botao(d.link, "Confirmar meu e-mail")
    + p(`<span style="font-size:13px;color:${COR.suave}">O link vale por 7 dias. Se você NÃO criou uma conta no Advogando, abra o link e escolha “Não fui eu”: o acesso de quem usou o seu endereço é encerrado. Você também pode entrar com o Google deste e-mail ou usar “Esqueci a senha” na tela de entrar.</span>`),
    RODAPE);
  const text = [
    nome ? `Olá, ${nome}!` : "Olá!", "", intro, "", d.link, "",
    "O link vale por 7 dias. Se você NÃO criou uma conta no Advogando, abra o link e escolha \"Não fui eu\": o acesso de quem usou o seu endereço é encerrado. Você também pode entrar com o Google deste e-mail ou usar \"Esqueci a senha\" na tela de entrar.",
    "", "—", RODAPE,
  ].join("\n");
  return { subject, html, text };
}

export type MotivoAviso = "senha-redefinida-google" | "senha-redefinida-link" | "email-alterado";

/** (c) Aviso de segurança: senha descartada pelo sistema, ou e-mail de acesso alterado. */
export function emailAvisoSeguranca(d: { motivo: MotivoAviso; appUrl: string; quando: Date; novoEmail?: string | null }): EmailPronto {
  const entrar = `${d.appUrl.replace(/\/$/, "")}/entrar`;
  const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(d.quando);
  let subject: string, linhas: string[];
  if (d.motivo === "email-alterado") {
    subject = "O e-mail de acesso da sua conta foi alterado";
    linhas = [
      `Em ${quando} (horário de Brasília), o e-mail de acesso da sua conta no Advogando foi trocado${d.novoEmail ? ` para ${d.novoEmail}` : ""}.`,
      "Se foi você, não precisa fazer nada.",
      "Se não foi você, responda pelo suporte do site o quanto antes: a sua conta pode estar em uso por outra pessoa.",
    ];
  } else if (d.motivo === "senha-redefinida-link") {
    subject = "A senha da sua conta foi redefinida";
    linhas = [
      `Em ${quando} (horário de Brasília), a senha da sua conta no Advogando foi redefinida pelo link enviado a este e-mail, e as sessões abertas em outros aparelhos foram encerradas.`,
      "Se foi você, não precisa fazer nada.",
      "Se não foi você, use “Esqueci a senha” na tela de entrar para criar outra senha agora.",
    ];
  } else {
    subject = "Por segurança, a senha da sua conta foi descartada";
    linhas = [
      `Em ${quando} (horário de Brasília), alguém entrou no Advogando com a conta do Google deste e-mail. A conta já tinha uma senha (ou outra forma de entrar) criada antes, e o e-mail ainda não tinha sido confirmado.`,
      "Como o Google confirmou que o e-mail é seu, por segurança descartamos aquela senha, desligamos as outras formas de entrar que não eram deste e-mail e encerramos as sessões abertas em outros aparelhos. Assim, quem tenha criado a conta com o seu e-mail perde o acesso.",
      "Você continua entrando com o Google. Se quiser também entrar com e-mail e senha, crie uma nova senha em Senha e acesso, no menu da sua conta, ou use “Esqueci a senha” na tela de entrar.",
    ];
  }
  const html = layout(subject, linhas.map((l) => p(escaparHtml(l))).join("") + botao(entrar, "Ir para o Advogando"), RODAPE);
  const text = [...linhas.flatMap((l) => [l, ""]), `Entrar: ${entrar}`, "", "—", RODAPE].join("\n");
  return { subject, html, text };
}

/* ---------- (d) Resumo da manhã por e-mail (montado em src/lib/resumo-email.ts) ---------- */

export type ItemResumoEmail = { titulo: string; detalhe?: string | null; link: string };
export type SecaoResumoEmail = { titulo: string; itens: ItemResumoEmail[]; resto?: number; destaque?: boolean };
export type DadosResumoEmail = {
  assunto: string;
  nome?: string | null;
  /** "sexta-feira, 6 de dezembro" */
  dataExtenso: string;
  appUrl: string;
  /** Link assinado que desliga o resumo por e-mail sem login. */
  linkSair: string;
  secoes: SecaoResumoEmail[];
  /** Prazos sugeridos esperando confirmação. */
  aConfirmar: number;
};

/** (d) Resumo da manhã: prazos de hoje, amanhã e da semana, compromissos do dia e publicações novas. */
export function emailResumoManha(d: DadosResumoEmail): EmailPronto {
  const nome = primeiroNome(d.nome);
  const app = d.appUrl.replace(/\/$/, "");
  const hoje = `${app}/app/hoje`;
  const avisos = `${app}/app/notificacoes?aba=preferencias`;
  const subject = d.assunto;
  const ola = nome ? `Bom dia, ${nome}!` : "Bom dia!";
  const confirmar = d.aConfirmar > 0
    ? `${d.aConfirmar === 1 ? "1 prazo sugerido espera" : `${d.aConfirmar} prazos sugeridos esperam`} a sua confirmação.`
    : "";
  const rodape = `Você recebe este resumo porque tem uma conta no Advogando. Para escolher o que chega, abra <a href="${escaparHtml(avisos)}" style="color:${COR.suave}">Avisos › Preferências</a>. `
    + `<a href="${escaparHtml(d.linkSair)}" style="color:${COR.suave}">Deixar de receber este resumo por e-mail</a>. Esta caixa não recebe respostas.`;

  const secaoHtml = (s: SecaoResumoEmail) =>
    `<h2 style="margin:24px 0 8px;font-size:15px;line-height:1.4;color:${s.destaque ? "#b42318" : COR.tinta}">${escaparHtml(s.titulo)}</h2>`
    + `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">`
    + s.itens.map((i) => `<tr><td style="padding:8px 0;border-top:1px solid ${COR.linha}">`
      + `<a href="${escaparHtml(i.link)}" style="color:${COR.tinta};font-weight:600;text-decoration:none">${escaparHtml(i.titulo)}</a>`
      + (i.detalhe ? `<div style="margin-top:2px;font-size:13px;line-height:1.5;color:${COR.texto}">${escaparHtml(i.detalhe)}</div>` : "")
      + `</td></tr>`).join("")
    + `</table>`
    + (s.resto ? `<p style="margin:6px 0 0;font-size:13px;color:${COR.suave}">E mais ${s.resto} no app.</p>` : "");

  const html = layout(`Resumo da manhã`,
    p(`${escaparHtml(ola)} <span style="color:${COR.suave}">${escaparHtml(d.dataExtenso)}</span>`)
    + (d.secoes.length ? "" : p("Nenhum prazo seu vence nesta semana e não chegou publicação nova desde o último resumo."))
    + d.secoes.map(secaoHtml).join("")
    + (confirmar ? p(`<span style="display:block;margin-top:20px">${escaparHtml(confirmar)}</span>`) : "")
    + botao(hoje, "Abrir o Advogando"),
    rodape);

  const text = [
    `${ola} ${d.dataExtenso}`, "",
    ...(d.secoes.length ? [] : ["Nenhum prazo seu vence nesta semana e não chegou publicação nova desde o último resumo.", ""]),
    ...d.secoes.flatMap((s) => [
      s.titulo.toUpperCase(),
      ...s.itens.flatMap((i) => [`- ${i.titulo}`, ...(i.detalhe ? [`  ${i.detalhe}`] : []), `  ${i.link}`]),
      ...(s.resto ? [`  E mais ${s.resto} no app.`] : []),
      "",
    ]),
    ...(confirmar ? [confirmar, ""] : []),
    `Abrir o Advogando: ${hoje}`,
    "", "—",
    "Você recebe este resumo porque tem uma conta no Advogando.",
    `Escolher o que chega: ${avisos}`,
    `Deixar de receber este resumo por e-mail: ${d.linkSair}`,
  ].join("\n");
  return { subject, html, text };
}

/* ---------- (e) Avisos para a equipe: controle de prazos e processos parados (src/lib/controle-avisos.ts) ---------- */

export type DadosAvisoEquipe = {
  assunto: string;
  nome?: string | null;
  escritorio?: string | null;
  intro: string;
  itens: ItemResumoEmail[];
  /** Quantos itens a mais ficaram de fora da lista. */
  resto?: number;
  botao: { href: string; rotulo: string };
  appUrl: string;
  /** Por que a pessoa recebe (rodapé). */
  motivo: string;
  /** Observação curta depois da lista (ex.: "O DataJud pode atrasar alguns dias."). */
  nota?: string | null;
};

/** (e) Aviso curto para a equipe: uma lista de itens com link e um botão. Sem texto de publicação. */
export function emailAvisoEquipe(d: DadosAvisoEquipe): EmailPronto {
  const nome = primeiroNome(d.nome);
  const ola = nome ? `Olá, ${nome}!` : "Olá!";
  const avisos = `${d.appUrl.replace(/\/$/, "")}/app/escritorio?aba=preferencias`;
  const titulo = d.escritorio ? `${d.assunto} · ${d.escritorio}` : d.assunto;
  const rodape = `${escaparHtml(d.motivo)} Para escolher o que chega, abra <a href="${escaparHtml(avisos)}" style="color:${COR.suave}">Escritório › Preferências</a>. Esta caixa não recebe respostas.`;
  const lista = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">`
    + d.itens.map((i) => `<tr><td style="padding:8px 0;border-top:1px solid ${COR.linha}">`
      + `<a href="${escaparHtml(i.link)}" style="color:${COR.tinta};font-weight:600;text-decoration:none">${escaparHtml(i.titulo)}</a>`
      + (i.detalhe ? `<div style="margin-top:2px;font-size:13px;line-height:1.5;color:${COR.texto}">${escaparHtml(i.detalhe)}</div>` : "")
      + `</td></tr>`).join("")
    + `</table>`
    + (d.resto ? `<p style="margin:6px 0 0;font-size:13px;color:${COR.suave}">E mais ${d.resto} no app.</p>` : "");
  const html = layout(titulo,
    p(escaparHtml(ola)) + p(escaparHtml(d.intro)) + lista
    + (d.nota ? p(`<span style="display:block;margin-top:16px;font-size:13px;color:${COR.suave}">${escaparHtml(d.nota)}</span>`) : "")
    + botao(d.botao.href, d.botao.rotulo),
    rodape);
  const text = [
    ola, "", d.intro, "",
    ...d.itens.flatMap((i) => [`- ${i.titulo}`, ...(i.detalhe ? [`  ${i.detalhe}`] : []), `  ${i.link}`]),
    ...(d.resto ? [`  E mais ${d.resto} no app.`] : []),
    ...(d.nota ? ["", d.nota] : []),
    "", `${d.botao.rotulo}: ${d.botao.href}`,
    "", "—", d.motivo, `Escolher o que chega: ${avisos}`,
  ].join("\n");
  return { subject: titulo, html, text };
}
