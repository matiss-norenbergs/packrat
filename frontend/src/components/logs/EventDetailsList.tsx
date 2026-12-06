import { humanizeKey } from "@/lib/humanizeKey"

// Anything nested deeper than this is shown as compact JSON, so an odd payload cannot break the layout.
export const MAX_DETAILS_DEPTH = 4

type Json = unknown

const isRecord = (v: Json): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isPrimitive = (v: Json): boolean => v === null || typeof v !== "object"

function Empty() {
  return <span className="text-muted-foreground italic">empty</span>
}

function Primitive({ value }: { value: Json }) {
  if (value === null || value === undefined || value === "") return <Empty />
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>
  return <>{String(value)}</>
}

function Value({ value, depth }: { value: Json; depth: number }) {
  if (isPrimitive(value)) return <Primitive value={value} />
  if (depth >= MAX_DETAILS_DEPTH) {
    return <code className="block font-mono text-xs break-words whitespace-pre-wrap">{JSON.stringify(value)}</code>
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <Empty />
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
    <dl className="space-y-2">
      {entries.map(([key, v]) => (
        <div key={key} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{humanizeKey(key)}</dt>
          <dd className="min-w-0 text-sm break-words whitespace-pre-wrap">
            <Value value={v} depth={depth} />
          </dd>
        </div>
      ))}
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
