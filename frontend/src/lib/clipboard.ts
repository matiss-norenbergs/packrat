import { toast } from "sonner"

/** Copies `text` to the clipboard and says so in a toast (or that it could not be done). */
export async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success("Copied to clipboard")
  } catch {
    toast.error("Couldn't copy to the clipboard")
  }
}
