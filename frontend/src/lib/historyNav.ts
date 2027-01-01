// Whether the title bar's Back and Forward have somewhere to go. The browser can't say: history only
// has a length, which counts entries on both sides. React Router numbers each entry it makes
// (`history.state.idx`, 0 for the first page of the app), so "back" is idx > 0 and "forward" is
// idx < the highest index reached since the last push (a push discards everything ahead).

export interface HistoryNav {
  canGoBack: boolean
  canGoForward: boolean
}

// Kept for the window's lifetime, so a reload (server switch, new version) still knows what is ahead.
const MAX_KEY = "packrat.historyMax"

function currentIndex(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === "number" ? idx : 0
}

function readMax(): number {
  try {
    return Number(window.sessionStorage.getItem(MAX_KEY)) || 0
  } catch {
    return 0
  }
}

function writeMax(max: number) {
  try {
    window.sessionStorage.setItem(MAX_KEY, String(max))
  } catch {
    // only costs the forward button after a reload
  }
}

// Calls `onChange` now and after every navigation; returns a function that stops watching.
export function watchHistory(onChange: (nav: HistoryNav) => void): () => void {
  const history = window.history
  let max = Math.max(readMax(), currentIndex())

  const report = (pushed: boolean) => {
    const idx = currentIndex()
    max = pushed ? idx : Math.max(max, idx)
    writeMax(max)
    onChange({ canGoBack: idx > 0, canGoForward: idx < max })
  }

  // pushState/replaceState fire no event, so they are wrapped. The router looks the methods up on
  // each call, so this also covers a router created before.
  const { pushState, replaceState } = history
  history.pushState = (...args) => {
    pushState.apply(history, args)
    report(true)
  }
  history.replaceState = (...args) => {
    replaceState.apply(history, args)
    report(false)
  }
  const onPop = () => report(false)
  window.addEventListener("popstate", onPop)
  report(false)

  return () => {
    history.pushState = pushState
    history.replaceState = replaceState
    window.removeEventListener("popstate", onPop)
  }
}
