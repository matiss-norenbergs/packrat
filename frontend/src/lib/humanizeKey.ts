// A readable label for a JSON key: "schemaFrom" -> "Schema from", "curl_cffi_error" -> "Curl cffi error",
// "HTTPStatus" -> "HTTP status". Words that are all capitals, optionally plural (acronyms: "URLs"), keep their case; the rest is lower-cased and
// the first letter capitalised. A key with no letters or digits is returned as it is.
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)(?=[A-Z][a-z]{2,})/g, "$1 ")
    .split(/[\s_-]+/)
    .filter(Boolean)
  if (words.length === 0) return key
  const spoken = words.map((w) => (/^[A-Z]{2,}s?$/.test(w) ? w : w.toLowerCase()))
  const [first = "", ...rest] = spoken
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ")
}
