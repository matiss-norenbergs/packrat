import * as React from "react"

import { cn } from "@/lib/utils"

// A string up to this long (and on one line) sits on its label's line under layout="auto"; a longer or multi-line one
// goes below the label. Tune here if the rows of a panel look too cramped or too airy.
export const INLINE_VALUE_MAX_CHARS = 40

type DetailListVariant = "divided" | "plain"

interface DetailListContextValue {
  variant: DetailListVariant
  nested: boolean
}

const DetailListContext = React.createContext<DetailListContextValue>({ variant: "divided", nested: false })

interface DetailListProps extends React.ComponentProps<"dl"> {
  /** "divided" (default): rows separated by the table border token, with a faint hover tint. "plain": tight, no dividers or hover. */
  variant?: DetailListVariant
  /** A sub-list inside a row: indented behind a left border, no tint of its own. */
  nested?: boolean
}

/**
 * Label/value list (info panels, event details). Rows are decorative, not interactive: the hover tint carries no
 * information and has no touch equivalent. The divided variant's rows reach 0.5rem past the text on both sides
 * (`-mx-2 px-2`), so its container needs 0.5rem of room on each side.
 */
function DetailList({ variant = "divided", nested = false, className, ...props }: DetailListProps) {
  const ctx = React.useMemo(() => ({ variant, nested }), [variant, nested])
  const divided = variant === "divided" && !nested
  return (
    <DetailListContext.Provider value={ctx}>
      <dl
        data-slot="detail-list"
        className={cn(
          "text-sm",
          !divided && "space-y-1",
          nested && "border-l pl-3",
          className,
        )}
        {...props}
      />
    </DetailListContext.Provider>
  )
}

export type DetailListLayout = "inline" | "stacked" | "auto"

const isEmpty = (v: React.ReactNode): boolean => v === undefined || v === null || v === ""

/** What `layout="auto"` resolves to for a value: short single-line text, numbers, booleans and elements (badges) sit inline. */
function resolveDetailLayout(children: React.ReactNode): "inline" | "stacked" {
  if (isEmpty(children)) return "inline"
  if (typeof children === "string") {
    return children.length <= INLINE_VALUE_MAX_CHARS && !children.includes("\n") ? "inline" : "stacked"
  }
  if (typeof children === "number" || typeof children === "boolean" || React.isValidElement(children)) return "inline"
  return "stacked"
}

interface DetailListItemProps extends Omit<React.ComponentProps<"div">, "children"> {
  label: React.ReactNode
  children?: React.ReactNode
  layout?: DetailListLayout
  /** Monospace value (paths, ids, templates). */
  mono?: boolean
  /** One line with an ellipsis (inline layout only). */
  truncate?: boolean
  /** Shown instead of an empty (undefined, null or "") value. Defaults to an em dash. */
  empty?: React.ReactNode
}

function DetailListItem({
  label,
  children,
  layout = "inline",
  mono = false,
  truncate = false,
  empty = "—",
  className,
  ...props
}: DetailListItemProps) {
  const { variant, nested } = React.useContext(DetailListContext)
  const divided = variant === "divided" && !nested
  const resolved = layout === "auto" ? resolveDetailLayout(children) : layout
  const stacked = resolved === "stacked"
  return (
    <div
      data-slot="detail-list-item"
      className={cn(
        "min-w-0",
        divided
          ? // The divider is an inset line (not a border) so a hovered row's rounded corners never bend it.
            "relative -mx-2 rounded-md px-2 py-1.5 transition-colors after:absolute after:inset-x-2 after:bottom-0 after:h-px after:bg-border last:after:hidden hover:bg-muted/50"
          : "py-0.5",
        stacked ? "space-y-1" : "flex items-baseline justify-between gap-2",
        className,
      )}
      {...props}
    >
      <dt className={cn("text-muted-foreground", !stacked && "shrink-0")}>{label}</dt>
      <dd
        className={cn(
          "min-w-0",
          stacked ? "break-words whitespace-pre-wrap" : truncate ? "truncate text-right" : "text-right break-words",
          mono && "font-mono text-xs",
        )}
      >
        {isEmpty(children) ? empty : children}
      </dd>
    </div>
  )
}

export { DetailList, DetailListItem }
