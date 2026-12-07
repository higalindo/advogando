/**
 * Padrão da meta interna: quantos dias úteis antes do vencimento todo escritório NOVO começa (offices.meta_dias).
 * Módulo puro (sem banco, sem "server-only"): pode ser importado pelo servidor e pelo cliente.
 *
 *  - Escritório novo: gravado no cadastro (src/app/app/onboarding/actions.ts) e default da coluna
 *    (migração 20261220000100_1_padroes_meta_interna.sql).
 *  - Escritório existente: mantém o número que já tem; este valor só entra como reserva quando a coluna
 *    offices.meta_dias falta ou vem inválida.
 *  - O motor (src/lib/prazos.ts) chamado SEM metaDiasUteis continua em 2 dias úteis: só a calculadora do site e a
 *    demonstração chamam assim, e os textos e cenários delas dependem do 2. No painel, todo cálculo passa a meta
 *    do escritório.
 */
export const META_DIAS_PADRAO = 1;

/**
 * Default antigo da coluna offices.meta_dias (até a migração 20261220000100). Rascunho de cadastro criado antes dela
 * nasceu com este valor sem ninguém ter escolhido: ao concluir o cadastro, vira META_DIAS_PADRAO (src/app/api/onboarding/route.ts).
 */
export const META_DIAS_PADRAO_ANTIGO = 2;
