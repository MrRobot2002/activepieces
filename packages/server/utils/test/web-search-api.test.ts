import { ActivepiecesError } from '@activepieces/core-utils'
import { AiToolProvider } from '@activepieces/shared'
import { AxiosError, AxiosHeaders } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeHttp } from '../src/safe-http'
import { webSearchApi } from '../src/web-search-api'

const mockGet = vi.fn()

function useFakeAxios(): void {
    vi.spyOn(safeHttp.axios, 'get').mockImplementation(mockGet)
}

function httpError({ status }: { status: number }): AxiosError {
    return new AxiosError('failed', String(status), undefined, undefined, {
        status,
        statusText: '',
        data: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
    })
}

async function searchSearxng({ apiKey }: { apiKey?: string } = {}): Promise<Awaited<ReturnType<typeof webSearchApi.search>>> {
    return webSearchApi.search({
        tool: { provider: AiToolProvider.SEARXNG, apiKey, config: { baseUrl: 'http://10.0.0.5:8080/' } },
        query: 'activepieces',
        maxResults: 2,
        timeoutMs: 1_000,
    })
}

async function errorMessageOf(promise: Promise<unknown>): Promise<string> {
    const error = await promise.then(() => undefined, (e: unknown) => e)
    expect(error).toBeInstanceOf(ActivepiecesError)
    return error instanceof ActivepiecesError && error.error.code === 'VALIDATION' ? error.error.params.message : ''
}

describe('webSearchApi.search with SearXNG', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        mockGet.mockReset()
    })

    it('calls /search with format=json and maps the top results and answers', async () => {
        useFakeAxios()
        mockGet.mockResolvedValue({
            data: {
                answers: ['Activepieces is open source.', { answer: 'Founded 2022.' }],
                results: [
                    { title: 'Home', url: 'https://www.activepieces.com', content: 'Automation', engine: 'google' },
                    { title: 'Docs', url: 'https://docs.activepieces.com', content: 'Guides' },
                    { title: 'Third', url: 'https://example.com', content: 'Cut' },
                ],
            },
        })

        const result = await searchSearxng()

        expect(mockGet).toHaveBeenCalledWith('http://10.0.0.5:8080/search', expect.objectContaining({ params: { q: 'activepieces', format: 'json' } }))
        expect(result).toEqual({
            answer: 'Activepieces is open source.\nFounded 2022.',
            results: [
                { title: 'Home', url: 'https://www.activepieces.com', content: 'Automation' },
                { title: 'Docs', url: 'https://docs.activepieces.com', content: 'Guides' },
            ],
        })
    })

    it('sends the key as a Bearer header only when one is set', async () => {
        useFakeAxios()
        mockGet.mockResolvedValue({ data: { results: [] } })

        await searchSearxng({ apiKey: 'proxy-key' })
        await searchSearxng()

        expect(mockGet.mock.calls[0][1].headers.Authorization).toBe('Bearer proxy-key')
        expect(mockGet.mock.calls[1][1].headers).not.toHaveProperty('Authorization')
    })

    it('passes with no results', async () => {
        useFakeAxios()
        mockGet.mockResolvedValue({ data: { results: [] } })

        expect(await searchSearxng()).toEqual({ answer: undefined, results: [] })
    })

    it('says to turn on JSON when SearXNG answers 403', async () => {
        useFakeAxios()
        mockGet.mockRejectedValue(httpError({ status: 403 }))

        expect(await errorMessageOf(searchSearxng())).toContain('search.formats')
    })

    it('says to turn on JSON when SearXNG answers with HTML', async () => {
        useFakeAxios()
        mockGet.mockResolvedValue({ data: '<html></html>' })

        expect(await errorMessageOf(searchSearxng())).toContain('search.formats')
    })

    it('points at the limiter on 429', async () => {
        useFakeAxios()
        mockGet.mockRejectedValue(httpError({ status: 429 }))

        expect(await errorMessageOf(searchSearxng())).toContain('limiter.toml')
    })

    it('names AP_SSRF_ALLOW_LIST when the address is blocked', async () => {
        useFakeAxios()
        mockGet.mockRejectedValue(new Error('DNS lookup 10.0.0.5(family:4, host:10.0.0.5) is not allowed. Because, It is private IP address.'))

        expect(await errorMessageOf(searchSearxng())).toContain('AP_SSRF_ALLOW_LIST')
    })

    it('refuses a config without a valid base URL', async () => {
        const search = webSearchApi.search({ tool: { provider: AiToolProvider.SEARXNG, config: { baseUrl: 'not a url' } }, query: 'q', maxResults: 1, timeoutMs: 1_000 })

        expect(await errorMessageOf(search)).toContain('base URL')
    })
})
