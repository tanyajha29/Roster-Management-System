import type { ApiErrorDetail, ApiSuccessResponse } from './types'

const TOKEN_KEY = 'datastraw-auth-token'

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim()
  if (!configured) {
    throw new Error(
      'Missing NEXT_PUBLIC_API_BASE_URL environment variable. Configure it to your backend API base URL (e.g. https://roster-management-system.ethiodeploy.app/api/v1).',
    )
  }
  const normalized = configured.replace(/\/+$/, '')
  return normalized.endsWith('/api/v1') ? normalized : `${normalized}/api/v1`
}

function buildEndpointUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const cleanPath =
    normalizedPath === '/api/v1'
      ? ''
      : normalizedPath.startsWith('/api/v1/')
        ? normalizedPath.slice('/api/v1'.length)
        : normalizedPath
  return `${getApiBaseUrl()}${cleanPath}`
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null
  return window.localStorage.getItem(TOKEN_KEY) || window.sessionStorage.getItem(TOKEN_KEY)
}

export function setStoredToken(token: string | null, remember = true): void {
  if (typeof window === 'undefined') return
  window.localStorage.removeItem(TOKEN_KEY)
  window.sessionStorage.removeItem(TOKEN_KEY)
  if (token) {
    if (remember) window.localStorage.setItem(TOKEN_KEY, token)
    else window.sessionStorage.setItem(TOKEN_KEY, token)
  }
}

type UnauthorizedListener = () => void
const unauthorizedListeners = new Set<UnauthorizedListener>()

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener)
  return () => {
    unauthorizedListeners.delete(listener)
  }
}

export class ApiClientError extends Error {
  public readonly status: number
  public readonly code: string
  public readonly details: ApiErrorDetail[]
  public readonly requestId?: string

  constructor(
    status: number,
    code: string,
    message: string,
    details: ApiErrorDetail[] = [],
    requestId?: string,
  ) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.code = code
    this.details = details
    this.requestId = requestId
  }
}

const inflightGetRequests = new Map<string, Promise<unknown>>()

export function buildQueryString(params?: Record<string, string | number | boolean | undefined | null>): string {
  if (!params) return ''
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v))
    }
  }
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export async function apiRequest<T, M = { pagination?: { page: number; limit: number; total: number; totalPages: number } }>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
    body?: unknown
    signal?: AbortSignal
    dedupe?: boolean
    skipAuth?: boolean
  } = {},
): Promise<ApiSuccessResponse<T, M>> {
  const method = options.method ?? 'GET'
  const url = buildEndpointUrl(path)
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData

  const execute = async (): Promise<ApiSuccessResponse<T, M>> => {
    const headers: Record<string, string> = {}
    if (!isFormData && options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    const token = options.skipAuth ? null : getStoredToken()
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
    }

    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers,
        body:
          options.body === undefined
            ? undefined
            : isFormData
              ? (options.body as FormData)
              : JSON.stringify(options.body),
        signal: options.signal,
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err
      }
      throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach backend API server. Verify backend is running.')
    }

    const contentType = response.headers.get('content-type') || ''
    let payload: Record<string, unknown> | null = null
    if (contentType.includes('application/json')) {
      payload = (await response.json().catch(() => null)) as Record<string, unknown> | null
    }

    if (!response.ok) {
      const errObj = (payload?.error ?? {}) as {
        code?: string
        message?: string
        details?: ApiErrorDetail[]
        requestId?: string
      }
      const code = errObj.code || (response.status === 401 ? 'UNAUTHENTICATED' : 'INTERNAL')
      const message =
        errObj.message ||
        (response.status === 423
          ? 'Resource is locked'
          : response.status >= 500
            ? 'Server error occurred while processing request'
            : `Request failed with status ${response.status}`)

      if (response.status === 401 && !options.skipAuth) {
        setStoredToken(null)
        unauthorizedListeners.forEach((fn) => fn())
      }

      throw new ApiClientError(response.status, code, message, errObj.details ?? [], errObj.requestId)
    }

    return (payload ?? { data: null, meta: {} }) as unknown as ApiSuccessResponse<T, M>
  }

  if (method === 'GET' && options.dedupe !== false && !options.signal) {
    const key = `${method}:${url}:${getStoredToken() ?? 'anon'}`
    const existing = inflightGetRequests.get(key)
    if (existing) {
      return existing as Promise<ApiSuccessResponse<T, M>>
    }
    const promise = execute().finally(() => {
      inflightGetRequests.delete(key)
    })
    inflightGetRequests.set(key, promise)
    return promise
  }

  return execute()
}

export async function apiDownloadBlob(path: string, fallbackFilename: string): Promise<void> {
  const url = buildEndpointUrl(path)
  const token = getStoredToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`

  const response = await fetch(url, { headers })
  if (!response.ok) {
    throw new ApiClientError(response.status, 'DOWNLOAD_FAILED', `Download failed (${response.status})`)
  }
  const blob = await response.blob()
  const disp = response.headers.get('content-disposition') || ''
  const match = /filename="?([^"]+)"?/i.exec(disp)
  const fileName = match?.[1] || fallbackFilename

  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(href)
}
