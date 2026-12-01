import { ActivepiecesError, ErrorCode, isNil, isObject, tryCatch } from '@activepieces/core-utils'
import { AiToolProvider, SearxngToolConfig } from '@activepieces/shared'
import { isAxiosError } from 'axios'
import { safeHttp } from './safe-http'

async function search({ tool, query, maxResults, timeoutMs, signal }: {
    tool: WebSearchTool
    query: string
    maxResults: number
    timeoutMs: number
    signal?: AbortSignal
}): Promise<WebSearchApiResult> {
    if (tool.provider === AiToolProvider.SEARXNG) {
        return searchSearxng({ tool, query, maxResults, timeoutMs, signal })
    }
    return searchTavily({ apiKey: tool.apiKey ?? '', query, maxResults, timeoutMs, signal })
}

async function searchTavily({ apiKey, query, maxResults, timeoutMs, signal }: {
    apiKey: string
    query: string
    maxResults: number
    timeoutMs: number
    signal?: AbortSignal
}): Promise<WebSearchApiResult> {
    const response = await safeHttp.axios.post('https://api.tavily.com/search', {
        query,
        max_results: maxResults,
        include_answer: true,
        search_depth: 'basic',
    }, {
        signal,
        timeout: timeoutMs,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    })
    const body = isObject(response.data) ? response.data : {}
    return {
        answer: typeof body['answer'] === 'string' ? body['answer'] : undefined,
        results: toResults({ raw: body['results'] }),
    }
}

async function searchSearxng({ tool, query, maxResults, timeoutMs, signal }: {
    tool: WebSearchTool
    query: string
    maxResults: number
    timeoutMs: number
    signal?: AbortSignal
}): Promise<WebSearchApiResult> {
    const config = SearxngToolConfig.safeParse(tool.config)
    if (!config.success) {
        throw searchError('SearXNG needs a valid base URL.')
    }
    const baseUrl = trimTrailingSlashes({ url: config.data.baseUrl })
    const { data: response, error } = await tryCatch(() => safeHttp.axios.get<unknown>(`${baseUrl}/search`, {
        params: { q: query, format: 'json' },
        signal,
        timeout: timeoutMs,
        maxContentLength: MAX_RESPONSE_BYTES,
        headers: {
            Accept: 'application/json, text/html;q=0.9',
            'Accept-Encoding': 'gzip, deflate',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': SEARXNG_USER_AGENT,
            ...(isNil(tool.apiKey) || tool.apiKey === '' ? {} : { Authorization: `Bearer ${tool.apiKey}` }),
        },
    }))
    if (!isNil(error)) {
        throw searxngError({ error, baseUrl })
    }
    const body = response?.data
    if (!isObject(body) || !Array.isArray(body['results'])) {
        throw searchError(jsonDisabledMessage({ baseUrl }))
    }
    const answers = Array.isArray(body['answers']) ? body['answers'].flatMap(answerText) : []
    return {
        answer: answers.length > 0 ? answers.join('\n') : undefined,
        results: toResults({ raw: body['results'] }).slice(0, maxResults),
    }
}

function answerText(answer: unknown): string[] {
    if (typeof answer === 'string') {
        return [answer]
    }
    return isObject(answer) && typeof answer['answer'] === 'string' ? [answer['answer']] : []
}

function toResults({ raw }: { raw: unknown }): WebSearchApiResult['results'] {
    const rows = Array.isArray(raw) ? raw : []
    return rows.map((row) => {
        const item = isObject(row) ? row : {}
        return {
            title: typeof item['title'] === 'string' ? item['title'] : '',
            url: typeof item['url'] === 'string' ? item['url'] : '',
            content: typeof item['content'] === 'string' ? item['content'] : '',
        }
    })
}

function searxngError({ error, baseUrl }: { error: unknown, baseUrl: string }): ActivepiecesError {
    if (safeHttp.isSsrfFilterError(error)) {
        return searchError(`Activepieces blocked the request to ${baseUrl} because it points to a private or internal address. Add that IP or CIDR range to AP_SSRF_ALLOW_LIST on the app and the worker.`)
    }
    const status = isAxiosError(error) ? error.response?.status : undefined
    switch (status) {
        case 401:
            return searchError(`SearXNG at ${baseUrl} rejected the API key.`)
        case 403:
            return searchError(jsonDisabledMessage({ baseUrl }))
        case 429:
            return searchError(`The SearXNG limiter at ${baseUrl} blocked the request. Add the Activepieces server IP to pass_ip in limiter.toml, or turn the limiter off.`)
    }
    const detail = error instanceof Error ? error.message : String(error)
    return searchError(`Could not reach SearXNG at ${baseUrl}: ${detail}`)
}

function jsonDisabledMessage({ baseUrl }: { baseUrl: string }): string {
    return `SearXNG at ${baseUrl} did not return JSON. Turn on json under search.formats in its settings.yml.`
}

function searchError(message: string): ActivepiecesError {
    return new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message } })
}

function trimTrailingSlashes({ url }: { url: string }): string {
    let end = url.length
    while (end > 0 && url[end - 1] === '/') {
        end--
    }
    return url.slice(0, end)
}

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024
const SEARXNG_USER_AGENT = 'Mozilla/5.0 (compatible; Activepieces/1.0)'

export const webSearchApi = { search }

export type WebSearchTool = {
    provider: string
    apiKey?: string
    config?: Record<string, unknown>
}

export type WebSearchApiResult = {
    answer?: string
    results: { title: string, url: string, content: string }[]
}
