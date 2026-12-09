// Een HTML-mail veilig tonen: in een afgeschermd kader, zonder scripts.
// Gedeeld door de Mail-tab (mailApp.ts) en de kaarten op de tab Antwoorden.

/** Herkent of er een aangehaalde eerdere mail in zit. */
export const QUOTE = /gmail_quote|<blockquote|divRplyFwdMsg|yahoo_quoted/i;

/** Een doorgestuurde mail: de "aangehaalde" mail is hier juist de inhoud, dus die tonen we standaard. */
const FORWARD = /-{3,}\s*(?:Forwarded message|Doorgestuurd bericht|Message transf[ée]r[ée]|Weitergeleitete Nachricht|Mensaje reenviado)\s*-{3,}|Begin forwarded message:|Begin doorgestuurd bericht:/i;
export const isForward = (html: string | undefined) => !!html && FORWARD.test(html);

/**
 * Het document voor in het kader. `images` = afbeeldingen van buiten de mail toestaan;
 * `quote` = de aangehaalde eerdere mail ook tonen.
 */
export function mailDoc(html: string, images: boolean, quote: boolean) {
  const remote = images ? ' https: http:' : '';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${remote}; img-src data:${remote}; font-src data:${remote}">
<base target="_blank"><style>
html,body{margin:0;background:#fff;color:#141412;-webkit-user-modify:read-only}
body{padding:14px 16px;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto} table{max-width:100%} pre{white-space:pre-wrap}
${quote ? '' : '.gmail_quote,blockquote[type=cite],.yahoo_quoted,#divRplyFwdMsg,#divRplyFwdMsg~*{display:none!important}'}
</style></head><body>${readOnly(html)}</body></html>`;
}

/** Een mail tonen, niet bewerken: bewerkbare stukken (contenteditable uit Outlook en co.) uitzetten. */
const readOnly = (html: string) => html.replace(/\s(contenteditable|designmode)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
