import { cn } from "@/lib/utils"

/**
 * The flex row a page puts its main content and a CollapsiblePanel in. The gap between them only exists from md up
 * (below it the open panel is a fixed overlay and takes no room in the row), and animates with the open state.
 * Shared so Artists, Collections and the System log cannot drift apart.
 */
export const panelRowClass = (open: boolean) =>
  cn("flex min-h-0 flex-1 transition-[gap] duration-300 ease-in-out", open ? "gap-0 md:gap-6" : "gap-0")
