import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { callsTo, mockFetch } from "@/test/mockApi"
import { useUpdateYtDlp } from "./useSettings"

const toast = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>{children}</QueryClientProvider>
)
beforeEach(() => vi.clearAllMocks())

describe("Update yt-dlp toast", () => {
  it("success: one success toast with the new version", async () => {
    const fetchMock = mockFetch(() => ({ status: 200, body: { version: "2026.12.1" } }))
    const { result } = renderHook(useUpdateYtDlp, { wrapper })
    await act(async () => result.current.mutate())
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("yt-dlp updated to 2026.12.1"))
    expect(callsTo(fetchMock, "/ytdlp/update")).toHaveLength(1)
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it("curl_cffi warning: the update still counts, shown as a warning (not an error)", async () => {
    mockFetch(() => ({ status: 200, body: { version: "2026.12.1", warning: "curl_cffi could not be brought to the supported range" } }))
    const { result } = renderHook(useUpdateYtDlp, { wrapper })
    await act(async () => result.current.mutate())
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith("yt-dlp updated to 2026.12.1, but: curl_cffi could not be brought to the supported range"),
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("failure: error toast", async () => {
    mockFetch(() => ({ status: 502, body: { error: "network down" } }))
    const { result } = renderHook(useUpdateYtDlp, { wrapper })
    await act(async () => result.current.mutate())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Update failed: network down"))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
