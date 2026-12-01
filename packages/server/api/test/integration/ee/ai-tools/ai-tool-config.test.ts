import { ActivepiecesError, AIProviderName, ErrorCode } from '@activepieces/core-utils'
import { webSearchApi } from '@activepieces/server-utils'
import { AiToolCapability, AiToolProvider, DefaultProjectRole } from '@activepieces/shared'
import { FastifyInstance } from 'fastify'
import { StatusCodes } from 'http-status-codes'
import { aiToolConfigService } from '../../../../src/app/ai/ai-tool-config-service'
import { db } from '../../../helpers/db'
import { mockAndSaveAIProvider } from '../../../helpers/mocks'
import { createMemberContext, createTestContext, TestContext } from '../../../helpers/test-context'
import { setupTestEnvironment, teardownTestEnvironment } from '../../../helpers/test-setup'

let app: FastifyInstance | null = null
let ctx: TestContext

beforeAll(async () => {
    app = await setupTestEnvironment()
})

afterAll(async () => {
    await teardownTestEnvironment()
})

beforeEach(async () => {
    ctx = await createTestContext(app!)
})

describe('AI Tools API', () => {
    describe('POST /v1/ai-tools (upsert)', () => {
        it('should create a capability config and encrypt the api key', async () => {
            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
                auth: { apiKey: 'super-secret-tavily-key' },
                enabled: true,
            })

            expect(response?.statusCode).toBe(StatusCodes.OK)

            const saved = await db.findOneBy('ai_tool_config', {
                platformId: ctx.platform.id,
                capability: AiToolCapability.WEB_SEARCH,
            })
            expect(saved).toBeDefined()
            expect((saved as any).provider).toBe(AiToolProvider.TAVILY)
            expect((saved as any).enabled).toBe(true)
            expect((saved as any).auth.iv).toBeDefined()
            expect((saved as any).auth.data).toBeDefined()
            expect(JSON.stringify((saved as any).auth)).not.toContain(
                'super-secret-tavily-key',
            )
        })

        it('should replace the existing config for the same capability (one per capability)', async () => {
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SCRAPING,
                provider: AiToolProvider.FIRECRAWL,
                auth: { apiKey: 'first-key' },
            })
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SCRAPING,
                provider: AiToolProvider.APIFY,
                auth: { apiKey: 'second-key' },
            })

            const response = await ctx.get('/v1/ai-tools')
            const body = response?.json()
            const scrapingConfigs = body.filter(
                (c: any) => c.capability === AiToolCapability.WEB_SCRAPING,
            )
            expect(scrapingConfigs).toHaveLength(1)
            expect(scrapingConfigs[0].provider).toBe(AiToolProvider.APIFY)
        })
    })

    describe('using an AI provider as the source', () => {
        it('saves a web search choice for a provider that searches and serves every project', async () => {
            const aiProvider = await mockAndSaveAIProvider({ platformId: ctx.platform.id, provider: AIProviderName.GOOGLE, projectScope: 'all' })

            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.AI_PROVIDER,
                config: { aiProviderId: aiProvider.id },
            })

            expect(response?.statusCode).toBe(StatusCodes.OK)
            const choices = await aiToolConfigService(app!.log).getProviderChoices({ platformId: ctx.platform.id })
            expect(choices.webSearch).toEqual({ aiProviderId: aiProvider.id })
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webSearch).toBeUndefined()
        })

        it.each([
            { name: 'a key limited to some projects', provider: AIProviderName.GOOGLE, projectScope: 'selected' as const, capability: AiToolCapability.WEB_SEARCH },
            { name: 'a provider without web search', provider: AIProviderName.DEEPSEEK, projectScope: 'all' as const, capability: AiToolCapability.WEB_SEARCH },
            { name: 'an image choice with no model', provider: AIProviderName.GOOGLE, projectScope: 'all' as const, capability: AiToolCapability.IMAGE_GENERATION },
        ])('rejects $name', async ({ provider, projectScope, capability }) => {
            const aiProvider = await mockAndSaveAIProvider({ platformId: ctx.platform.id, provider, projectScope })

            const response = await ctx.post('/v1/ai-tools', {
                capability,
                provider: AiToolProvider.AI_PROVIDER,
                config: { aiProviderId: aiProvider.id },
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
        })

        it('rejects a key from another platform', async () => {
            const otherCtx = await createTestContext(app!)
            const foreignProvider = await mockAndSaveAIProvider({ platformId: otherCtx.platform.id, provider: AIProviderName.GOOGLE, projectScope: 'all' })

            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.AI_PROVIDER,
                config: { aiProviderId: foreignProvider.id },
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
        })

        it('still needs an API key for a dedicated service', async () => {
            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
        })

        it('needs an API key to switch from a provider choice to a dedicated service', async () => {
            const aiProvider = await mockAndSaveAIProvider({ platformId: ctx.platform.id, provider: AIProviderName.GOOGLE, projectScope: 'all' })
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.AI_PROVIDER,
                config: { aiProviderId: aiProvider.id },
            })
            const [saved] = await aiToolConfigService(app!.log).list(ctx.platform.id)

            const response = await ctx.post(`/v1/ai-tools/${saved.id}`, {
                provider: AiToolProvider.TAVILY,
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
        })
    })

    describe('SearXNG', () => {
        afterEach(() => {
            vi.restoreAllMocks()
        })

        it('saves without a key after a test search and resolves for chat', async () => {
            const search = vi.spyOn(webSearchApi, 'search').mockResolvedValue({ results: [] })

            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
                config: { baseUrl: 'http://10.0.0.5:8080' },
            })

            expect(response?.statusCode).toBe(StatusCodes.OK)
            expect(search).toHaveBeenCalledOnce()
            const listed = (await ctx.get('/v1/ai-tools'))?.json()
            expect(listed[0]).toMatchObject({ provider: AiToolProvider.SEARXNG, hasApiKey: false })
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webSearch).toEqual({ provider: AiToolProvider.SEARXNG, config: { baseUrl: 'http://10.0.0.5:8080' } })
        })

        it('keeps the saved key when the base URL changes without one', async () => {
            const search = vi.spyOn(webSearchApi, 'search').mockResolvedValue({ results: [] })
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
                auth: { apiKey: 'proxy-key' },
                config: { baseUrl: 'http://10.0.0.5:8080' },
            })

            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
                config: { baseUrl: 'http://10.0.0.6:8080' },
            })

            expect(search.mock.calls[1][0].tool.apiKey).toBe('proxy-key')
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webSearch?.apiKey).toBe('proxy-key')
        })

        it('does not send a Tavily key to SearXNG when switching services', async () => {
            const search = vi.spyOn(webSearchApi, 'search').mockResolvedValue({ results: [] })
            const saved = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
                auth: { apiKey: 'tavily-key' },
            })
            expect(saved?.statusCode).toBe(StatusCodes.OK)
            const [config] = (await ctx.get('/v1/ai-tools'))?.json()

            const response = await ctx.post(`/v1/ai-tools/${config.id}`, {
                provider: AiToolProvider.SEARXNG,
                config: { baseUrl: 'http://10.0.0.5:8080' },
            })

            expect(response?.statusCode).toBe(StatusCodes.OK)
            expect(search.mock.calls[0][0].tool.apiKey).toBeUndefined()
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webSearch?.apiKey).toBeUndefined()
        })

        it('needs a new key to switch from SearXNG to a service with its own key', async () => {
            vi.spyOn(webSearchApi, 'search').mockResolvedValue({ results: [] })
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
                auth: { apiKey: 'proxy-key' },
                config: { baseUrl: 'http://10.0.0.5:8080' },
            })
            const [config] = (await ctx.get('/v1/ai-tools'))?.json()

            const response = await ctx.post(`/v1/ai-tools/${config.id}`, { provider: AiToolProvider.TAVILY })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webSearch).toMatchObject({ provider: AiToolProvider.SEARXNG, apiKey: 'proxy-key' })
        })

        it('rejects a missing base URL', async () => {
            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
        })

        it('shows why the test search failed and saves nothing', async () => {
            vi.spyOn(webSearchApi, 'search').mockRejectedValue(new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'Turn on json under search.formats' } }))

            const response = await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.SEARXNG,
                config: { baseUrl: 'http://10.0.0.5:8080' },
            })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
            expect(response?.json().params.message).toContain('search.formats')
            expect((await ctx.get('/v1/ai-tools'))?.json()).toHaveLength(0)
        })
    })

    describe('switching between services with their own keys', () => {
        it('needs a new key to switch from Firecrawl to Apify', async () => {
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SCRAPING,
                provider: AiToolProvider.FIRECRAWL,
                auth: { apiKey: 'firecrawl-key' },
            })
            const [config] = (await ctx.get('/v1/ai-tools'))?.json()

            const response = await ctx.post(`/v1/ai-tools/${config.id}`, { provider: AiToolProvider.APIFY })

            expect(response?.statusCode).toBe(StatusCodes.CONFLICT)
            const tools = await aiToolConfigService(app!.log).getEnabledTools({ platformId: ctx.platform.id })
            expect(tools.webScraping).toMatchObject({ provider: AiToolProvider.FIRECRAWL, apiKey: 'firecrawl-key' })
        })
    })

    describe('GET /v1/ai-tools (list)', () => {
        it('should list configs without exposing the api key', async () => {
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.IMAGE_GENERATION,
                provider: AiToolProvider.FAL,
                auth: { apiKey: 'fal-secret' },
            })

            const response = await ctx.get('/v1/ai-tools')
            expect(response?.statusCode).toBe(StatusCodes.OK)
            const body = response?.json()

            const config = body.find(
                (c: any) => c.capability === AiToolCapability.IMAGE_GENERATION,
            )
            expect(config).toBeDefined()
            expect(config.hasApiKey).toBe(true)
            expect(config.auth).toBeUndefined()
            expect(JSON.stringify(body)).not.toContain('fal-secret')
        })
    })

    describe('POST /v1/ai-tools/:id (update)', () => {
        it('should toggle the enabled flag without re-sending the key', async () => {
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
                auth: { apiKey: 'keep-me' },
                enabled: true,
            })
            const created = await db.findOneBy('ai_tool_config', {
                platformId: ctx.platform.id,
                capability: AiToolCapability.WEB_SEARCH,
            })

            const response = await ctx.post(`/v1/ai-tools/${(created as any).id}`, {
                enabled: false,
            })
            expect(response?.statusCode).toBe(StatusCodes.OK)

            const updated = await db.findOneBy('ai_tool_config', {
                id: (created as any).id,
            })
            expect((updated as any).enabled).toBe(false)
            expect(JSON.stringify((updated as any).auth)).not.toContain('keep-me')
        })
    })

    describe('DELETE /v1/ai-tools/:id', () => {
        it('should delete the config', async () => {
            await ctx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
                auth: { apiKey: 'delete-me' },
            })
            const created = await db.findOneBy('ai_tool_config', {
                platformId: ctx.platform.id,
                capability: AiToolCapability.WEB_SEARCH,
            })

            const response = await ctx.delete(`/v1/ai-tools/${(created as any).id}`)
            expect(response?.statusCode).toBe(StatusCodes.NO_CONTENT)

            const after = await db.findOneBy('ai_tool_config', {
                id: (created as any).id,
            })
            expect(after).toBeNull()
        })
    })

    describe('multi-tenant isolation', () => {
        it('should not list or delete another platform’s config', async () => {
            const otherCtx = await createTestContext(app!)
            await otherCtx.post('/v1/ai-tools', {
                capability: AiToolCapability.WEB_SEARCH,
                provider: AiToolProvider.TAVILY,
                auth: { apiKey: 'other-platform-key' },
            })
            const otherConfig = await db.findOneBy('ai_tool_config', {
                platformId: otherCtx.platform.id,
                capability: AiToolCapability.WEB_SEARCH,
            })

            const listResponse = await ctx.get('/v1/ai-tools')
            const body = listResponse?.json()
            expect(
                body.find((c: any) => c.id === (otherConfig as any).id),
            ).toBeUndefined()

            await ctx.delete(`/v1/ai-tools/${(otherConfig as any).id}`)
            const stillThere = await db.findOneBy('ai_tool_config', {
                id: (otherConfig as any).id,
            })
            expect(stillThere).not.toBeNull()
        })
    })

    describe('authorization (admin-gated)', () => {
        it('should reject a non-admin platform member with 403', async () => {
            const memberCtx = await createMemberContext(app!, ctx, {
                projectRole: DefaultProjectRole.VIEWER,
            })

            const response = await memberCtx.get('/v1/ai-tools')

            expect(response?.statusCode).toBe(StatusCodes.FORBIDDEN)
        })
    })
})
