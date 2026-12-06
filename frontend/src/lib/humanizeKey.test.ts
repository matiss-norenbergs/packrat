import { describe, expect, it } from "vitest"
import { humanizeKey } from "@/lib/humanizeKey"

describe("humanizeKey", () => {
  it.each([
    ["schemaFrom", "Schema from"],
    ["curl_cffi_error", "Curl cffi error"],
    ["pre-migration-copy", "Pre migration copy"],
    ["count", "Count"],
    ["Count", "Count"],
    ["HTTPStatus", "HTTP status"],
    ["parseURLs", "Parse URLs"],
    ["ytdlpVersion", "Ytdlp version"],
    ["sha256Sum", "Sha256 sum"],
    ["step2_done", "Step2 done"],
    ["a", "A"],
    ["__x__", "X"],
    ["", ""],
    ["___", "___"],
  ])("%s -> %s", (key, label) => {
    expect(humanizeKey(key)).toBe(label)
  })
})
