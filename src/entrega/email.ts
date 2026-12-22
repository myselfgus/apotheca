import { ICONES } from "../acesso/icones";
/**
 * E-mails do Apotheca no mesmo padrão dos e-mails do consultório (cartão branco sobre fundo claro, fio de acento no
 * topo, cabeçalho, corpo em blocos e rodapé), com as cores e a marca do Apotheca: topázio sobre creme.
 */

export const A = {
  acento: "#875806", // topázio
  toque: "#6b4505",
  suave: "#f7f2ea", // creme
  linha: "#e9dcc6",
};
export const Z = {
  50: "#fafafa", 100: "#f4f4f5", 200: "#e4e4e7", 400: "#a1a1aa", 500: "#71717a", 700: "#3f3f46", ink: "#0a0a0a", muted: "#52525b",
};
const F = {
  marca: "'Lexend',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
  titulo: "'Commissioner',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
  rotulo: "'Lexend',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
  texto: "'Nunito Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
  botao: "'Schibsted Grotesk',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
  numero: "'Familjen Grotesk',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif",
};

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const rotulo = (t: string, cor: string = Z[500]) =>
  `<p style="margin:0 0 6px;font-family:${F.rotulo};font-size:11px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:${cor};">${esc(t)}</p>`;
export const botao = (href: string, t: string) =>
  `<a href="${esc(href)}" style="display:inline-block;background:${A.acento};color:#ffffff;text-decoration:none;font-family:${F.botao};font-size:14px;font-weight:500;letter-spacing:0.02em;padding:14px 24px;border-radius:12px;border:1px solid ${A.toque};">${esc(t)}</a>`;
export const linkCru = (href: string) =>
  `<p style="margin:12px 0 0;font-family:${F.numero};font-size:12px;letter-spacing:-0.01em;color:${Z[500]};word-break:break-all;line-height:1.5;">${esc(href)}</p>`;
/** `t` já vem em HTML (escapado por quem chama). */
export const texto = (t: string, cor: string = Z.muted) =>
  `<p style="margin:0 0 14px;font-family:${F.texto};font-size:14px;font-weight:400;color:${cor};line-height:1.6;">${t}</p>`;
export const forte = (t: string) => `<strong style="font-weight:600;color:${Z.ink};">${esc(t)}</strong>`;
export const campo = (rot: string, valor: string, ultimo = false) =>
  `${rotulo(rot)}<p style="margin:0 0 ${ultimo ? 0 : 14}px;font-family:${F.texto};font-size:14px;color:${Z.ink};line-height:1.5;">${valor}</p>`;
export const codigo = (c: string) =>
  `<p style="margin:2px 0 0;font-family:${F.numero};font-size:30px;font-weight:400;letter-spacing:0.1em;color:${Z.ink};line-height:1.1;">${esc(c)}</p>`;
/** Cartão interno dentro do cartão principal. */
export const bloco = (conteudo: string, fundo: string = A.suave, borda: string = A.linha) => `
          <tr>
            <td style="padding:0 32px 16px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${fundo};border-radius:16px;border:1px solid ${borda};">
                <tr><td style="padding:20px 20px 22px;">${conteudo}</td></tr>
              </table>
            </td>
          </tr>`;
export const linha = (conteudo: string) => `<tr><td style="padding:0 32px 16px;">${conteudo}</td></tr>`;

/** Documento completo. `corpo` são linhas <tr>; `assinatura` é quem assina o rodapé (o consultório ou o Apotheca). */
export function layoutApotheca(o: { assunto: string; base: string; saudacao: string; intro?: string; corpo: string; assinatura: { nome: string; detalhe?: string }; remetente: string }): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${esc(o.assunto)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Commissioner:wght@300&family=Familjen+Grotesk:wght@400&family=Lexend:wght@150;200;500&family=Nunito+Sans:wght@400;600&family=Schibsted+Grotesk:wght@400;500&display=swap" rel="stylesheet" />
</head>
<body style="margin:0;padding:0;background:${Z[50]};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${Z[50]};padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid ${Z[200]};">
          <tr>
            <td style="padding:0;font-size:0;line-height:0;">
              <table role="presentation" width="72%" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto;">
                <tr><td height="2" style="height:2px;background:${A.acento};font-size:0;line-height:0;">&nbsp;</td></tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 32px 18px;border-bottom:1px solid ${Z[200]};">
              <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                <td style="padding:0 10px 0 0;vertical-align:middle;"><img src="${ICONES.apple180}" width="30" height="30" alt="" style="display:block;border:0;border-radius:7px;" /></td>
                <td style="vertical-align:middle;"><p style="margin:0;font-family:${F.marca};font-size:22px;font-weight:200;letter-spacing:-0.065em;color:${Z.ink};line-height:1;">Apotheca</p></td>
              </tr></table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 8px;">
              <p style="margin:0 0 10px;font-family:${F.titulo};font-size:30px;font-weight:300;letter-spacing:-0.04em;color:${Z.ink};line-height:1.1;">${esc(o.saudacao)}</p>
              ${o.intro ?? ""}
            </td>
          </tr>
          ${o.corpo}
          <tr>
            <td style="padding:20px 32px 26px;border-top:1px solid ${Z[200]};">
              <p style="margin:0;font-family:${F.marca};font-size:15px;font-weight:200;letter-spacing:-0.065em;color:${Z.ink};">${esc(o.assinatura.nome)}</p>
              ${o.assinatura.detalhe ? `<p style="margin:6px 0 0;font-family:${F.botao};font-size:11px;color:${Z[500]};line-height:1.6;">${esc(o.assinatura.detalhe)}</p>` : ""}
            </td>
          </tr>
        </table>
        <p style="margin:16px 0 0;font-family:${F.botao};font-size:11px;color:${Z[400]};text-align:center;">Enviado por ${esc(o.remetente)}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
