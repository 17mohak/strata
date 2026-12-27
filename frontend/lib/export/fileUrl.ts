/**
 * The file URL form that rekordbox and Final Cut Pro 7 XML share: file://localhost/ plus the percent-encoded path.
 * https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf
 * https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Elements/Elements.html
 *
 * UNVERIFIED: network paths (\\server\share) are written as file://localhost//server/share. Neither document covers them.
 */
export function fileUrl(path: string): string {
  // A backslash is an ordinary file name character outside Windows.
  const windows = /^(?:[A-Za-z]:|\\\\)/.test(path);
  const slashed = (windows ? path.replaceAll("\\", "/") : path).replace(/^\//, "");
  const encoded = slashed.split("/").map((part, i) =>
    i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part.toWellFormed()));
  return `file://localhost/${encoded.join("/")}`;
}
