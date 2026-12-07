/**
 * Worker da prova de trabalho do ALTCHA (PBKDF2/SHA-256), empacotado pelo Next como arquivo do próprio site.
 * Assim a CSP não precisa liberar workers de "blob:" (worker-src 'self' basta). Carregado por src/components/altcha.tsx.
 */
import "altcha/workers/pbkdf2";
