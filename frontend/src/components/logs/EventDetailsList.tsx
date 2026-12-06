import { humanizeKey } from "@/lib/humanizeKey"

// Anything nested deeper than this is shown as compact JSON, so an odd payload cannot break the layout.
export const MAX_DETAILS_DEPTH = 4
// A string up to this long (and on one line) sits on its label's line; a longer or multi-line one goes below the label.
// Tune here if the panel's rows look too cramped or too airy.
export const INLINE_VALUE_MAX_CHARS = 40

type Json = unknown

const isRecord = (v: Json): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isPrimitive = (v: Json): boolean => v === null || typeof v !== "object"
const isEmptyValue = (v: Json): boolean =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (isRecord(v) && Object.keys(v).length === 0)
// Short single-line values (and the "empty" placeholder) share their label's line.
const isInline = (v: Json): boolean =>
  isEmptyValue(v) ||
  typeof v === "number" ||
  typeof v === "boolean" ||
  (typeof v === "string" && v.length <= INLINE_VALUE_MAX_CHARS && !v.includes("\n"))

function Empty() {
  return <span className="text-muted-foreground italic">empty</span>
}

function Primitive({ value }: { value: Json }) {
  if (isEmptyValue(value)) return <Empty />
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>
  return <>{String(value)}</>
}

// Below a label: long text, a list of values, or a sub-list.
function Value({ value, depth }: { value: Json; depth: number }) {
  if (isPrimitive(value)) return <Primitive value={value} />
  if (depth >= MAX_DETAILS_DEPTH) {
    return <code className="block font-mono text-xs break-words whitespace-pre-wrap">{JSON.stringify(value)}</code>
  }
  if (Array.isArray(value)) {
    if (value.every(isPrimitive)) {
      return (
        <ul className="list-disc space-y-0.5 pl-4">
          {value.map((v, i) => (
            <li key={i}>
              <Primitive value={v} />
            </li>
          ))}
        </ul>
      )
    }
    return (
      <ol className="space-y-2">
        {value.map((item, i) => (
          <li key={i} className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Item {i + 1}</p>
            <div className="border-l pl-3">
              <Value value={item} depth={depth + 1} />
            </div>
          </li>
        ))}
      </ol>
    )
  }
  return <DetailsRows value={value as Record<string, unknown>} depth={depth + 1} />
}

function DetailsRows({ value, depth }: { value: Record<string, unknown>; depth: number }) {
  const entries = Object.entries(value)
  if (entries.length === 0) return <Empty />
  return (
    <dl className="space-y-2 text-sm">
      {entries.map(([key, v]) =>
        isInline(v) ? (
          <div key={key} className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-muted-foreground">{humanizeKey(key)}</dt>
            <dd className="min-w-0 text-right break-words">
              <Primitive value={v} />
            </dd>
          </div>
        ) : (
          <div key={key} className="min-w-0 space-y-1">
            <dt className="text-muted-foreground">{humanizeKey(key)}</dt>
            {/* A plain object or a list of values is indented under its label; "Item N" groups carry their own border. */}
            <dd
              className={`min-w-0 break-words whitespace-pre-wrap ${
                typeof v === "object" && !(Array.isArray(v) && !v.every(isPrimitive)) && depth < MAX_DETAILS_DEPTH ? "border-l pl-3" : ""
              }`}
            >
              <Value value={v} depth={depth} />
            </dd>
          </div>
        ),
      )}
    </dl>
  )
}

/** An event's `details` object as a labelled list generated from its keys and value types (no per-key table). */
export function EventDetailsList({ details }: { details: Record<string, unknown> | null | undefined }) {
  if (!isRecord(details) || Object.keys(details).length === 0) {
    return <p className="text-sm text-muted-foreground">This event has no details.</p>
  }
  return <DetailsRows value={details} depth={1} />
}
