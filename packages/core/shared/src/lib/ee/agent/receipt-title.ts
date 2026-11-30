const MAX_RECEIPT_TITLE_LENGTH = 80

function of(raw: unknown): string | undefined {
    if (typeof raw !== 'string') {
        return undefined
    }
    const trimmed = raw.trim()
    if (trimmed.length === 0) {
        return undefined
    }
    return trimmed.length > MAX_RECEIPT_TITLE_LENGTH ? `${trimmed.slice(0, MAX_RECEIPT_TITLE_LENGTH - 1).trimEnd()}…` : trimmed
}

export const agentReceiptTitle = { of }
