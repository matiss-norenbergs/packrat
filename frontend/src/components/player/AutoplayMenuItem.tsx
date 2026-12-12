import { CirclePlay } from "lucide-react"
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { useAutoplaySetting } from "@/hooks/useAutoplaySetting"

/**
 * The player menu's Autoplay row: a checkable menu item (that is what screen readers hear) with a
 * switch drawn in it. Choosing it keeps the menu open so the switch is seen to change.
 */
export function AutoplayMenuItem({ className = "" }: { className?: string }) {
  const { autoplay, toggle } = useAutoplaySetting()
  return (
    <DropdownMenuCheckboxItem
      checked={autoplay}
      onCheckedChange={toggle}
      onSelect={(e) => e.preventDefault()}
      className={`pr-1.5 ${className}`}
      indicator={
        // Decorative: the row carries the state and takes the click. In dark the Switch's own colors are
        // under 3:1 on the row: unchecked takes the control-edge token, checked gets a ring-colored edge.
        <Switch
          checked={autoplay}
          aria-hidden
          tabIndex={-1}
          className="pointer-events-none ml-auto dark:data-[state=unchecked]:bg-control dark:data-[state=checked]:border-ring pointer-coarse:h-6 pointer-coarse:w-10 pointer-coarse:*:data-[slot=switch-thumb]:size-5"
        />
      }
    >
      <CirclePlay aria-hidden />
      Autoplay
    </DropdownMenuCheckboxItem>
  )
}
