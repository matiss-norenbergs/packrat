import { DetailList, DetailListItem } from "@/components/ui/detail-list"
import { humanizeKey } from "@/lib/humanizeKey"

// Anything nested deeper than this is shown as compact JSON, so an odd payload cannot break the layout.
export const MAX_DETAILS_DEPTH = 4

type Json = unknown

const isRecord = (v: Json): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isPrimitive = (v: Json): boolean => v === null || typeof v !== "object"
const isEmptyValue = (v: Json): boolean =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (isRecord(v) && Object.keys(v).length === 0)

const EMPTY = <span className="text-muted-foreground italic">empty</span>

// A primitive as the text DetailListItem lays out (empty ones become its placeholder).
function primitiveText(v: Json): string | number | undefined {
  if (isEmptyValue(v)) return undefined
  if (typeof v === "number") return v
  if (typeof v === "boolean") return v ? "Yes" : "No"
  return String(v)
}

function Primitive({ value }: { value: Json }) {
  const text = primitiveText(value)
  return <>{text === undefined ? EMPTY : text}</>
}

// Below a label: a list of values, "Item N" groups, or a sub-list.
// `grouped`: already inside an "Item N" group, which draws the left border, so an object there is a plain list.
function Value({ value, depth, grouped }: { value: Json; depth: number; grouped?: boolean }) {
  if (isPrimitive(value)) return <Primitive value={value} />
  if (depth >= MAX_DETAILS_DEPTH) {
    return <code className="block font-mono text-xs break-words whitespace-pre-wrap">{JSON.stringify(value)}</code>
  }
  if (Array.isArray(value)) {
    if (value.every(isPrimitive)) {
      return (
        <div className="border-l pl-3">
          <ul className="list-disc space-y-0.5 pl-4">
            {value.map((v, i) => (
              <li key={i}>
                <Primitive value={v} />
              </li>
            ))}
          </ul>
        </div>
      )
    }
    return (
      <ol className="space-y-2">
        {value.map((item, i) => (
          <li key={i} className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">Item {i + 1}</p>
            <div className="border-l pl-3">
              <Value value={item} depth={depth + 1} grouped />
            </div>
          </li>
        ))}
      </ol>
    )
  }
  return <DetailsRows value={value as Record<string, unknown>} depth={depth + 1} nested={!grouped} />
}

function DetailsRows({ value, depth, nested }: { value: Record<string, unknown>; depth: number; nested?: boolean }) {
  // Top level is the divided list; a sub-list is nested (border) or, inside an "Item N" group, plain.
  const entries = Object.entries(value)
  if (entries.length === 0) return EMPTY
  return (
    <DetailList nested={nested} variant={depth > 1 && !nested ? "plain" : "divided"}>
      {entries.map(([key, v]) =>
        isPrimitive(v) || isEmptyValue(v) ? (
          <DetailListItem key={key} label={humanizeKey(key)} layout="auto" empty={EMPTY}>
            {primitiveText(v)}
          </DetailListItem>
        ) : (
          <DetailListItem key={key} label={humanizeKey(key)} layout="stacked">
            <Value value={v} depth={depth} />
          </DetailListItem>
        ),
      )}
    </DetailList>
  )
}

/** An event's `details` object as a labelled list generated from its keys and value types (no per-key table). */
export function EventDetailsList({ details }: { details: Record<string, unknown> | null | undefined }) {
  if (!isRecord(details) || Object.keys(details).length === 0) {
    return <p className="text-sm text-muted-foreground">This event has no details.</p>
  }
  return <DetailsRows value={details} depth={1} />
}
