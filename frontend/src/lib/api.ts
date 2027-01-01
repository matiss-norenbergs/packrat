import type {
  AddToCompareListRequest,
  AppVersion,
  Artist,
  ArtistImage,
  ArtistImageCandidate,
  AuthStatus,
  GenerateWaveformsResult,
  GenerateTiersResult,
  TierQuality,
  Waveform,
  BackupContentPreview,
  BackupEnvelope,
  BackupHistoryEntry,
  BackupImportLibraryResult,
  BackupImportSettingsResult,
  BackupRestoreFullResult,
  FullImportPreview,
  LibraryImportMode,
  BulkAssignTagsRequest,
  BulkAssignTagsResponse,
  BulkDeleteLibraryItemFilesResponse,
  BulkDeleteLibraryItemFilesRequest,
  BulkDeleteLibraryItemsRequest,
  BulkDeleteNFORequest,
  BulkDeleteNFOResponse,
  BulkDeleteRequest,
  BulkDeleteResponse,
  BulkFetchLibraryThumbnailsRequest,
  BulkFetchThumbnailsResponse,
  BulkRedownloadLibraryItemsRequest,
  AddSubscriptionEntryMode,
  BulkResultsResponse,
  BulkUpdatedResponse,
  BulkUpdateLibraryItem,
  BulkRedownloadResponse,
  BulkThumbnailOriginalsResponse,
  ChangePasswordRequest,
  Login2FARequest,
  LoginResult,
  ActiveSession,
  SecurityNotice,
  TwoFactorDisableRequest,
  TwoFactorRegenerateRequest,
  TwoFactorSetup,
  TwoFactorStatus,
  CheckSubscriptionResult,
  Collection,
  CollectionCoverCandidate,
  CreateArtistRequest,
  CreateBatchDownloadRequest,
  CreateCollectionRequest,
  CreateDownloadRequest,
  CreateGhostLibraryItemRequest,
  CreatePlaylistDownloadRequest,
  Download,
  DownloadPreview,
  EnqueueResult,
  HistoryItem,
  ImageBackfillStatus,
  ImportRequest,
  BulkFrameMatchResponse,
  FrameMatchMode,
  FrameMatchQueueItem,
  FrameMatchStatus,
  StartFrameMatchResponse,
  LibraryFacets,
  LibraryItem,
  LibraryImportPreview,
  LibraryItemMetadataPreview,
  LibraryItemProbeResult,
  LibraryGrowthPoint,
  ResolutionBreakdownPoint,
  LibraryListResponse,
  LibraryQueryParams,
  LoginRequest,
  LogEntry,
  MoveLibraryItemRequest,
  ScanMissingLibraryFilesResult,
  DeleteStrayFilesResult,
  StrayFileRef,
  StrayFilesResult,
  ScannedFile,
  Settings,
  SetArtistImageRequest,
  SetCollectionCoverRequest,
  SetupRequest,
  Stats,
  Subscription,
  SubscriptionEntry,
  CreateSubscriptionRequest,
  UpdateSubscriptionRequest,
  Tag,
  ThumbnailCandidate,
  ThumbnailGalleryImage,
  ThumbnailEnhancementHistoryListResponse,
  RunThumbnailEnhancementResult,
  ThumbnailEnhancementStatus,
  ThumbnailEnhancementEligibleItem,
  ProxyStatus,
  HostAction,
  RunHostActionResult,
  CreateTagRequest,
  RedownloadOverwriteField,
  RedownloadPreview,
  TrimFramesResponse,
  TrimPreviewRequest,
  TrimPreviewResult,
  UpdateArtistRequest,
  UpdateCollectionRequest,
  UpdateLibraryProgressRequest,
  UpdateSettingsRequest,
  UpdateTagRequest,
  DeleteSystemEventsRequest,
  SystemEventFacets,
  SystemEventQuery,
  SystemEventsResponse,
  UserPreferences,
  TableLayout,
  TableLayouts,
  YtDlpVersionInfo,
} from "@/types/api"

import { reportNetworkFailure, reportReachable } from "@/lib/connection"
import { apiBase, captureAuth, type SentAuth, clearToken, clearTokenIf, isDesktop, serverUrl, setToken, UNAUTHORIZED_EVENT } from "@/lib/server"

// Reads a cookie's raw value by name — used to echo the CSRF cookie back as
// a header (see request() below). Cross-origin JS can never read this
// cookie for a forged request, which is the entire double-submit-cookie
// CSRF defense (backend/internal/api/csrf.go).
function getCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))
  const value = match?.[1]
  return value !== undefined ? decodeURIComponent(value) : ""
}

// Thrown for every non-2xx response, carrying the HTTP status so callers can
// tell "doesn't exist" (404) from a transient failure — useLibraryItem uses it
// to skip retrying a missing item.
export class ApiError extends Error {
  status: number
  // Set on a 429: how long the server says to wait.
  retryAfterSeconds?: number
  // Set when the pending two-factor login is gone (expired, used up or too many wrong codes).
  challengeExpired?: boolean
  // The error response's JSON body, for callers that need more than the message (e.g. the
  // scan-missing "requiresConfirm" counts).
  body?: Record<string, unknown>
  constructor(
    message: string,
    status: number,
    extra?: { retryAfterSeconds?: number; challengeExpired?: boolean; body?: Record<string, unknown> },
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.retryAfterSeconds = extra?.retryAfterSeconds
    this.challengeExpired = extra?.challengeExpired
    this.body = extra?.body
  }
}

// "Too many attempts — try again in 15 minutes" for a 429's Retry-After.
export function rateLimitMessage(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "Too many attempts — try again later"
  if (seconds < 60) return `Too many attempts — try again in ${seconds} second${seconds === 1 ? "" : "s"}`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 120) return `Too many attempts — try again in ${minutes} minute${minutes === 1 ? "" : "s"}`
  const hours = Math.ceil(seconds / 3600)
  return `Too many attempts — try again in ${hours} hours`
}

// All JSON API routes live under /api (kept distinct from the frontend's
// client-side routes of the same name, e.g. /downloads and /library — see
// backend/internal/api/router.go).
// fetch() that tells the connection monitor whether the server answered at all (desktop only):
// a TypeError is a network failure (server down/unreachable), any HTTP response means it is up.
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError"
}

async function fetchServer(input: string, init: RequestInit): Promise<Response> {
  try {
    const res = await fetch(input, init)
    reportReachable()
    return res
  } catch (err) {
    // A request cancelled through its AbortSignal (a superseded or unmounted query) says nothing
    // about the server: never report it as a network failure.
    if (isAbortError(err)) throw err
    if (err instanceof TypeError) void reportNetworkFailure()
    throw err
  }
}

// A 401 from a route other than /auth/* (those answer 401 for a wrong password or code, which isn't
// an expired session) means the session is gone: revoked, expired, password changed elsewhere. On
// the desktop the saved token is dropped too, but only if it is still the login the request was
// sent with (see clearTokenIf); a request that belonged to a profile that is no longer active says
// nothing about the current one. Either way the app falls back to the login screen (App.tsx).
function handleUnauthorized(sent: SentAuth) {
  if (isDesktop() && !clearTokenIf(sent)) return
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const desktop = isDesktop()
  const sent = captureAuth()
  const token = desktop ? sent.token : null
  const send = (csrf: string) =>
    fetchServer(
      `${apiBase()}/api${path}`,
      desktop
        ? {
            // Cross-origin client: a bearer token instead of cookies + CSRF header, which a
            // different-origin page can neither store nor read (see lib/server.ts).
            ...init,
            credentials: "omit",
            headers: {
              "Content-Type": "application/json",
              "X-Client": "desktop",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
              ...init?.headers,
            },
          }
        : {
            ...init,
            credentials: "include",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, ...init?.headers },
          },
    )
  const csrfSent = desktop ? "" : getCookie("packrat_csrf")
  let res = await send(csrfSent)
  // The server swaps a pre-fix CSRF cookie (one that equalled the session token) for a random one
  // on a GET. A mutation that read the old value just before that landed is refused once with 403;
  // if the cookie really did change meanwhile, replay it with the new value.
  if (!desktop && res.status === 403 && csrfSent && getCookie("packrat_csrf") !== csrfSent) {
    res = await send(getCookie("packrat_csrf"))
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) handleUnauthorized(sent)
    const body = await res.json().catch(() => ({}))
    if (res.status === 429) {
      const header = Number(res.headers?.get?.("Retry-After"))
      const seconds = typeof body.retryAfterSeconds === "number" ? body.retryAfterSeconds : header > 0 ? header : undefined
      throw new ApiError(rateLimitMessage(seconds), 429, { retryAfterSeconds: seconds })
    }
    throw new ApiError(body.error ?? `${res.status} ${res.statusText}`, res.status, {
      challengeExpired: body.challengeExpired === true,
      body: body && typeof body === "object" ? body : undefined,
    })
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

// Desktop login/setup answer 200 {token} instead of setting cookies (see respondWithSession in
// backend/internal/api/auth_handler.go); the web gets 204 and the cookies.
function storeSessionToken(res: { token?: string } | undefined) {
  if (isDesktop() && res?.token) setToken(res.token)
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const sent = captureAuth()
  const status = await request<AuthStatus>("/auth/status")
  // /auth/status answers 200 {authenticated:false} (not 401) for a dead token, so the 401 handling
  // in request() never fires for it — drop the stale desktop token here (only the one this check
  // was sent with: a profile switch meanwhile keeps the new profile's login).
  if (isDesktop() && !status.authenticated) clearTokenIf(sent)
  return status
}

export function fetchAppVersion(): Promise<AppVersion> {
  return request<AppVersion>("/version")
}

export async function setupAccount(payload: SetupRequest): Promise<void> {
  storeSessionToken(await request<{ token?: string } | undefined>("/auth/setup", { method: "POST", body: JSON.stringify(payload) }))
}

export async function login(payload: LoginRequest): Promise<LoginResult> {
  const res = await request<{ token?: string; twoFactorRequired?: boolean; challengeToken?: string; expiresInSeconds?: number } | undefined>(
    "/auth/login",
    { method: "POST", body: JSON.stringify(payload) },
  )
  // With 2FA on there is no session yet (no cookie, no token — desktop included): nothing to
  // store until login2fa() succeeds.
  if (res?.twoFactorRequired && res.challengeToken) {
    return { twoFactorRequired: true, challengeToken: res.challengeToken, expiresInSeconds: res.expiresInSeconds ?? 300 }
  }
  storeSessionToken(res)
  return { twoFactorRequired: false }
}

// The server answers a wrong second factor with a bare 401 "invalid code". People get a sentence that
// says what to do about it; other errors (rate limit, expired challenge, wrong password) keep their text.
export const WRONG_CODE_MESSAGE = "That code didn't work. Check that your phone's clock is correct and try again."
export const WRONG_RECOVERY_CODE_MESSAGE = "That recovery code isn't valid or was already used."

async function withFriendlyCodeError<T>(call: Promise<T>, recovery: boolean): Promise<T> {
  try {
    return await call
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && err.message === "invalid code") {
      throw new ApiError(recovery ? WRONG_RECOVERY_CODE_MESSAGE : WRONG_CODE_MESSAGE, 401)
    }
    throw err
  }
}

export async function login2fa(payload: Login2FARequest): Promise<void> {
  const res = await withFriendlyCodeError(
    request<{ token?: string } | undefined>("/auth/login/2fa", { method: "POST", body: JSON.stringify(payload) }),
    !!payload.recoveryCode,
  )
  storeSessionToken(res)
}

export function fetchTwoFactorStatus(): Promise<TwoFactorStatus> {
  return request<TwoFactorStatus>("/auth/2fa")
}

export function startTwoFactorSetup(): Promise<TwoFactorSetup> {
  return request<TwoFactorSetup>("/auth/2fa/setup", { method: "POST", body: "{}" })
}

export async function enableTwoFactor(payload: { password: string; code: string }): Promise<string[]> {
  const res = await withFriendlyCodeError(
    request<{ recoveryCodes: string[] }>("/auth/2fa/enable", { method: "POST", body: JSON.stringify(payload) }),
    false,
  )
  return res.recoveryCodes
}

export function disableTwoFactor(payload: TwoFactorDisableRequest): Promise<void> {
  return withFriendlyCodeError(
    request<void>("/auth/2fa/disable", { method: "POST", body: JSON.stringify(payload) }),
    !!payload.recoveryCode,
  )
}

export async function regenerateRecoveryCodes(payload: TwoFactorRegenerateRequest): Promise<string[]> {
  const res = await withFriendlyCodeError(
    request<{ recoveryCodes: string[] }>("/auth/2fa/recovery-codes", { method: "POST", body: JSON.stringify(payload) }),
    false,
  )
  return res.recoveryCodes
}

export function fetchSecurityNotice(): Promise<SecurityNotice> {
  return request<SecurityNotice>("/auth/security-notice")
}

export function ackSecurityNotice(): Promise<void> {
  return request<void>("/auth/security-notice/ack", { method: "POST", body: "{}" })
}

export async function fetchSessions(): Promise<ActiveSession[]> {
  const res = await request<{ sessions: ActiveSession[] }>("/auth/sessions")
  return res.sessions
}

// Signing out the session this request uses is a logout: the server clears the cookies, and the
// desktop client must drop its stored token too.
export async function revokeSession(id: string, current: boolean): Promise<void> {
  await request<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (current && isDesktop()) clearToken()
}

export async function revokeOtherSessions(): Promise<number> {
  const res = await request<{ revoked: number }>("/auth/sessions/revoke-others", { method: "POST", body: "{}" })
  return res.revoked
}

export async function logout(): Promise<void> {
  try {
    await request<void>("/auth/logout", { method: "POST" })
  } finally {
    // Even if the server can't be reached, the desktop client must not stay signed in locally.
    if (isDesktop()) clearToken()
  }
}

export function fetchPreferences(): Promise<UserPreferences> {
  return request<UserPreferences>("/auth/preferences")
}

export function updatePreferences(payload: Partial<UserPreferences>): Promise<UserPreferences> {
  return request<UserPreferences>("/auth/preferences", { method: "PATCH", body: JSON.stringify(payload) })
}

export async function fetchTableLayouts(): Promise<TableLayouts> {
  return (await request<{ layouts: TableLayouts }>("/auth/table-layouts")).layouts
}

export function saveTableLayout(tableId: string, layout: TableLayout): Promise<TableLayout> {
  return request<TableLayout>(`/auth/table-layouts/${encodeURIComponent(tableId)}`, { method: "PUT", body: JSON.stringify(layout) })
}

export function deleteTableLayout(tableId: string): Promise<void> {
  return request<void>(`/auth/table-layouts/${encodeURIComponent(tableId)}`, { method: "DELETE" })
}

export function changePassword(payload: ChangePasswordRequest): Promise<void> {
  return request<void>("/auth/password", { method: "PATCH", body: JSON.stringify(payload) })
}

export function fetchDownloads(signal?: AbortSignal): Promise<Download[]> {
  return request<Download[]>("/downloads", { signal })
}

export function createDownload(payload: CreateDownloadRequest): Promise<{ id: number }> {
  return request<{ id: number }>("/downloads", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function previewDownload(url: string): Promise<DownloadPreview> {
  return request<DownloadPreview>("/downloads/preview", {
    method: "POST",
    body: JSON.stringify({ url }),
  })
}

export function createPlaylistDownload(payload: CreatePlaylistDownloadRequest): Promise<EnqueueResult> {
  return request<EnqueueResult>("/downloads/playlist", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function createBatchDownload(payload: CreateBatchDownloadRequest): Promise<EnqueueResult> {
  return request<EnqueueResult>("/downloads/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function cancelDownload(id: number): Promise<void> {
  return request<void>(`/downloads/${id}/cancel`, { method: "POST" })
}

// The server accepts at most this many ids / items per bulk request (400 above that).
export const MAX_BULK_ITEMS = 1000

function postJSON<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) })
}

// Per-entry endpoints process every entry independently, so a list longer than the cap is sent
// as consecutive requests and the results are joined — same outcome as one request. (The
// all-or-nothing deletes below are NOT split: that would break their atomicity, so a list over
// the cap is refused with the server's 400 message instead.)
async function postBulkResults<K extends number | string>(
  path: string,
  entries: unknown[],
  makeBody: (chunk: unknown[]) => unknown,
): Promise<BulkResultsResponse<K>> {
  const merged: BulkResultsResponse<K> = { results: [], succeeded: 0, failed: 0 }
  for (let i = 0; i < entries.length; i += MAX_BULK_ITEMS) {
    const part = await postJSON<BulkResultsResponse<K>>(path, makeBody(entries.slice(i, i + MAX_BULK_ITEMS)))
    merged.results.push(...part.results)
    merged.succeeded += part.succeeded
    merged.failed += part.failed
  }
  return merged
}

export function bulkDeleteDownloads(ids: number[]): Promise<BulkDeleteResponse> {
  return postJSON<BulkDeleteResponse>("/downloads/bulk-delete", { ids })
}

export function fetchLibraryQuery(
  params: LibraryQueryParams,
  signal?: AbortSignal,
  // "no-store" keeps the response, and with it the searched text in its URL, out of the browser's disk cache.
  cache?: "no-store",
): Promise<LibraryListResponse> {
  const search = new URLSearchParams()
  if (params.q) search.set("q", params.q)
  if (params.collectionIds && params.collectionIds.length > 0) search.set("collectionIds", params.collectionIds.join(","))
  else if (params.collectionId === null) search.set("collectionId", "none")
  else if (params.collectionId != null) search.set("collectionId", String(params.collectionId))
  if (params.includeSubcollections && typeof params.collectionId === "number" && !params.collectionIds?.length) search.set("includeSubcollections", "true")
  if (params.artistId != null) search.set("artistId", String(params.artistId))
  if (params.year != null) search.set("year", String(params.year))
  if (params.tags && params.tags.length > 0) search.set("tags", params.tags.join(","))
  if (params.inProgress) search.set("inProgress", "true")
  if (params.hideGhosts) search.set("hideGhosts", "true")
  if (params.sortKey) search.set("sortKey", params.sortKey)
  if (params.sortDir) search.set("sortDir", params.sortDir)
  if (params.page != null) search.set("page", String(params.page))
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize))
  if (params.include) search.set("include", params.include)
  const qs = search.toString()
  return request<LibraryListResponse>(`/library${qs ? `?${qs}` : ""}`, { signal, cache })
}

export function fetchLibraryFacets(signal?: AbortSignal): Promise<LibraryFacets> {
  return request<LibraryFacets>("/library/facets", { signal })
}

export function mediaFileUrl(relativePath: string): string {
  return serverUrl(`/media-files/${relativePath.split("/").map(encodeURIComponent).join("/")}`)
}

// Routes an external image URL (a pasted direct-image-download URL, or a
// yt-dlp-reported thumbnail URL) through the backend instead of pointing an
// <img> at it directly — an <img src> fetch happens in the browser and has
// no way to honor the backend's configured yt-dlp proxy setting, so a direct
// fetch would silently bypass it. Used only for the New Download dialog's
// pre-submit preview; every other image in the app is already backend-local
// (mediaFileUrl/imageUrl above).
//
// `kind` says who chose the URL: "image" (default) is a direct image URL the
// admin typed; "thumbnail" is one yt-dlp reported from the page's metadata, so
// the backend refuses private/loopback addresses for it.
export function previewImageUrl(externalUrl: string, kind: "image" | "thumbnail" = "image"): string {
  const base = `/api/downloads/preview-image?url=${encodeURIComponent(externalUrl)}`
  return serverUrl(kind === "thumbnail" ? `${base}&kind=thumbnail` : base)
}

// The <img src> for a thumbnail value that came from yt-dlp metadata (a queue/history row, a URL
// preview, the compare-metadata fetch): the remote page controls it, so it never goes to the browser
// as-is. An absolute http(s) URL is fetched by the backend instead (previewImageUrl, kind=thumbnail:
// honors the yt-dlp proxy, refuses private addresses); a server-local path (`/media-files/…`,
// `/local-images/…`) keeps working through serverUrl(); anything else (empty, `javascript:`, `data:`,
// protocol-relative `//host/…`, other schemes) is null, and callers render their placeholder.
export function remoteThumbnailSrc(value: string | null | undefined): string | null {
  const v = value?.trim()
  if (!v) return null
  if (/^https?:\/\//i.test(v)) {
    try {
      new URL(v)
    } catch {
      return null
    }
    return previewImageUrl(v, "thumbnail")
  }
  if (v.startsWith("/") && !v.startsWith("//") && !v.includes("\\")) return serverUrl(v)
  return null
}

// Resolves a relative path under the backend's images root (artist/collection
// pictures Packrat itself copied in) into a URL — mirrors mediaFileUrl().
export function imageUrl(relativePath: string): string {
  return serverUrl(`/local-images/${relativePath.split("/").map(encodeURIComponent).join("/")}`)
}

// Live-resize endpoint (GET /api/image): the stored image as WebP at a
// whitelisted width, optionally also capped in height (fit-inside, never
// cropped or upscaled). Widths/heights must match the backend whitelist in
// imageproc/resize.go — anything else is a 400.
export const RESIZE_WIDTHS = [320, 480, 720, 1080, 1280, 1920] as const
export const RESIZE_HEIGHTS = [180, 270, 405, 720, 1080] as const
export type ResizeWidth = (typeof RESIZE_WIDTHS)[number]
export type ResizeHeight = (typeof RESIZE_HEIGHTS)[number]

export interface ResizedImageSource {
  root: "media" | "images"
  path: string
}

export function resizedImageUrl({
  root,
  path,
  width,
  height,
}: ResizedImageSource & { width: ResizeWidth; height?: ResizeHeight }): string {
  const params = new URLSearchParams({ root, path, w: String(width) })
  if (height) params.set("h", String(height))
  return serverUrl(`/api/image?${params.toString()}`)
}

// One `url Nw` candidate per width, for an <img srcset>.
export function resizedImageSrcSet({
  root,
  path,
  widths,
}: ResizedImageSource & { widths: readonly ResizeWidth[] }): string {
  return widths.map((width) => `${resizedImageUrl({ root, path, width })} ${width}w`).join(", ")
}

// Fetches whatever's already showing at an <img>'s src — a mediaFileUrl()/
// imageUrl() path or a data: URI alike — and returns it as bare base64, for
// call sites that only have a rendered image's URL but need the bytes to
// hand to an endpoint like saveThumbnailToGallery.
//
// Throws (with the HTTP status) when the server answers an error or something that is not an image —
// a JSON/HTML error body must never be sent on as image bytes. A 401 goes through the same
// unauthorized handling as request().
export async function urlToBase64(url: string): Promise<string> {
  const sent = captureAuth()
  const res = await fetch(url)
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized(sent)
    throw new ApiError(`Couldn't read the image (HTTP ${res.status})`, res.status)
  }
  const blob = await res.blob()
  const type = res.headers?.get?.("Content-Type") ?? blob.type
  if (!type.toLowerCase().startsWith("image/")) {
    throw new ApiError(`Couldn't read the image (HTTP ${res.status}, not an image${type ? `: ${type}` : ""})`, res.status)
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error("failed to read image"))
    reader.readAsDataURL(blob)
  })
}

// Small/medium-tier URL builders with a fallback to the original — items
// created before the multi-size-image feature shipped (or not yet
// backfilled) have no derivative paths yet, so every display site falls
// back to the original rather than showing a broken image. The two tiers
// live under different roots (derivatives under ImagesRoot via imageUrl(),
// the original under MediaRoot via mediaFileUrl()), so the helper — not
// each call site — is what needs to know which root a given field resolves
// against.
export function librarySmallThumbnailUrl(item: Pick<LibraryItem, "thumbnail" | "thumbnailSmallPath">): string | null {
  if (item.thumbnailSmallPath) return imageUrl(item.thumbnailSmallPath)
  return item.thumbnail ? mediaFileUrl(item.thumbnail) : null
}

export function libraryMediumThumbnailUrl(item: Pick<LibraryItem, "thumbnail" | "thumbnailMediumPath">): string | null {
  if (item.thumbnailMediumPath) return imageUrl(item.thumbnailMediumPath)
  return item.thumbnail ? mediaFileUrl(item.thumbnail) : null
}

// Collection cover tiers all live under ImagesRoot already, so no
// mediaFileUrl() fallback is needed here — just fall back to the original
// cover path when the requested derivative isn't populated yet.
export function collectionSmallCoverUrl(c: Pick<Collection, "coverImagePath" | "coverImageSmallPath">): string | null {
  const p = c.coverImageSmallPath ?? c.coverImagePath
  return p ? imageUrl(p) : null
}

export function collectionMediumCoverUrl(c: Pick<Collection, "coverImagePath" | "coverImageMediumPath">): string | null {
  const p = c.coverImageMediumPath ?? c.coverImagePath
  return p ? imageUrl(p) : null
}

// The largest cover there is, for the fullscreen image viewer: the original tier (coverImagePath, at most
// CoverOriginalWidth wide), falling back to the smaller tiers for a collection that somehow has only those.
export function collectionLargestCoverUrl(
  c: Pick<Collection, "coverImagePath" | "coverImageMediumPath" | "coverImageSmallPath">,
): string | null {
  const p = c.coverImagePath ?? c.coverImageMediumPath ?? c.coverImageSmallPath
  return p ? imageUrl(p) : null
}

export function deleteLibraryItem(id: number, deleteFiles: boolean): Promise<void> {
  return request<void>(`/library/${id}?deleteFiles=${deleteFiles}`, { method: "DELETE" })
}

export function createGhostLibraryItem(payload: CreateGhostLibraryItemRequest): Promise<LibraryItem> {
  return request<LibraryItem>("/library/ghost", { method: "POST", body: JSON.stringify(payload) })
}

export function deleteLibraryItemFile(id: number, deleteThumbnail: boolean): Promise<void> {
  return request<void>(`/library/${id}/file?deleteThumbnail=${deleteThumbnail}`, { method: "DELETE" })
}

export function deleteLibraryItemThumbnail(id: number): Promise<void> {
  return request<void>(`/library/${id}/thumbnail`, { method: "DELETE" })
}

// With no argument the request has no body, exactly as before. The server answers 409 with
// `requiresConfirm` when the scan would ghost a large share of the library; resend with confirm=true
// to go ahead (see scanMissingConfirmInfo).
export function scanMissingLibraryFiles(confirm = false): Promise<ScanMissingLibraryFilesResult> {
  return request<ScanMissingLibraryFilesResult>("/library/scan-missing", {
    method: "POST",
    ...(confirm ? { body: JSON.stringify({ confirm: true }) } : {}),
  })
}

// The counts from scan-missing's "this would ghost a lot of the library" 409, or null for any other error.
export function scanMissingConfirmInfo(err: unknown): { scanned: number; wouldClear: number } | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.body?.requiresConfirm !== true) return null
  const { scanned, wouldClear } = err.body
  if (typeof scanned !== "number" || typeof wouldClear !== "number") return null
  return { scanned, wouldClear }
}

export function scanStrayFiles(): Promise<StrayFilesResult> {
  return request<StrayFilesResult>("/maintenance/stray-files")
}

export function deleteStrayFiles(paths: StrayFileRef[]): Promise<DeleteStrayFilesResult> {
  return request<DeleteStrayFilesResult>("/maintenance/stray-files/delete", {
    method: "POST",
    body: JSON.stringify({ paths }),
  })
}

export function bulkAssignTags(payload: BulkAssignTagsRequest): Promise<BulkAssignTagsResponse> {
  return request<BulkAssignTagsResponse>("/library/bulk-tags", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function bulkDeleteLibraryItems(payload: BulkDeleteLibraryItemsRequest): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/library/bulk-delete", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function bulkDeleteLibraryItemFiles(payload: BulkDeleteLibraryItemFilesRequest): Promise<BulkDeleteLibraryItemFilesResponse> {
  return request<BulkDeleteLibraryItemFilesResponse>("/library/bulk-delete-file", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function bulkRedownloadLibraryItems(payload: BulkRedownloadLibraryItemsRequest): Promise<BulkRedownloadResponse> {
  return request<BulkRedownloadResponse>("/library/bulk-redownload", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function bulkFetchLibraryThumbnails(
  payload: BulkFetchLibraryThumbnailsRequest,
): Promise<BulkFetchThumbnailsResponse> {
  return request<BulkFetchThumbnailsResponse>("/library/bulk-fetch-thumbnails", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function moveLibraryItem(id: number, payload: MoveLibraryItemRequest): Promise<void> {
  return request<void>(`/library/${id}/move`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

// Edits one or more library items. Each entry is applied independently; a single edit is a
// one-element list. Duplicate ids are a 400.
export function bulkUpdateLibraryItems(items: BulkUpdateLibraryItem[]): Promise<BulkResultsResponse<number>> {
  return postBulkResults<number>("/library/bulk-update", items, (chunk) => ({ items: chunk }))
}

export function updateLibraryItemProgress(id: number, payload: UpdateLibraryProgressRequest): Promise<void> {
  return request<void>(`/library/${id}/progress`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function refreshLibraryItemMetadata(id: number): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/refresh-metadata`, { method: "POST" })
}

export function probeLibraryItemMetadata(id: number): Promise<LibraryItemProbeResult> {
  return request<LibraryItemProbeResult>(`/library/${id}/probe-metadata`)
}

export function previewLibraryItemTrim(id: number, payload: TrimPreviewRequest): Promise<TrimPreviewResult> {
  return request<TrimPreviewResult>(`/library/${id}/trim/preview`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function acceptLibraryItemTrim(id: number, previewPath: string): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/trim/accept`, {
    method: "POST",
    body: JSON.stringify({ previewPath }),
  })
}

export function discardLibraryItemTrim(id: number, previewPath: string): Promise<void> {
  return request<void>(`/library/${id}/trim/discard`, {
    method: "POST",
    body: JSON.stringify({ previewPath }),
  })
}

export function fetchLibraryItemTrimFrames(id: number, start: number, end: number): Promise<TrimFramesResponse> {
  return request<TrimFramesResponse>(`/library/${id}/trim/frames?start=${start}&end=${end}`)
}

export function fetchLibraryItem(id: number, signal?: AbortSignal): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}`, { signal })
}

export function fetchWaveform(id: number, signal?: AbortSignal): Promise<Waveform> {
  return request<Waveform>(`/library/${id}/waveform`, { signal })
}

export function generateWaveform(id: number): Promise<GenerateWaveformsResult> {
  return request<GenerateWaveformsResult>(`/library/${id}/waveform`, { method: "POST" })
}

export function deleteWaveform(id: number): Promise<void> {
  return request<void>(`/library/${id}/waveform`, { method: "DELETE" })
}

export function bulkGenerateWaveforms(itemIds: number[]): Promise<GenerateWaveformsResult> {
  return request<GenerateWaveformsResult>("/library/bulk-waveform", { method: "POST", body: JSON.stringify({ itemIds }) })
}

export function bulkDeleteWaveforms(itemIds: number[]): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/library/bulk-delete-waveform", { method: "POST", body: JSON.stringify({ itemIds }) })
}

export function bulkGenerateTiers(req: {
  ids: number[]
  collectionIds: number[]
  heights: number[]
  quality: TierQuality
}): Promise<GenerateTiersResult> {
  return request<GenerateTiersResult>("/library/bulk-tiers", { method: "POST", body: JSON.stringify(req) })
}

export function bulkDeleteTiers(req: { ids: number[]; collectionIds: number[] }): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/library/bulk-delete-tiers", { method: "POST", body: JSON.stringify(req) })
}

export function deleteTiers(id: number): Promise<void> {
  return request<void>(`/library/${id}/tiers`, { method: "DELETE" })
}

export function cancelTiers(): Promise<void> {
  return request<void>("/library/tiers/cancel", { method: "POST" })
}

// A <video> source: served with range support, authenticated like /media-files.
export function tierFileUrl(id: number, height: number): string {
  return serverUrl(`/api/library/${id}/tiers/${height}`)
}

export function redownloadLibraryItem(id: number): Promise<{ id: number }> {
  return request<{ id: number }>(`/library/${id}/redownload`, { method: "POST" })
}

export function fetchRedownloadPreview(id: number, url: string): Promise<RedownloadPreview> {
  return request<RedownloadPreview>(`/library/${id}/redownload/preview-url?url=${encodeURIComponent(url)}`)
}

export function redownloadLibraryItemFromUrl(
  id: number,
  url: string,
  overwriteFields: RedownloadOverwriteField[],
): Promise<{ id: number }> {
  return request<{ id: number }>(`/library/${id}/redownload/from-url`, {
    method: "POST",
    body: JSON.stringify({ url, overwriteFields }),
  })
}

export function redownloadLibraryThumbnail(id: number): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/thumbnail/redownload`, { method: "POST" })
}

export function quickGrabLibraryThumbnail(id: number): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/thumbnail/quick-grab`, { method: "POST" })
}

// Picks the timestamps for a "choose from video" batch without extracting any
// frames, so the dialog can then fetch them one at a time and show progress.
// count/low/high override the Settings values for this call only.
export function fetchLibraryThumbnailTimestamps(
  id: number,
  params?: { count?: number; low?: number; high?: number; exclude?: number[] },
): Promise<{ timestamps: number[] }> {
  const search = new URLSearchParams()
  if (params?.count != null) search.set("count", String(params.count))
  if (params?.low != null) search.set("low", String(params.low))
  if (params?.high != null) search.set("high", String(params.high))
  if (params?.exclude?.length) search.set("exclude", params.exclude.join(","))
  const qs = search.toString()
  return request<{ timestamps: number[] }>(`/library/${id}/thumbnail/timestamps${qs ? `?${qs}` : ""}`)
}

export function fetchLibraryThumbnailCandidates(
  id: number,
  params?: { timestamps?: number[]; exclude?: number[] },
): Promise<{ candidates: ThumbnailCandidate[] }> {
  const search = new URLSearchParams()
  if (params?.timestamps?.length) search.set("timestamps", params.timestamps.join(","))
  if (params?.exclude?.length) search.set("exclude", params.exclude.join(","))
  const qs = search.toString()
  return request<{ candidates: ThumbnailCandidate[] }>(`/library/${id}/thumbnail/candidates${qs ? `?${qs}` : ""}`)
}

export function fetchLibraryItemMetadataPreview(id: number): Promise<LibraryItemMetadataPreview> {
  return request<LibraryItemMetadataPreview>(`/library/${id}/metadata-preview`)
}

export function setLibraryThumbnail(id: number, imageBase64: string): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/thumbnail`, {
    method: "POST",
    body: JSON.stringify({ imageBase64 }),
  })
}

// saveThumbnailToGallery saves an image to a library item's thumbnail
// gallery without touching its active thumbnail. Omit imageBase64 to save a
// copy of the item's current active thumbnail; pass it to save exact bytes
// already on hand instead (a picker candidate frame).
export function saveThumbnailToGallery(
  id: number,
  imageBase64?: string,
  timestampSeconds?: number | null,
): Promise<ThumbnailGalleryImage> {
  return request<ThumbnailGalleryImage>(`/library/${id}/thumbnail/gallery`, {
    method: "POST",
    body: imageBase64 ? JSON.stringify({ imageBase64, timestampSeconds: timestampSeconds ?? null }) : undefined,
  })
}

export function bulkSetGalleryFavorites(id: number, galleryIds: number[], isFavorite: boolean): Promise<BulkUpdatedResponse> {
  return postJSON<BulkUpdatedResponse>(`/library/${id}/thumbnail/gallery/bulk-favorite`, { galleryIds, isFavorite })
}

export function bulkDeleteGalleryImages(id: number, galleryIds: number[]): Promise<BulkDeleteResponse> {
  return postJSON<BulkDeleteResponse>(`/library/${id}/thumbnail/gallery/bulk-delete`, { galleryIds })
}

export function fetchThumbnailGallery(id: number): Promise<{ images: ThumbnailGalleryImage[] }> {
  return request<{ images: ThumbnailGalleryImage[] }>(`/library/${id}/thumbnail/gallery`)
}

export function applyThumbnailFromGallery(id: number, galleryId: number): Promise<LibraryItem> {
  return request<LibraryItem>(`/library/${id}/thumbnail/gallery/${galleryId}/apply`, { method: "POST" })
}

export function startFrameMatch(id: number, mode: FrameMatchMode): Promise<StartFrameMatchResponse> {
  return request<StartFrameMatchResponse>(`/library/${id}/thumbnail/match`, {
    method: "POST",
    body: JSON.stringify({ mode }),
  })
}

export function getFrameMatchStatus(jobId: string): Promise<FrameMatchStatus> {
  return request<FrameMatchStatus>(`/thumbnail-match/${jobId}`)
}

export function bulkStartFrameMatch(itemIds: number[], mode: FrameMatchMode): Promise<BulkFrameMatchResponse> {
  return request<BulkFrameMatchResponse>("/library/thumbnail/match/bulk", {
    method: "POST",
    body: JSON.stringify({ itemIds, mode }),
  })
}

export function fetchFrameMatchQueue(): Promise<FrameMatchQueueItem[]> {
  return request<FrameMatchQueueItem[]>("/frame-match/queue")
}

export function acceptFrameMatchQueueItem(id: number): Promise<LibraryItem> {
  return request<LibraryItem>(`/frame-match/queue/${id}/accept`, { method: "POST" })
}

export function discardFrameMatchQueueItem(id: number): Promise<void> {
  return request<void>(`/frame-match/queue/${id}`, { method: "DELETE" })
}

export function generateLibraryItemNFO(id: number): Promise<void> {
  return request<void>(`/library/${id}/nfo`, { method: "POST" })
}

export function fetchLibraryItemNFO(id: number): Promise<{ content: string }> {
  return request<{ content: string }>(`/library/${id}/nfo`)
}

export function bulkDeleteLibraryNFO(payload: BulkDeleteNFORequest): Promise<BulkDeleteNFOResponse> {
  return request<BulkDeleteNFOResponse>("/library/bulk-delete-nfo", { method: "POST", body: JSON.stringify(payload) })
}

export function fetchCollections(signal?: AbortSignal): Promise<Collection[]> {
  return request<Collection[]>("/collections", { signal })
}

export function createCollection(payload: CreateCollectionRequest): Promise<{ id: number }> {
  return request<{ id: number }>("/collections", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function updateCollection(id: number, payload: UpdateCollectionRequest): Promise<void> {
  return request<void>(`/collections/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export function deleteCollection(id: number): Promise<void> {
  return request<void>(`/collections/${id}`, { method: "DELETE" })
}

export function bulkDeleteCollections(payload: BulkDeleteRequest): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/collections/bulk-delete", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function fetchCollectionCoverCandidates(id: number): Promise<{ candidates: CollectionCoverCandidate[] }> {
  return request<{ candidates: CollectionCoverCandidate[] }>(`/collections/${id}/cover-candidates`)
}

export function setCollectionCover(id: number, payload: SetCollectionCoverRequest): Promise<{ coverImagePath: string }> {
  return request<{ coverImagePath: string }>(`/collections/${id}/cover`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function deleteCollectionCover(id: number): Promise<void> {
  return request<void>(`/collections/${id}/cover`, { method: "DELETE" })
}

export function fetchSettings(): Promise<Settings> {
  return request<Settings>("/settings")
}

export function updateSettings(payload: UpdateSettingsRequest): Promise<void> {
  return request<void>("/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export function rescanJellyfinLibrary(): Promise<void> {
  return request<void>("/jellyfin/rescan", { method: "POST" })
}

export function fetchYtDlpVersion(): Promise<YtDlpVersionInfo> {
  return request<YtDlpVersionInfo>("/ytdlp/version")
}

/** `warning` is set when yt-dlp was updated but the follow-up curl_cffi check failed (the update still succeeded). */
export function updateYtDlp(): Promise<{ version: string; warning?: string }> {
  return request<{ version: string; warning?: string }>("/ytdlp/update", { method: "POST" })
}

export function fetchImageBackfillStatus(): Promise<ImageBackfillStatus> {
  return request<ImageBackfillStatus>("/settings/backfill-images")
}

export function startImageBackfill(): Promise<ImageBackfillStatus> {
  return request<ImageBackfillStatus>("/settings/backfill-images", { method: "POST" })
}

export function fetchImportScan(): Promise<ScannedFile[]> {
  return request<ScannedFile[]>("/import/scan")
}

export function createImport(payload: ImportRequest): Promise<LibraryItem> {
  return request<LibraryItem>("/import", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function fetchHistory(): Promise<HistoryItem[]> {
  return request<HistoryItem[]>("/history")
}

export function fetchLogs(): Promise<LogEntry[]> {
  return request<LogEntry[]>("/logs")
}

export function fetchSystemEvents(params: SystemEventQuery): Promise<SystemEventsResponse> {
  const search = new URLSearchParams()
  if (params.levels && params.levels.length > 0) search.set("level", params.levels.join(","))
  if (params.categories && params.categories.length > 0) search.set("category", params.categories.join(","))
  if (params.q) search.set("q", params.q)
  if (params.from) search.set("from", params.from)
  if (params.to) search.set("to", params.to)
  if (params.sort) search.set("sort", params.sort)
  if (params.dir) search.set("dir", params.dir)
  if (params.page != null) search.set("page", String(params.page))
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize))
  const qs = search.toString()
  return request<SystemEventsResponse>(`/system-events${qs ? `?${qs}` : ""}`)
}

export function fetchSystemEventFacets(): Promise<SystemEventFacets> {
  return request<SystemEventFacets>("/system-events/facets")
}

export function deleteSystemEvents(payload: DeleteSystemEventsRequest): Promise<{ deleted: number }> {
  return request<{ deleted: number }>("/system-events", { method: "DELETE", body: JSON.stringify(payload) })
}

export function bulkRetryHistory(ids: number[]): Promise<BulkResultsResponse<number>> {
  return postBulkResults<number>("/history/bulk-retry", ids, (chunk) => ({ ids: chunk }))
}

export function bulkDeleteHistory(ids: number[]): Promise<BulkDeleteResponse> {
  return postJSON<BulkDeleteResponse>("/history/bulk-delete", { ids })
}

export function clearHistory(): Promise<{ deleted: number }> {
  return request<{ deleted: number }>("/history/clear", { method: "POST" })
}

export function clearDownloadLog(): Promise<{ deleted: number }> {
  return request<{ deleted: number }>("/downloads/clear-log", { method: "POST" })
}

export function fetchStats(signal?: AbortSignal): Promise<Stats> {
  return request<Stats>("/stats", { signal })
}

export function fetchLibraryGrowth(signal?: AbortSignal): Promise<LibraryGrowthPoint[]> {
  return request<LibraryGrowthPoint[]>("/stats/library-growth", { signal })
}

export function fetchResolutionBreakdown(signal?: AbortSignal): Promise<ResolutionBreakdownPoint[]> {
  return request<ResolutionBreakdownPoint[]>("/stats/resolution-breakdown", { signal })
}

export function exportSettingsBackup(password: string): Promise<BackupEnvelope> {
  return request<BackupEnvelope>("/backup/export/settings", {
    method: "POST",
    body: JSON.stringify({ password: password || undefined }),
  })
}

export function exportLibraryBackup(password: string): Promise<BackupEnvelope> {
  return request<BackupEnvelope>("/backup/export/library", {
    method: "POST",
    body: JSON.stringify({ password: password || undefined }),
  })
}

export function importSettingsBackup(data: string, password: string): Promise<BackupImportSettingsResult> {
  return request<BackupImportSettingsResult>("/backup/import/settings", {
    method: "POST",
    body: JSON.stringify({ data, password: password || undefined }),
  })
}

export function importLibraryBackup(
  data: string,
  password: string,
  mode?: LibraryImportMode,
): Promise<BackupImportLibraryResult> {
  return request<BackupImportLibraryResult>("/backup/import/library", {
    method: "POST",
    body: JSON.stringify({ data, password: password || undefined, mode }),
  })
}

export function previewLibraryImport(data: string, password: string): Promise<LibraryImportPreview> {
  return request<LibraryImportPreview>("/backup/preview/library", {
    method: "POST",
    body: JSON.stringify({ data, password: password || undefined }),
  })
}

export function fetchBackupHistory(): Promise<BackupHistoryEntry[]> {
  return request<BackupHistoryEntry[]>("/backup/history")
}

export function runManualBackup(): Promise<BackupHistoryEntry> {
  return request<BackupHistoryEntry>("/backup/run", { method: "POST" })
}

export function bulkDeleteBackups(ids: number[]): Promise<BulkDeleteResponse> {
  return postJSON<BulkDeleteResponse>("/backup/history/bulk-delete", { ids })
}

// Not request()-wrapped: this needs to be a real browser navigation (a plain
// <a href> click) so the server's Content-Disposition header triggers a
// native save, rather than a JS-intercepted fetch response. Includes the
// /api prefix explicitly since it bypasses request()'s auto-prefixing.
export function backupDownloadUrl(id: number): string {
  return serverUrl(`/api/backup/history/${id}/download`)
}

export function fetchBackupPreview(id: number): Promise<BackupContentPreview> {
  return request<BackupContentPreview>(`/backup/history/${id}/preview`)
}

export function restoreFullBackup(id: number, mode: LibraryImportMode): Promise<BackupRestoreFullResult> {
  return request<BackupRestoreFullResult>(`/backup/history/${id}/restore`, {
    method: "POST",
    body: JSON.stringify({ mode }),
  })
}

export function previewFullImport(data: string, password: string): Promise<FullImportPreview> {
  return request<FullImportPreview>("/backup/preview/full", {
    method: "POST",
    body: JSON.stringify({ data, password: password || undefined }),
  })
}

export function importFullBackup(
  data: string,
  password: string,
  mode: LibraryImportMode,
): Promise<BackupRestoreFullResult> {
  return request<BackupRestoreFullResult>("/backup/import/full", {
    method: "POST",
    body: JSON.stringify({ data, password: password || undefined, mode }),
  })
}

export function fetchTags(): Promise<Tag[]> {
  return request<Tag[]>("/tags")
}

export function createTag(payload: CreateTagRequest): Promise<{ id: number }> {
  return request<{ id: number }>("/tags", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function updateTag(id: number, payload: UpdateTagRequest): Promise<void> {
  return request<void>(`/tags/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export function deleteTag(id: number): Promise<void> {
  return request<void>(`/tags/${id}`, { method: "DELETE" })
}

export function bulkDeleteTags(payload: BulkDeleteRequest): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/tags/bulk-delete", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function fetchCompareList(): Promise<LibraryItem[]> {
  return request<LibraryItem[]>("/compare-list")
}

export function addToCompareList(payload: AddToCompareListRequest): Promise<void> {
  return request<void>("/compare-list", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function removeFromCompareList(id: number): Promise<void> {
  return request<void>(`/compare-list/${id}`, { method: "DELETE" })
}

export function clearCompareList(): Promise<void> {
  return request<void>("/compare-list", { method: "DELETE" })
}

export function fetchArtists(): Promise<Artist[]> {
  return request<Artist[]>("/artists")
}

export function createArtist(payload: CreateArtistRequest): Promise<{ id: number }> {
  return request<{ id: number }>("/artists", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function updateArtist(id: number, payload: UpdateArtistRequest): Promise<void> {
  return request<void>(`/artists/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export function deleteArtist(id: number): Promise<void> {
  return request<void>(`/artists/${id}`, { method: "DELETE" })
}

export function bulkDeleteArtists(payload: BulkDeleteRequest): Promise<BulkDeleteResponse> {
  return request<BulkDeleteResponse>("/artists/bulk-delete", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function fetchArtistImageCandidates(artistId: number): Promise<{ candidates: ArtistImageCandidate[] }> {
  return request<{ candidates: ArtistImageCandidate[] }>(`/artists/${artistId}/image-candidates`)
}

export function fetchArtistImages(artistId: number): Promise<ArtistImage[]> {
  return request<ArtistImage[]>(`/artists/${artistId}/images`)
}

export function addArtistImage(artistId: number, payload: SetArtistImageRequest): Promise<ArtistImage> {
  return request<ArtistImage>(`/artists/${artistId}/images`, {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function deleteArtistImage(artistId: number, imageId: number): Promise<void> {
  return request<void>(`/artists/${artistId}/images/${imageId}`, { method: "DELETE" })
}

export function selectArtistImage(artistId: number, imageId: number): Promise<void> {
  return request<void>(`/artists/${artistId}/images/${imageId}/select`, { method: "POST" })
}

export function clearArtistSelectedImage(artistId: number): Promise<void> {
  return request<void>(`/artists/${artistId}/selected-image`, { method: "DELETE" })
}

export function listSubscriptions(): Promise<Subscription[]> {
  return request<Subscription[]>("/subscriptions")
}

export function createSubscription(payload: CreateSubscriptionRequest): Promise<Subscription> {
  return request<Subscription>("/subscriptions", {
    method: "POST",
    body: JSON.stringify(payload),
  })
}

export function updateSubscription(id: number, payload: UpdateSubscriptionRequest): Promise<Subscription> {
  return request<Subscription>(`/subscriptions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  })
}

export function bulkDeleteSubscriptions(ids: number[]): Promise<BulkDeleteResponse> {
  return postJSON<BulkDeleteResponse>("/subscriptions/bulk-delete", { ids })
}

export function checkSubscriptionNow(id: number): Promise<CheckSubscriptionResult> {
  return request<CheckSubscriptionResult>(`/subscriptions/${id}/check`, { method: "POST" })
}

export function listSubscriptionEntries(id: number): Promise<SubscriptionEntry[]> {
  return request<SubscriptionEntry[]>(`/subscriptions/${id}/entries`)
}

export function bulkAddSubscriptionEntries(
  id: number,
  sourceIds: string[],
  mode: AddSubscriptionEntryMode,
): Promise<BulkResultsResponse<string>> {
  return postBulkResults<string>(`/subscriptions/${id}/entries/bulk-add`, sourceIds, (chunk) => ({ sourceIds: chunk, mode }))
}

export function bulkMarkSubscriptionEntriesSeen(id: number, sourceIds: string[]): Promise<BulkUpdatedResponse> {
  return postJSON<BulkUpdatedResponse>(`/subscriptions/${id}/entries/bulk-seen`, { sourceIds })
}

export function bulkUnlinkSubscriptionEntries(id: number, sourceIds: string[]): Promise<BulkUpdatedResponse> {
  return postJSON<BulkUpdatedResponse>(`/subscriptions/${id}/entries/bulk-unlink`, { sourceIds })
}

export function linkSubscriptionEntry(id: number, sourceId: string, libraryItemId: number): Promise<void> {
  return request<void>(`/subscriptions/${id}/entries/${encodeURIComponent(sourceId)}/link`, {
    method: "POST",
    body: JSON.stringify({ libraryItemId }),
  })
}

export interface ThumbnailEnhancementHistoryParams {
  q?: string
  status?: string
  trigger?: string
  mode?: string
  page?: number
}

export function listThumbnailEnhancementHistory(
  params: ThumbnailEnhancementHistoryParams = {},
): Promise<ThumbnailEnhancementHistoryListResponse> {
  const search = new URLSearchParams()
  if (params.q) search.set("q", params.q)
  if (params.status) search.set("status", params.status)
  if (params.trigger) search.set("trigger", params.trigger)
  if (params.mode) search.set("mode", params.mode)
  if (params.page) search.set("page", String(params.page))
  const qs = search.toString()
  return request<ThumbnailEnhancementHistoryListResponse>(
    `/thumbnail-enhancement/history${qs ? `?${qs}` : ""}`,
  )
}

export function runThumbnailEnhancementNow(): Promise<RunThumbnailEnhancementResult> {
  return request<RunThumbnailEnhancementResult>("/thumbnail-enhancement/run", { method: "POST" })
}

// listThumbnailUpscalers tests against whatever URL/username/password are
// passed in — not necessarily saved yet — so the Settings tab's "Load
// models" button works before the form has been saved.
export function listThumbnailUpscalers(url: string, username: string, password: string): Promise<string[]> {
  return request<{ upscalers: string[] }>("/thumbnail-enhancement/upscalers", {
    method: "POST",
    body: JSON.stringify({ url, username, password }),
  }).then((r) => r.upscalers)
}

export function getThumbnailEnhancementStatus(): Promise<ThumbnailEnhancementStatus> {
  return request<ThumbnailEnhancementStatus>("/thumbnail-enhancement/status")
}

export function getProxyStatus(): Promise<ProxyStatus> {
  return request<ProxyStatus>("/proxy/status")
}

export function listThumbnailEnhancementEligible(): Promise<ThumbnailEnhancementEligibleItem[]> {
  return request<ThumbnailEnhancementEligibleItem[]>("/thumbnail-enhancement/eligible")
}

export function enhanceThumbnailItems(itemIds: number[]): Promise<RunThumbnailEnhancementResult> {
  return request<RunThumbnailEnhancementResult>("/thumbnail-enhancement/items/bulk-run", {
    method: "POST",
    body: JSON.stringify({ itemIds }),
  })
}

// upscaleThumbnailItems upscales per the configured scaling (factor or target size), with no minimum-dimension
// gate — the Library's single-item "Upscale Thumbnail…" entry and the bulk toolbar action both call this.
// The response's skippedAtTarget counts items already at or above the target size (target-size scaling only).
export function upscaleThumbnailItems(itemIds: number[]): Promise<RunThumbnailEnhancementResult> {
  return request<RunThumbnailEnhancementResult>("/thumbnail-enhancement/items/bulk-upscale", {
    method: "POST",
    body: JSON.stringify({ itemIds }),
  })
}

// sharpenThumbnailItems runs a denoise/detail-only pass (no resize) — the
// Library toolbar's "Sharpen Thumbnail(s)…" bulk action and an item's
// single-item "Sharpen Thumbnail" menu entry both call this.
export function sharpenThumbnailItems(itemIds: number[]): Promise<RunThumbnailEnhancementResult> {
  return request<RunThumbnailEnhancementResult>("/thumbnail-enhancement/items/bulk-sharpen", {
    method: "POST",
    body: JSON.stringify({ itemIds }),
  })
}

export function revertThumbnailOriginal(id: number): Promise<void> {
  return request<void>(`/thumbnail-enhancement/items/${id}/revert`, { method: "POST" })
}

export function deleteThumbnailOriginal(id: number): Promise<void> {
  return request<void>(`/thumbnail-enhancement/items/${id}/original`, { method: "DELETE" })
}

export function bulkDeleteThumbnailOriginals(itemIds: number[]): Promise<BulkThumbnailOriginalsResponse> {
  return request<BulkThumbnailOriginalsResponse>("/thumbnail-enhancement/items/bulk-keep-enhanced", {
    method: "POST",
    body: JSON.stringify({ itemIds }),
  })
}

export function bulkRevertThumbnailOriginals(itemIds: number[]): Promise<BulkThumbnailOriginalsResponse> {
  return request<BulkThumbnailOriginalsResponse>("/thumbnail-enhancement/items/bulk-keep-original", {
    method: "POST",
    body: JSON.stringify({ itemIds }),
  })
}

export function deleteThumbnailEnhancementHistoryEntry(id: number): Promise<void> {
  return request<void>(`/thumbnail-enhancement/history/${id}`, { method: "DELETE" })
}

export function bulkDeleteThumbnailEnhancementHistoryEntries(ids: number[]): Promise<{ deleted: number }> {
  return request<{ deleted: number }>("/thumbnail-enhancement/history/bulk-delete", {
    method: "POST",
    body: JSON.stringify({ ids }),
  })
}

export function clearThumbnailEnhancementHistory(): Promise<{ deleted: number }> {
  return request<{ deleted: number }>("/thumbnail-enhancement/history/clear", { method: "POST" })
}

export function listHostActions(): Promise<HostAction[]> {
  return request<HostAction[]>("/actions")
}

export function runHostAction(id: string): Promise<RunHostActionResult> {
  return request<RunHostActionResult>(`/actions/${encodeURIComponent(id)}/run`, { method: "POST" })
}
