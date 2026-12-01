import { ActivepiecesError, AIProviderName, apId, ErrorCode, isNil, PlatformId, spreadIfDefined } from '@activepieces/core-utils'
import { aiUtils, webSearchApi } from '@activepieces/server-utils'
import { AI_PROVIDER_CAPABILITIES, AIProviderModelType, AiProviderToolChoices, AiProviderToolConfig, AiToolAuthConfig, AiToolCapability, AiToolConfigWithoutSensitiveData, AiToolProvider, AiToolProviderConfig, CreateAiToolConfigRequest, GetEnabledAiToolsResponse, ResolvedAiTool, SearxngToolConfig, UpdateAiToolConfigRequest } from '@activepieces/shared'
import { FastifyBaseLogger } from 'fastify'
import { EntityManager } from 'typeorm'
import { repoFactory } from '../core/db/repo-factory'
import { transaction } from '../core/db/transaction'
import { encryptUtils } from '../helper/encryption'
import { aiKeyScope } from './ai-key-scope'
import { AIProviderEntity } from './ai-provider-entity'
import { aiProviderService } from './ai-provider-service'
import { AiToolConfigEntity, AiToolConfigSchema } from './ai-tool-config-entity'
import { platformModelTierService } from './platform-model-tier-service'

const aiToolConfigRepo = repoFactory<AiToolConfigSchema>(AiToolConfigEntity)

export const aiToolConfigService = (log: FastifyBaseLogger) => ({
    async list(platformId: PlatformId): Promise<AiToolConfigWithoutSensitiveData[]> {
        const configs = await aiToolConfigRepo().findBy({ platformId })
        return Promise.all(configs.map(toWithoutSensitiveData))
    },

    async upsert(platformId: PlatformId, request: CreateAiToolConfigRequest): Promise<void> {
        const existing = await aiToolConfigRepo().findOneBy({ platformId, capability: request.capability })
        assertProviderKindFits({ capability: request.capability, provider: request.provider })
        if (request.provider === AiToolProvider.AI_PROVIDER) {
            await assertProviderChoice({ platformId, capability: request.capability, config: request.config, log })
        }
        else if (request.provider === AiToolProvider.SEARXNG) {
            await assertSearxngSearches({ config: request.config, apiKey: request.auth?.apiKey ?? await savedSearxngKey({ config: existing }) })
        }
        else if (isNil(request.auth)) {
            throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'An API key is required for this service' } })
        }
        const keptSearxngAuth = request.provider === AiToolProvider.SEARXNG && isNil(request.auth) && existing?.provider === AiToolProvider.SEARXNG ? existing.auth : undefined
        const encryptedAuth = keptSearxngAuth ?? await encryptUtils.encryptObject(request.auth ?? {})
        await saveUnderPlatformLock({
            platformId,
            capability: request.capability,
            choice: request.provider === AiToolProvider.AI_PROVIDER ? request.config : null,
            write: (manager) => aiToolConfigRepo(manager).save({
                id: existing?.id ?? apId(),
                platformId,
                capability: request.capability,
                provider: request.provider,
                auth: encryptedAuth,
                config: request.config ?? null,
                enabled: request.enabled ?? true,
            }),
        })
    },

    async update(platformId: PlatformId, id: string, request: UpdateAiToolConfigRequest): Promise<void> {
        const config = await aiToolConfigRepo().findOneBy({ platformId, id })
        if (isNil(config)) {
            throw new ActivepiecesError({
                code: ErrorCode.ENTITY_NOT_FOUND,
                params: { entityId: id, entityType: 'AiToolConfig' },
            })
        }
        const provider = request.provider ?? config.provider
        assertProviderKindFits({ capability: config.capability, provider })
        if (provider === AiToolProvider.AI_PROVIDER && (!isNil(request.provider) || !isNil(request.config))) {
            await assertProviderChoice({ platformId, capability: config.capability, config: request.config ?? config.config, log })
        }
        const changesSearxngSetup = provider === AiToolProvider.SEARXNG && (!isNil(request.provider) || !isNil(request.config) || !isNil(request.auth))
        if (changesSearxngSetup) {
            const keepsSavedKey = config.provider === AiToolProvider.SEARXNG
            await assertSearxngSearches({ config: request.config ?? config.config, apiKey: request.auth?.apiKey ?? (keepsSavedKey ? await savedSearxngKey({ config }) : undefined) })
        }
        const leavesProviderWithoutKey = provider !== AiToolProvider.AI_PROVIDER && provider !== AiToolProvider.SEARXNG && config.provider === AiToolProvider.AI_PROVIDER && isNil(request.auth)
        if (leavesProviderWithoutKey) {
            throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'An API key is required for this service' } })
        }
        const dropsOtherServiceKey = provider === AiToolProvider.SEARXNG && config.provider !== AiToolProvider.SEARXNG && isNil(request.auth)
        const encryptedAuth = !isNil(request.auth) || dropsOtherServiceKey ? await encryptUtils.encryptObject(request.auth ?? {}) : undefined
        await saveUnderPlatformLock({
            platformId,
            capability: config.capability,
            choice: provider === AiToolProvider.AI_PROVIDER ? request.config ?? config.config : null,
            write: (manager) => aiToolConfigRepo(manager).update(id, {
                ...spreadIfDefined('provider', request.provider),
                ...spreadIfDefined('auth', encryptedAuth),
                ...spreadIfDefined('config', request.config),
                ...spreadIfDefined('enabled', request.enabled),
            }),
        })
    },

    async delete(platformId: PlatformId, id: string): Promise<void> {
        await aiToolConfigRepo().delete({ platformId, id })
    },

    async getEnabledTools({ platformId }: { platformId: PlatformId }): Promise<GetEnabledAiToolsResponse> {
        const configs = await aiToolConfigRepo().findBy({ platformId, enabled: true })
        const result: GetEnabledAiToolsResponse = {}
        for (const config of configs.filter((row) => row.provider !== AiToolProvider.AI_PROVIDER)) {
            const resolved = await toResolvedTool(config)
            if (isNil(resolved)) {
                continue
            }
            switch (config.capability) {
                case AiToolCapability.WEB_SEARCH:
                    result.webSearch = resolved
                    break
                case AiToolCapability.WEB_SCRAPING:
                    result.webScraping = resolved
                    break
                case AiToolCapability.IMAGE_GENERATION:
                    result.imageGeneration = resolved
                    break
                case AiToolCapability.EMBEDDINGS:
                    break
            }
        }
        return result
    },

    async getProviderChoices({ platformId }: { platformId: PlatformId }): Promise<AiProviderToolChoices> {
        const configs = await aiToolConfigRepo().findBy({ platformId, enabled: true, provider: AiToolProvider.AI_PROVIDER })
        return Object.fromEntries(configs.flatMap((config) => {
            const choice = AiProviderToolConfig.safeParse(config.config)
            const key = CHOICE_KEY_BY_CAPABILITY[config.capability]
            return choice.success && !isNil(key) ? [[key, choice.data]] : []
        }))
    },
})

async function saveUnderPlatformLock({ platformId, capability, choice, write }: { platformId: PlatformId, capability: AiToolCapability, choice: AiToolProviderConfig | null | undefined, write: (manager: EntityManager) => Promise<unknown> }): Promise<void> {
    await transaction(async (manager) => {
        await platformModelTierService.lockPlatform({ manager, platformId })
        const parsed = AiProviderToolConfig.safeParse(choice)
        if (parsed.success) {
            const key = await manager.getRepository(AIProviderEntity).findOneBy({ platformId, id: parsed.data.aiProviderId })
            const modelId = parsed.data.modelId
            const dropsModel = capability !== AiToolCapability.EMBEDDINGS && !isNil(key) && !isNil(modelId) && !aiKeyScope.keyOffersModel({ key, modelId })
            if (isNil(key) || key.projectScope !== 'all' || dropsModel) {
                throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'This AI provider cannot be used for this capability' } })
            }
        }
        await write(manager)
    })
}

async function assertProviderChoice({ platformId, capability, config, log }: { platformId: PlatformId, capability: AiToolCapability, config: AiToolProviderConfig | null | undefined, log: FastifyBaseLogger }): Promise<void> {
    const choice = AiProviderToolConfig.safeParse(config)
    const configs = choice.success ? await aiProviderService(log).listConfigs(platformId) : []
    const aiProvider = choice.success ? configs.find((row) => row.id === choice.data.aiProviderId) : undefined
    if (choice.success && !isNil(aiProvider) && await providerCovers({ platformId, capability, aiProvider, modelId: choice.data.modelId, log })) {
        return
    }
    throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'This AI provider cannot be used for this capability' } })
}

function assertProviderKindFits({ capability, provider }: { capability: AiToolCapability, provider: AiToolProvider }): void {
    if (capability === AiToolCapability.EMBEDDINGS && provider !== AiToolProvider.AI_PROVIDER) {
        throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'Embeddings must use one of your AI provider keys' } })
    }
}

async function providerCovers({ platformId, capability, aiProvider, modelId, log }: { platformId: PlatformId, capability: AiToolCapability, aiProvider: { id: string, provider: AIProviderName }, modelId: string | undefined, log: FastifyBaseLogger }): Promise<boolean> {
    if (capability === AiToolCapability.WEB_SEARCH) {
        return aiUtils.supportsWebSearch(aiProvider.provider)
    }
    if (capability === AiToolCapability.EMBEDDINGS) {
        const embeddingModels = AI_PROVIDER_CAPABILITIES[aiProvider.provider].embeddingModels
        return embeddingModels.length > 0 && (isNil(modelId) || embeddingModels.includes(modelId))
    }
    if (capability !== AiToolCapability.IMAGE_GENERATION || isNil(modelId)) {
        return false
    }
    const models = await aiProviderService(log).listModels({ platformId, provider: aiProvider.provider, scope: { type: 'platform' }, configId: aiProvider.id })
    return models.some((model) => model.id === modelId && model.type === AIProviderModelType.IMAGE)
}

async function assertSearxngSearches({ config, apiKey }: { config: AiToolProviderConfig | null | undefined, apiKey: string | undefined }): Promise<void> {
    if (!SearxngToolConfig.safeParse(config).success) {
        throw new ActivepiecesError({ code: ErrorCode.VALIDATION, params: { message: 'SearXNG needs a valid base URL' } })
    }
    await webSearchApi.search({
        tool: { provider: AiToolProvider.SEARXNG, ...spreadIfDefined('apiKey', apiKey), ...spreadIfDefined('config', config ?? undefined) },
        query: SEARXNG_TEST_QUERY,
        maxResults: 1,
        timeoutMs: SEARXNG_TEST_TIMEOUT_MS,
    })
}

async function savedSearxngKey({ config }: { config: AiToolConfigSchema | null }): Promise<string | undefined> {
    if (config?.provider !== AiToolProvider.SEARXNG) {
        return undefined
    }
    const auth = await encryptUtils.decryptObject<Partial<AiToolAuthConfig>>(config.auth)
    return isNil(auth?.apiKey) || auth.apiKey === '' ? undefined : auth.apiKey
}

async function toWithoutSensitiveData(config: AiToolConfigSchema): Promise<AiToolConfigWithoutSensitiveData> {
    const hasApiKey = config.provider === AiToolProvider.SEARXNG
        ? !isNil(await savedSearxngKey({ config }))
        : config.provider !== AiToolProvider.AI_PROVIDER && !isNil(config.auth)
    return {
        id: config.id,
        capability: config.capability,
        provider: config.provider,
        config: config.config,
        enabled: config.enabled,
        hasApiKey,
    }
}

async function toResolvedTool(config: AiToolConfigSchema): Promise<ResolvedAiTool | null> {
    const auth = await encryptUtils.decryptObject<Partial<AiToolAuthConfig>>(config.auth)
    const hasKey = !isNil(auth?.apiKey) && auth.apiKey !== ''
    if (!hasKey && config.provider !== AiToolProvider.SEARXNG) {
        return null
    }
    return {
        provider: config.provider,
        ...spreadIfDefined('apiKey', hasKey ? auth?.apiKey : undefined),
        ...spreadIfDefined('config', config.config ?? undefined),
    }
}

const SEARXNG_TEST_QUERY = 'activepieces'
const SEARXNG_TEST_TIMEOUT_MS = 15_000

const CHOICE_KEY_BY_CAPABILITY: Partial<Record<AiToolCapability, keyof AiProviderToolChoices>> = {
    [AiToolCapability.WEB_SEARCH]: 'webSearch',
    [AiToolCapability.IMAGE_GENERATION]: 'imageGeneration',
    [AiToolCapability.EMBEDDINGS]: 'embeddings',
}
