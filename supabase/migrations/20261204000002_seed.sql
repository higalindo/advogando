-- Configurações iniciais (ids de rastreamento ficam vazios até o admin preencher)
insert into public.site_settings (key, value, is_public) values
  ('tracking', '{"meta_pixel_id":"","google_tag_id":"","google_ads_conversion":"","gsc_verification":""}', true),
  ('ai', '{"model_summary":"anthropic/claude-haiku-5.5","model_chat":"anthropic/claude-haiku-5.5","monthly_budget_usd":200,"chat_ai_enabled":true,"chat_max_ai_calls_per_session":6}', false),
  ('djen', '{"enabled":true,"backfill_days":30,"max_pages_per_oab":10}', false)
on conflict (key) do nothing;

-- Feriados 2026–2027.
-- Princípio CONSERVADOR: na dúvida, o dia CONTA (data fatal mais cedo nunca faz perder prazo).
-- NACIONAL = vale para todos os tribunais. JF = só Justiça Federal e tribunais superiores da União
-- (Lei 5.010/66, art. 62). Quarta de Cinzas não entra (há expediente a partir do meio-dia).
-- Feriados estaduais/municipais e portarias de cada tribunal: cadastrar no admin (escopo = sigla, ex.: TJSP).
insert into public.holidays (day, scope, name) values
  ('2026-01-01','NACIONAL','Confraternização Universal (Lei 662/1949)'),
  ('2026-02-16','NACIONAL','Carnaval (sem expediente forense)'),
  ('2026-02-17','NACIONAL','Carnaval (sem expediente forense)'),
  ('2026-04-01','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2026-04-02','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2026-04-03','NACIONAL','Sexta-feira da Paixão'),
  ('2026-04-21','NACIONAL','Tiradentes (Lei 662/1949)'),
  ('2026-05-01','NACIONAL','Dia do Trabalho (Lei 662/1949)'),
  ('2026-06-04','NACIONAL','Corpus Christi (sem expediente forense)'),
  ('2026-08-11','JF','Dia do Advogado / cursos jurídicos (Lei 5.010/66)'),
  ('2026-09-07','NACIONAL','Independência (Lei 662/1949)'),
  ('2026-10-12','NACIONAL','Nossa Senhora Aparecida (Lei 6.802/1980)'),
  ('2026-11-01','JF','Todos os Santos (Lei 5.010/66)'),
  ('2026-11-02','NACIONAL','Finados (Lei 662/1949)'),
  ('2026-11-15','NACIONAL','Proclamação da República (Lei 662/1949)'),
  ('2026-11-20','NACIONAL','Zumbi e Consciência Negra (Lei 14.759/2023)'),
  ('2026-12-08','JF','Dia da Justiça (Lei 5.010/66)'),
  ('2026-12-25','NACIONAL','Natal (Lei 662/1949)'),
  ('2027-01-01','NACIONAL','Confraternização Universal (Lei 662/1949)'),
  ('2027-02-08','NACIONAL','Carnaval (sem expediente forense)'),
  ('2027-02-09','NACIONAL','Carnaval (sem expediente forense)'),
  ('2027-03-24','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2027-03-25','JF','Semana Santa (Lei 5.010/66, art. 62)'),
  ('2027-03-26','NACIONAL','Sexta-feira da Paixão'),
  ('2027-04-21','NACIONAL','Tiradentes (Lei 662/1949)'),
  ('2027-05-01','NACIONAL','Dia do Trabalho (Lei 662/1949)'),
  ('2027-05-27','NACIONAL','Corpus Christi (sem expediente forense)'),
  ('2027-08-11','JF','Dia do Advogado / cursos jurídicos (Lei 5.010/66)'),
  ('2027-09-07','NACIONAL','Independência (Lei 662/1949)'),
  ('2027-10-12','NACIONAL','Nossa Senhora Aparecida (Lei 6.802/1980)'),
  ('2027-11-01','JF','Todos os Santos (Lei 5.010/66)'),
  ('2027-11-02','NACIONAL','Finados (Lei 662/1949)'),
  ('2027-11-15','NACIONAL','Proclamação da República (Lei 662/1949)'),
  ('2027-11-20','NACIONAL','Zumbi e Consciência Negra (Lei 14.759/2023)'),
  ('2027-12-08','JF','Dia da Justiça (Lei 5.010/66)'),
  ('2027-12-25','NACIONAL','Natal (Lei 662/1949)')
on conflict do nothing;

-- Respostas prontas do chat da landing (respondidas sem gastar IA)
insert into public.chat_faq (question, keywords, answer, cta, position) values
 ('Como funciona o teste grátis?', array['teste','gratis','grátis','trial','experimentar','testar'],
  'São 7 dias grátis, sem cartão. Você informa seus dados e sua OAB, e em poucos minutos já vê as publicações dos últimos 30 dias resumidas. No fim do teste você escolhe se quer assinar.', 'trial', 1),
 ('Quanto custa?', array['preço','preco','valor','custa','plano','planos','mensalidade','quanto'],
  'Mesa R$ 79,90/mês (1 OAB), Sala R$ 199,90/mês (até 3 OABs), Andar R$ 299,90/mês (até 5 OABs) e Sede R$ 499,90/mês (até 10 OABs, + R$ 39,90 por OAB extra). Todos com usuários ilimitados no escritório e sem fidelidade.', 'pricing', 2),
 ('De onde vêm as publicações?', array['djen','diario','diário','onde','fonte','tribunal','tribunais','publicação','publicacoes','intimação','intimacao'],
  'Buscamos direto no DJEN (Diário de Justiça Eletrônico Nacional), do CNJ, que reúne as comunicações de todos os tribunais do país. A busca é feita pelo número da sua OAB, de hora em hora nos dias úteis.', 'trial', 3),
 ('O prazo calculado é confiável?', array['prazo','calculo','cálculo','confiavel','confiável','erro','contagem'],
  'O Advogando sugere o prazo e mostra a conta passo a passo: data de disponibilização, data da publicação, início da contagem, dias úteis, feriados e suspensões considerados. Nada vira definitivo sem você conferir e confirmar.', 'trial', 4),
 ('Preciso de cartão?', array['cartao','cartão','credito','crédito','pix','pagamento','pagar','boleto'],
  'Para testar, não. Depois do teste, você assina com cartão de crédito ou Pix. Pode cancelar quando quiser, sem multa.', 'trial', 5),
 ('Posso cancelar quando quiser?', array['cancelar','cancelamento','fidelidade','multa','contrato'],
  'Sim. Não há fidelidade nem multa. Você cancela pelo próprio app em Escritório › Assinatura.', 'pricing', 6),
 ('Funciona no celular?', array['celular','app','aplicativo','android','iphone','ios','mobile'],
  'Funciona. O Advogando é um web app: abra no navegador do celular e toque em "Adicionar à tela inicial". Você recebe aviso quando sai publicação nova.', 'trial', 7),
 ('Meus dados estão seguros?', array['seguro','segurança','seguranca','lgpd','dados','privacidade','sigilo'],
  'Sim. Os dados ficam em banco com isolamento por escritório (cada escritório só enxerga o que é seu), conexões criptografadas e tratamento conforme a LGPD.', null, 8),
 ('Atende escritório com equipe?', array['equipe','escritorio','escritório','sócios','socios','colaboradores','usuarios','usuários'],
  'Sim. Você convida a equipe sem custo por usuário, distribui prazos, acompanha a carga de cada pessoa no Board e vê tudo na Agenda do escritório.', 'pricing', 9)
on conflict do nothing;
