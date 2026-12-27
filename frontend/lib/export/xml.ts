/** XML 1.0 cannot carry most control characters even when escaped, and a lone surrogate is not a character. */
const legal = (s: string): string =>
  s.toWellFormed().replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "");

const NAMED: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Safe in text and in attributes. Tabs and line ends are escaped because parsers turn them into spaces in attributes. */
export const escapeXml = (value: string | number): string =>
  legal(String(value)).replace(/[&<>"'\t\n\r]/g, (c) => NAMED[c] ?? `&#${c.charCodeAt(0)};`);

type Attributes = Record<string, string | number>;

/** One element. A string or number body becomes escaped text; an array body holds elements built by this function. */
export function element(name: string, attributes: Attributes = {}, body: string | number | string[] = []): string {
  const open = name + Object.entries(attributes).map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join("");
  if (!Array.isArray(body)) return `<${open}>${escapeXml(body)}</${name}>`;
  if (body.length === 0) return `<${open}/>`;
  return `<${open}>\n${body.join("\n").replace(/^/gm, "  ")}\n</${name}>`;
}

export const XML_PROLOGUE = '<?xml version="1.0" encoding="UTF-8"?>\n';
