import express from 'express'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import {
  buildSiteInsight,
  buildUnreachableSiteInsight,
  isManualReviewFallbackError,
  SiteInsightError,
  validatePublicHttpUrl,
} from './siteInsight.js'
import {
  closeNotifierIssue,
  GithubNotifierError,
  isGithubNotifierEnabled,
  listNotifierIssues,
  MAX_NOTIFIER_ISSUES_PER_CLOSE,
  notifyApprovedPublicationOnGithub,
  notifyPendingModerationOnGithub,
  notifySubmissionFailureOnGithub,
} from './githubNotifier.js'
import { buildSitemapXml, resolvePublicAppUrl } from './sitemap.js'
import { buildAiContextPayload } from './aiContext.js'
import {
  buildAccessibilityMarkdown,
  buildDomainGroupMarkdown,
  buildHomeMarkdown,
  buildSiteMapMarkdown,
  buildSiteProfileMarkdown,
  resolveMarkdownPage,
  toCanonicalHtmlPath,
  toMarkdownPath,
} from './agentMarkdown.js'
import { accessibilityAuditSummary } from '../shared/accessibilityStatement.js'
import {
  buildDomainGroups,
  buildDomainGroupSlug,
  normalizeDomainGroupSlug,
  readRegistrableDomain,
  readSiteHost,
  readSiteOrigin,
  resolveDomainGroupPath,
} from './domainGroups.js'
import {
  buildPendingSubmission,
  buildShowcaseEntry,
  createShowcaseStorage,
  sanitizeCategory,
  ShowcaseStorageError,
} from './storage.js'

const app = express()
const showcaseStorage = createShowcaseStorage()
const AUTO_PUBLISH_STATUSES = new Set(['full', 'partial'])
const MODERATION_EDITABLE_STATUSES = new Set(['full', 'partial', 'none'])
const MODERATION_EDITABLE_RGAA_BASELINES = new Set(['4.1', '5.0-ready'])
const COMPLIANCE_LABELS = {
  full: 'Totalement conforme',
  partial: 'Partiellement conforme',
  none: 'Non conforme',
}
const SENSITIVE_SUBMISSION_DICTIONARIES = [
  {
    reason: 'Signal de contenu adulte détecté.',
    tokens: [
      'porn',
      'porno',
      'pornographie',
      'xvideos',
      'xnxx',
      'onlyfans',
      'camgirl',
      'cam sex',
      'escort',
      'sexshop',
      'hentai',
      'bdsm',
      'fetich',
      'fétich',
      'sexcam',
    ],
  },
  {
    reason: 'Signal de jeux d’argent détecté.',
    tokens: [
      'casino',
      'bet',
      'betting',
      'bookmaker',
      'sportsbook',
      'paris sportif',
      'slot',
      'jackpot',
      'roulette',
      'blackjack',
      'poker',
    ],
  },
  {
    reason: 'Signal de promotion pharmaceutique sensible détecté.',
    tokens: ['viagra', 'cialis', 'levitra'],
  },
  {
    reason: 'Signal SEO agressif ou ferme de liens détecté.',
    tokens: [
      'seo',
      'backlink',
      'linkbuilding',
      'guest post',
      'buy links',
      'paid links',
      'private blog network',
      'pbn',
      'crypto airdrop',
    ],
  },
]
const VOTE_FINGERPRINT_SALT = process.env.VOTE_FINGERPRINT_SALT ?? 'annuaire-rgaa-votes'
const MAX_ARCHIVE_IMPORT_BYTES = 2_000_000
const MAX_SHOWCASE_ENTRY_LIMIT = 500
const MAX_PENDING_ARCHIVE_SCAN_LIMIT = 2000
const MIN_MODERATION_TOKEN_LENGTH = 32
const ARCHIVE_FORMAT = 'annuaire-rgaa-archive'
const ARCHIVE_VERSION = 1
const ARCHIVE_INTEGRITY_ALGORITHM = 'hmac-sha256'
const MIN_ARCHIVE_SIGNING_SECRET_LENGTH = 32
const SITE_INSIGHT_PREVIEW_CACHE_TTL_MS = 10 * 60 * 1000
const SITE_INSIGHT_PREVIEW_CACHE_MAX_ENTRIES = 200
const SUBMISSION_FAILURE_ALERT_DEDUP_MS = 6 * 60 * 60 * 1000
// Platform logs are short-lived: incident references stay searchable from /moderation.
const SUBMISSION_FAILURE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
const SUBMISSION_REFERENCE_PATTERN = /^SUB-[0-9A-F]{10}$/
const MAX_STORED_USER_AGENT_LENGTH = 200
// Causes that come from the submitter's input or a moderation decision, not from a defect.
const NON_ALERTING_SUBMISSION_ERROR_CODES = new Set(['invalid-input', 'forbidden-host', 'site-blocked'])
const CLIENT_SUBMISSION_FAILURE_KINDS = new Set(['network', 'timeout', 'invalid-response'])
const MAX_CLIENT_FAILURE_URL_LENGTH = 2048
const MAX_CLIENT_FAILURE_MESSAGE_LENGTH = 300
const DEFAULT_GITHUB_NOTIFY_WINDOW_SECONDS = 60 * 60
const MIN_GITHUB_NOTIFY_WINDOW_SECONDS = 60
const MAX_GITHUB_NOTIFY_WINDOW_SECONDS = 24 * 60 * 60
const DEFAULT_GITHUB_NOTIFY_MAX_PER_WINDOW = 12
const MIN_GITHUB_NOTIFY_MAX_PER_WINDOW = 1
const MAX_GITHUB_NOTIFY_MAX_PER_WINDOW = 200
const THUMBNAIL_PROXY_TIMEOUT_MS = 5000
const THUMBNAIL_PROXY_MAX_BYTES = 450_000
const THUMBNAIL_PROXY_MAX_REDIRECTS = 5
const THUMBNAIL_PROXY_CACHE_CONTROL = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800'
const SUBMISSION_THUMBNAIL_TIMEOUT_MS = 4500
const SUBMISSION_THUMBNAIL_MAX_REDIRECTS = 4
const SUBMISSION_THUMBNAIL_MAX_BYTES = 450_000
const BLOCKLIST_PROJECT_FETCH_TIMEOUT_MS = 8000
// Domain-only feeds weigh up to ~20 MB (adult content list): the cap must stay above that.
const BLOCKLIST_PROJECT_MAX_RESPONSE_BYTES = 24_000_000
const DEFAULT_BLOCKLIST_PROJECT_REFRESH_MINUTES = 180
const MIN_BLOCKLIST_PROJECT_REFRESH_MINUTES = 10
const MAX_BLOCKLIST_PROJECT_REFRESH_MINUTES = 24 * 60
const BLOCKLIST_PROJECT_FEED_SOURCES = [
  {
    key: 'porn',
    familyLabel: 'contenu adulte',
    defaultUrl: 'https://raw.githubusercontent.com/blocklistproject/Lists/main/alt-version/porn-nl.txt',
  },
  {
    key: 'gambling',
    familyLabel: "jeux d'argent",
    defaultUrl: 'https://raw.githubusercontent.com/blocklistproject/Lists/main/alt-version/gambling-nl.txt',
  },
  {
    key: 'drugs',
    familyLabel: 'drogues',
    defaultUrl: 'https://raw.githubusercontent.com/blocklistproject/Lists/main/alt-version/drugs-nl.txt',
  },
]
const MAX_MAINTENANCE_MESSAGE_LENGTH = 280
const DEFAULT_MAINTENANCE_MESSAGE = 'Nous revenons très vite. Merci de réessayer dans quelques instants.'
const MAINTENANCE_RETRY_AFTER_SECONDS = 15 * 60
const PUBLIC_SUBMISSION_CATEGORY_FALLBACK = 'Autre'
const PUBLIC_SUBMISSION_CATEGORIES = [
  'Administration',
  'E-commerce',
  'Media',
  'Sante',
  'Education',
  'Associatif',
  'Coopérative et services',
  PUBLIC_SUBMISSION_CATEGORY_FALLBACK,
]
const PUBLIC_SUBMISSION_CATEGORY_BY_NORMALIZED = new Map(
  PUBLIC_SUBMISSION_CATEGORIES.map((category) => [normalizeForMatch(category), category]),
)
PUBLIC_SUBMISSION_CATEGORY_BY_NORMALIZED.set(
  normalizeForMatch('Cooperative et services'),
  'Coopérative et services',
)
const siteInsightPreviewCache = new Map()
const blocklistProjectLookupState = {
  domainsByFeedKey: new Map(),
  expiresAt: 0,
  loadPromise: null,
}
const githubNotificationQuota = readGithubNotificationQuota()
const blocklistProjectConfig = readBlocklistProjectConfig()
const rateLimitValidationOptions = {
  forwardedHeader: false,
}

void showcaseStorage.reconcileUpvoteCounts()
  .then((result) => {
    if (result.updatedEntries > 0) {
      console.info(
        `Vote counts reconciled: ${result.updatedEntries} entry(s) updated from ${result.scannedClientVoteGroups} active client vote group(s).`,
      )
    }
  })
  .catch((error) => {
    console.error('Unable to reconcile persisted vote counts on startup', error)
  })

app.disable('x-powered-by')
app.set('trust proxy', false)

function readModerationToken() {
  const value = process.env.MODERATION_API_TOKEN
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  return trimmed || null
}

function isStrongModerationToken(token) {
  return typeof token === 'string' && token.length >= MIN_MODERATION_TOKEN_LENGTH
}

function readArchiveSigningSecret() {
  const rawValue = process.env.MODERATION_ARCHIVE_SIGNING_SECRET
  if (typeof rawValue !== 'string') {
    return null
  }

  const trimmed = rawValue.trim()
  return trimmed || null
}

function parseBoundedInteger(rawValue, fallback, { min, max }) {
  const parsed = Number.parseInt(String(rawValue ?? ''), 10)
  if (Number.isNaN(parsed)) {
    return fallback
  }

  return Math.min(Math.max(parsed, min), max)
}

function parseBooleanEnv(rawValue, fallback = false) {
  if (typeof rawValue !== 'string') {
    return fallback
  }

  const normalized = rawValue.trim().toLowerCase()
  if (normalized === '') {
    return fallback
  }

  if (['1', 'true', 'yes', 'on'].includes(normalized)) {
    return true
  }

  if (['0', 'false', 'no', 'off'].includes(normalized)) {
    return false
  }

  return fallback
}

function readGithubNotificationQuota() {
  const windowSeconds = parseBoundedInteger(
    process.env.GITHUB_NOTIFY_WINDOW_SECONDS,
    DEFAULT_GITHUB_NOTIFY_WINDOW_SECONDS,
    {
      min: MIN_GITHUB_NOTIFY_WINDOW_SECONDS,
      max: MAX_GITHUB_NOTIFY_WINDOW_SECONDS,
    },
  )
  const maxPerWindow = parseBoundedInteger(
    process.env.GITHUB_NOTIFY_MAX_PER_WINDOW,
    DEFAULT_GITHUB_NOTIFY_MAX_PER_WINDOW,
    {
      min: MIN_GITHUB_NOTIFY_MAX_PER_WINDOW,
      max: MAX_GITHUB_NOTIFY_MAX_PER_WINDOW,
    },
  )

  return {
    windowMs: windowSeconds * 1000,
    maxPerWindow,
  }
}

function readBlocklistProjectConfig() {
  const enabled = parseBooleanEnv(process.env.BLOCKLIST_PROJECT_ENABLED, true)
  if (!enabled) {
    return null
  }

  const refreshMinutes = parseBoundedInteger(
    process.env.BLOCKLIST_PROJECT_REFRESH_MINUTES,
    DEFAULT_BLOCKLIST_PROJECT_REFRESH_MINUTES,
    {
      min: MIN_BLOCKLIST_PROJECT_REFRESH_MINUTES,
      max: MAX_BLOCKLIST_PROJECT_REFRESH_MINUTES,
    },
  )

  const feeds = BLOCKLIST_PROJECT_FEED_SOURCES.map((source) => {
    const envName = `BLOCKLIST_PROJECT_${source.key.toUpperCase()}_URL`
    const rawUrl = process.env[envName]
    const configuredUrl = typeof rawUrl === 'string' ? rawUrl.trim() : ''
    const url = configuredUrl || source.defaultUrl
    return {
      ...source,
      url,
    }
  })

  return {
    refreshMs: refreshMinutes * 60 * 1000,
    feeds,
  }
}

async function tryGithubNotification(kind, task) {
  if (!isGithubNotifierEnabled()) {
    return { status: 'skipped', reason: 'notifier-disabled' }
  }

  try {
    const notificationSlot = await showcaseStorage.reserveGithubNotificationSlot({
      limit: githubNotificationQuota.maxPerWindow,
      windowMs: githubNotificationQuota.windowMs,
    })

    if (!notificationSlot.allowed) {
      console.warn(`GitHub ${kind} notification skipped: quota reached until ${notificationSlot.resetAt}.`)
      return { status: 'skipped', reason: 'quota-reached', detail: `Quota atteint jusqu’au ${notificationSlot.resetAt}.` }
    }

    const result = await task()
    return {
      status: 'sent',
      reason: null,
      issueUrl: typeof result?.issueUrl === 'string' ? result.issueUrl : null,
    }
  } catch (notificationError) {
    console.error(`GitHub ${kind} notification failed`, notificationError)
    return {
      status: 'failed',
      reason: 'github-error',
      detail: notificationError instanceof Error ? notificationError.message.slice(0, 300) : 'Erreur inconnue.',
    }
  }
}

function isStrongArchiveSigningSecret(secret) {
  return typeof secret === 'string' && secret.length >= MIN_ARCHIVE_SIGNING_SECRET_LENGTH
}

function sendJsonError(response, statusCode, message) {
  response.status(statusCode).json({ error: message })
}

function buildSubmissionReference() {
  return `SUB-${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`
}

function readSubmissionHost(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null
  }

  const trimmed = rawUrl.trim()
  try {
    const parsed = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return parsed.hostname.toLowerCase().replace(/^www\./, '') || null
  } catch {
    return null
  }
}

function readSubmissionSiteUrl(rawUrl) {
  const host = readSubmissionHost(rawUrl)
  return host ? `https://${host}/` : null
}

async function reportSubmissionFailure({
  request,
  stage,
  source = 'server',
  inputUrl,
  errorCode,
  statusCode,
  message,
  reference,
}) {
  const host = readSubmissionHost(inputUrl)
  const safeErrorCode = typeof errorCode === 'string' && errorCode ? errorCode : 'unknown'

  console.warn(
    JSON.stringify({
      event: 'submission-failure',
      reference,
      stage,
      source,
      host,
      errorCode: safeErrorCode,
      statusCode,
      message,
    }),
  )

  const userAgentHeader = request?.headers?.['user-agent']
  const userAgent =
    typeof userAgentHeader === 'string' ? userAgentHeader.slice(0, MAX_STORED_USER_AGENT_LENGTH) : null
  const occurredAt = new Date().toISOString()
  const safeInputUrl =
    typeof inputUrl === 'string' ? inputUrl.trim().slice(0, MAX_CLIENT_FAILURE_URL_LENGTH) : null

  const alert = await raiseSubmissionFailureAlert({
    reference,
    stage,
    source,
    host,
    inputUrl: safeInputUrl,
    siteUrl: readSubmissionSiteUrl(inputUrl),
    errorCode: safeErrorCode,
    statusCode,
    message,
    userAgent,
    occurredAt,
  })

  if (alert.status !== 'sent') {
    console.warn(JSON.stringify({ event: 'submission-failure-alert-skipped', reference, ...alert }))
  }

  try {
    await showcaseStorage.recordSubmissionFailure(
      {
        reference,
        occurredAt,
        stage,
        source,
        host,
        inputUrl: safeInputUrl,
        errorCode: safeErrorCode,
        statusCode: Number.isInteger(statusCode) ? statusCode : null,
        message: typeof message === 'string' ? message.slice(0, MAX_CLIENT_FAILURE_MESSAGE_LENGTH) : null,
        userAgent,
        alert,
      },
      SUBMISSION_FAILURE_RETENTION_MS,
    )
  } catch (recordError) {
    console.error('Unable to record submission failure', recordError)
  }
}

async function raiseSubmissionFailureAlert(failure) {
  if (NON_ALERTING_SUBMISSION_ERROR_CODES.has(failure.errorCode)) {
    return { status: 'skipped', reason: 'non-alerting-code' }
  }

  if (!isGithubNotifierEnabled()) {
    return { status: 'skipped', reason: 'notifier-disabled' }
  }

  try {
    const fingerprint = createHash('sha256')
      .update(`${failure.host ?? 'unknown-host'}|${failure.errorCode}`)
      .digest('hex')
      .slice(0, 32)
    const shouldAlert = await showcaseStorage.reserveSubmissionFailureAlert(
      fingerprint,
      SUBMISSION_FAILURE_ALERT_DEDUP_MS,
    )
    if (!shouldAlert) {
      return { status: 'skipped', reason: 'deduplicated' }
    }
  } catch (dedupError) {
    console.error('Submission failure alert deduplication failed', dedupError)
    return { status: 'failed', reason: 'dedup-unavailable' }
  }

  return tryGithubNotification('submission-failure', () => notifySubmissionFailureOnGithub(failure))
}

async function sendSubmissionFailure(response, request, { stage, inputUrl, statusCode, message, errorCode }) {
  const reference = buildSubmissionReference()
  await reportSubmissionFailure({ request, stage, inputUrl, errorCode, statusCode, message, reference })
  response.status(statusCode).json({
    error: message,
    errorCode,
    reference,
  })
}

function firstQueryValue(value) {
  if (Array.isArray(value)) {
    return value[0]
  }
  return value
}

function normalizeImageContentType(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  const [rawType] = value.split(';')
  const normalizedType = rawType?.trim().toLowerCase() ?? ''
  if (!normalizedType.startsWith('image/')) {
    return null
  }

  return normalizedType
}

function resolveRedirectUrl(locationHeader, baseUrl) {
  if (typeof locationHeader !== 'string' || !locationHeader.trim()) {
    return null
  }

  try {
    const parsed = new URL(locationHeader.trim(), baseUrl)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

function hasWebpSignature(payload) {
  return (
    Buffer.isBuffer(payload) &&
    payload.length >= 12 &&
    payload.subarray(0, 4).toString('ascii') === 'RIFF' &&
    payload.subarray(8, 12).toString('ascii') === 'WEBP'
  )
}

function resolveThumbnailContentType(contentTypeHeader, payload, finalUrl) {
  const normalizedType = normalizeImageContentType(contentTypeHeader ?? '')
  if (normalizedType) {
    return normalizedType
  }

  if (hasWebpSignature(payload)) {
    return 'image/webp'
  }

  try {
    const pathname = new URL(finalUrl).pathname.toLowerCase()
    if (pathname.endsWith('.webp')) {
      return 'image/webp'
    }
  } catch {
    // Keep null when URL parsing fails.
  }

  return null
}

async function readBinaryBodyWithLimit(response, maxBytes) {
  const reader = response.body?.getReader()
  if (!reader) {
    return Buffer.alloc(0)
  }

  const chunks = []
  let totalBytes = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }

    totalBytes += value.byteLength
    if (totalBytes > maxBytes) {
      throw new SiteInsightError('La vignette distante dépasse la taille autorisée.', 413)
    }

    chunks.push(Buffer.from(value))
  }

  return Buffer.concat(chunks, totalBytes)
}

async function readTextBodyWithLimit(response, maxBytes) {
  const payload = await readBinaryBodyWithLimit(response, maxBytes)
  return new TextDecoder().decode(payload)
}

function normalizeBlocklistLineToHost(line) {
  if (typeof line !== 'string') {
    return null
  }

  const withoutInlineComment = line.split('#', 1)[0]?.trim() ?? ''
  if (!withoutInlineComment) {
    return null
  }

  let token = withoutInlineComment

  const parts = token.split(/\s+/).filter(Boolean)
  if (parts.length > 1) {
    token = parts[parts.length - 1]
  }

  if (!token) {
    return null
  }

  token = token.trim()
  if (token.startsWith('||')) {
    token = token.slice(2)
  }
  if (token.startsWith('.')) {
    token = token.slice(1)
  }
  if (token.includes('^')) {
    token = token.split('^', 1)[0]
  }

  if (token.startsWith('http://') || token.startsWith('https://')) {
    try {
      token = new URL(token).hostname
    } catch {
      return null
    }
  }

  token = token.split('/', 1)[0]?.trim().toLowerCase() ?? ''
  if (!token || token === 'localhost') {
    return null
  }

  if (isIP(token) !== 0) {
    return token
  }

  if (!token.includes('.')) {
    return null
  }

  if (!/^[a-z0-9.-]+$/i.test(token)) {
    return null
  }

  return token
}

async function fetchBlocklistProjectFeedDomains(feed) {
  if (!feed || typeof feed.url !== 'string' || !feed.url.trim()) {
    return null
  }

  let validatedFeedUrl = null
  try {
    validatedFeedUrl = await validatePublicHttpUrl(feed.url)
  } catch {
    console.warn(`Blocklist Project feed URL refused (${feed.key}).`)
    return null
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), BLOCKLIST_PROJECT_FETCH_TIMEOUT_MS)

  try {
    const response = await fetch(validatedFeedUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        accept: 'text/plain, application/octet-stream;q=0.9, */*;q=0.1',
        'user-agent': 'Annuaire-RGAA/1.0 (+https://www.annuaire-rgaa.fr)',
      },
    })

    if (!response.ok) {
      console.warn(`Blocklist Project feed unavailable (${feed.key}): HTTP ${response.status}.`)
      return null
    }

    const rawBody = await readTextBodyWithLimit(response, BLOCKLIST_PROJECT_MAX_RESPONSE_BYTES)
    const domains = new Set()
    const lines = rawBody.split(/\r?\n/)
    for (const line of lines) {
      const normalizedHost = normalizeBlocklistLineToHost(line)
      if (normalizedHost) {
        domains.add(normalizedHost)
      }
    }

    return domains
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) {
      console.warn(`Blocklist Project feed load failed (${feed.key}).`)
    }
    return null
  } finally {
    clearTimeout(timeout)
  }
}

function findBlockedHostMatch(hostname, blockedHosts) {
  if (typeof hostname !== 'string' || !hostname || !(blockedHosts instanceof Set)) {
    return null
  }

  const normalizedHost = hostname.toLowerCase()
  if (blockedHosts.has(normalizedHost)) {
    return normalizedHost
  }

  let current = normalizedHost
  while (current.includes('.')) {
    current = current.slice(current.indexOf('.') + 1)
    if (blockedHosts.has(current)) {
      return current
    }
  }

  return null
}

async function ensureBlocklistProjectFeedsLoaded() {
  if (!blocklistProjectConfig) {
    return null
  }

  const now = Date.now()
  if (blocklistProjectLookupState.domainsByFeedKey.size > 0 && blocklistProjectLookupState.expiresAt > now) {
    return blocklistProjectLookupState.domainsByFeedKey
  }

  if (blocklistProjectLookupState.loadPromise) {
    return blocklistProjectLookupState.loadPromise
  }

  blocklistProjectLookupState.loadPromise = (async () => {
    const domainsByFeedKey = new Map()

    const loadedFeeds = await Promise.all(
      blocklistProjectConfig.feeds.map(async (feed) => {
        const domains = await fetchBlocklistProjectFeedDomains(feed)
        return {
          key: feed.key,
          domains,
        }
      }),
    )

    for (const feedResult of loadedFeeds) {
      if (feedResult.domains instanceof Set && feedResult.domains.size > 0) {
        domainsByFeedKey.set(feedResult.key, feedResult.domains)
      }
    }

    if (domainsByFeedKey.size > 0) {
      blocklistProjectLookupState.domainsByFeedKey = domainsByFeedKey
      blocklistProjectLookupState.expiresAt = Date.now() + blocklistProjectConfig.refreshMs
    } else if (blocklistProjectLookupState.domainsByFeedKey.size > 0) {
      blocklistProjectLookupState.expiresAt =
        Date.now() + Math.min(blocklistProjectConfig.refreshMs, 30 * 60 * 1000)
    } else {
      blocklistProjectLookupState.expiresAt = Date.now() + 15 * 60 * 1000
    }

    return blocklistProjectLookupState.domainsByFeedKey
  })().finally(() => {
    blocklistProjectLookupState.loadPromise = null
  })

  return blocklistProjectLookupState.loadPromise
}

function buildBlocklistProjectSensitiveReason(matches) {
  if (!Array.isArray(matches) || matches.length === 0) {
    return null
  }

  const families = matches.map((match) => match.familyLabel)
  const preview = matches
    .slice(0, 3)
    .map((match) => `${match.matchedHost} (${match.key})`)
    .join(', ')
  return `Catégorisation externe sensible détectée (${families.join(', ')}). Source Blocklist Project: ${preview}.`
}

async function readBlocklistProjectSensitiveReason(normalizedUrl) {
  if (!blocklistProjectConfig || typeof normalizedUrl !== 'string' || !normalizedUrl.trim()) {
    return null
  }

  let hostname = null
  try {
    hostname = new URL(normalizedUrl).hostname.toLowerCase()
  } catch {
    return null
  }

  const domainsByFeedKey = await ensureBlocklistProjectFeedsLoaded()
  if (!(domainsByFeedKey instanceof Map) || domainsByFeedKey.size === 0) {
    return null
  }

  const matches = []
  for (const feed of blocklistProjectConfig.feeds) {
    const blockedHosts = domainsByFeedKey.get(feed.key)
    if (!(blockedHosts instanceof Set) || blockedHosts.size === 0) {
      continue
    }

    const matchedHost = findBlockedHostMatch(hostname, blockedHosts)
    if (!matchedHost) {
      continue
    }

    matches.push({
      key: feed.key,
      familyLabel: feed.familyLabel,
      matchedHost,
    })
  }

  return buildBlocklistProjectSensitiveReason(matches)
}

function readRegistrableDomainFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null
  }

  try {
    return readRegistrableDomain(new URL(rawUrl).toString())
  } catch {
    return null
  }
}

function hasAccessibilityDomainMismatch(siteUrl, accessibilityPageUrl) {
  const siteDomain = readRegistrableDomainFromUrl(siteUrl)
  const accessibilityDomain = readRegistrableDomainFromUrl(accessibilityPageUrl)
  if (!siteDomain || !accessibilityDomain) {
    return true
  }

  return siteDomain !== accessibilityDomain
}

async function readSubmissionThumbnailReviewReason(thumbnailUrl) {
  if (!thumbnailUrl) {
    return null
  }

  let currentUrl
  try {
    currentUrl = await validatePublicHttpUrl(thumbnailUrl)
  } catch (error) {
    if (error instanceof SiteInsightError) {
      return 'L’URL de vignette détectée est invalide ou non autorisée.'
    }
    return 'La vignette détectée ne peut pas être vérifiée.'
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), SUBMISSION_THUMBNAIL_TIMEOUT_MS)

  try {
    let remoteResponse = null
    let finalThumbnailUrl = currentUrl

    for (let redirectCount = 0; redirectCount <= SUBMISSION_THUMBNAIL_MAX_REDIRECTS; redirectCount += 1) {
      remoteResponse = await fetch(finalThumbnailUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'Annuaire-RGAA/1.0 (+https://www.annuaire-rgaa.fr)',
          accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        },
      })

      if (!(remoteResponse.status >= 300 && remoteResponse.status < 400)) {
        break
      }

      if (redirectCount >= SUBMISSION_THUMBNAIL_MAX_REDIRECTS) {
        return 'La vignette détectée redirige trop de fois.'
      }

      const redirectUrl = resolveRedirectUrl(
        remoteResponse.headers.get('location') ?? '',
        finalThumbnailUrl,
      )
      if (!redirectUrl) {
        return 'La vignette détectée redirige vers une URL non prise en charge.'
      }

      try {
        finalThumbnailUrl = await validatePublicHttpUrl(redirectUrl)
      } catch {
        return 'La vignette détectée redirige vers une URL non autorisée.'
      }
    }

    if (!remoteResponse) {
      return 'La vignette détectée n’a pas renvoyé de réponse exploitable.'
    }

    if (!remoteResponse.ok) {
      return `La vignette détectée est inaccessible (statut ${remoteResponse.status}).`
    }

    const contentLengthHeader = Number.parseInt(remoteResponse.headers.get('content-length') ?? '', 10)
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > SUBMISSION_THUMBNAIL_MAX_BYTES) {
      return 'La vignette détectée dépasse la taille maximale autorisée.'
    }

    let payload
    try {
      payload = await readBinaryBodyWithLimit(remoteResponse, SUBMISSION_THUMBNAIL_MAX_BYTES)
    } catch (error) {
      if (error instanceof SiteInsightError) {
        return error.message
      }
      return 'La vignette détectée ne peut pas être vérifiée.'
    }
    const contentType = resolveThumbnailContentType(
      remoteResponse.headers.get('content-type') ?? '',
      payload,
      finalThumbnailUrl,
    )
    if (!contentType) {
      return 'La vignette détectée n’est pas une image exploitable.'
    }

    if (!Buffer.isBuffer(payload) || payload.length === 0) {
      return 'La vignette détectée est vide.'
    }

    return null
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return 'La vérification de la vignette a expiré.'
    }

    return 'La vignette détectée est inaccessible.'
  } finally {
    clearTimeout(timeout)
  }
}

function isPreviewRequested(request) {
  const queryValue = firstQueryValue(request.query.preview)
  if (typeof queryValue === 'string') {
    const normalized = queryValue.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true' || normalized === 'yes') {
      return true
    }
  }

  return request.body?.preview === true
}

function normalizePreviewToken(value) {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!/^[a-zA-Z0-9_-]{16,120}$/.test(trimmed)) {
    return null
  }

  return trimmed
}

function cleanupSiteInsightPreviewCache(now = Date.now()) {
  for (const [token, entry] of siteInsightPreviewCache.entries()) {
    if (!entry || typeof entry !== 'object' || entry.expiresAt <= now) {
      siteInsightPreviewCache.delete(token)
    }
  }

  if (siteInsightPreviewCache.size <= SITE_INSIGHT_PREVIEW_CACHE_MAX_ENTRIES) {
    return
  }

  const overflowCount = siteInsightPreviewCache.size - SITE_INSIGHT_PREVIEW_CACHE_MAX_ENTRIES
  const oldestTokens = Array.from(siteInsightPreviewCache.entries())
    .sort(([, leftEntry], [, rightEntry]) => leftEntry.createdAt - rightEntry.createdAt)
    .slice(0, overflowCount)
    .map(([token]) => token)

  for (const token of oldestTokens) {
    siteInsightPreviewCache.delete(token)
  }
}

async function storeSiteInsightPreview(
  inputUrl,
  insight,
  complianceConsistencyIssue = null,
  analysisFailure = null,
) {
  const now = Date.now()
  cleanupSiteInsightPreviewCache(now)

  const token = randomUUID().replace(/-/g, '')
  const entry = {
    createdAt: now,
    expiresAt: now + SITE_INSIGHT_PREVIEW_CACHE_TTL_MS,
    inputUrl: typeof inputUrl === 'string' ? inputUrl.trim() : '',
    insight,
    complianceConsistencyIssue:
      typeof complianceConsistencyIssue === 'string' ? complianceConsistencyIssue.trim() : null,
    analysisFailure,
  }
  siteInsightPreviewCache.set(token, entry)
  cleanupSiteInsightPreviewCache(now)

  // Serverless instances do not share memory: persist so the confirmation step can reuse it.
  await showcaseStorage.storeSubmissionPreview(token, entry, SITE_INSIGHT_PREVIEW_CACHE_TTL_MS)
  return token
}

async function readSiteInsightPreview(inputUrl, previewToken) {
  const normalizedToken = normalizePreviewToken(previewToken)
  if (!normalizedToken) {
    return null
  }

  cleanupSiteInsightPreviewCache()
  const entry =
    siteInsightPreviewCache.get(normalizedToken) ??
    (await showcaseStorage.readSubmissionPreview(normalizedToken))
  if (!entry || typeof entry !== 'object' || !(entry.expiresAt > Date.now())) {
    return null
  }

  const normalizedInputUrl = typeof inputUrl === 'string' ? inputUrl.trim() : ''
  if (entry.inputUrl !== normalizedInputUrl) {
    return null
  }

  return {
    insight: entry.insight ?? null,
    complianceConsistencyIssue:
      typeof entry.complianceConsistencyIssue === 'string' ? entry.complianceConsistencyIssue : null,
    analysisFailure:
      entry.analysisFailure && typeof entry.analysisFailure === 'object' ? entry.analysisFailure : null,
  }
}

function parseAuthorizationToken(request) {
  const authorization = request.get('authorization')
  if (typeof authorization !== 'string') {
    return null
  }

  const [scheme, token] = authorization.split(' ')
  if (!scheme || !token || scheme.toLowerCase() !== 'bearer') {
    return null
  }

  return token.trim() || null
}

function safeTokenEquals(left, right) {
  const leftBuffer = Buffer.from(left, 'utf8')
  const rightBuffer = Buffer.from(right, 'utf8')

  if (leftBuffer.length !== rightBuffer.length) {
    return false
  }

  return timingSafeEqual(leftBuffer, rightBuffer)
}

function stableStringify(value) {
  if (value === null || value === undefined) {
    return 'null'
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'null'
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false'
  }

  if (typeof value === 'string') {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey, 'en'))
      .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    return `{${entries.join(',')}}`
  }

  return JSON.stringify(String(value))
}

function buildArchiveSignaturePayload(payload) {
  const source = payload && typeof payload === 'object' ? payload : {}
  const sourceData = source.data && typeof source.data === 'object' ? source.data : source
  return {
    format: typeof source.format === 'string' ? source.format : null,
    version: Number.isInteger(source.version) ? source.version : null,
    exportedAt: typeof source.exportedAt === 'string' ? source.exportedAt : null,
    storageMode: typeof source.storageMode === 'string' ? source.storageMode : null,
    data: sourceData,
  }
}

function computeArchiveIntegritySignature(payload, secret) {
  const signingPayload = buildArchiveSignaturePayload(payload)
  const canonical = stableStringify(signingPayload)
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
}

function readArchiveEnvelopeMetadata(payload) {
  if (!payload || typeof payload !== 'object') {
    return { error: 'Archive invalide.' }
  }

  if (payload.format !== undefined && payload.format !== ARCHIVE_FORMAT) {
    return { error: `Format d’archive invalide. Valeur attendue: ${ARCHIVE_FORMAT}.` }
  }

  if (payload.version !== undefined && payload.version !== ARCHIVE_VERSION) {
    return { error: `Version d’archive invalide. Valeur attendue: ${ARCHIVE_VERSION}.` }
  }

  if (payload.exportedAt === undefined) {
    return { exportedAtIso: null }
  }

  if (typeof payload.exportedAt !== 'string') {
    return { error: 'Champ exportedAt invalide.' }
  }

  const parsed = Date.parse(payload.exportedAt)
  if (Number.isNaN(parsed)) {
    return { error: 'Champ exportedAt invalide.' }
  }

  return { exportedAtIso: new Date(parsed).toISOString() }
}

function readArchiveIntegrity(payload) {
  if (!payload || typeof payload !== 'object') {
    return { present: false, error: null, signature: null }
  }

  if (payload.integrity === undefined) {
    return { present: false, error: null, signature: null }
  }

  const integrity = payload.integrity
  if (!integrity || typeof integrity !== 'object') {
    return { present: true, error: 'Bloc integrity invalide.', signature: null }
  }

  const algorithm = typeof integrity.algorithm === 'string' ? integrity.algorithm.trim().toLowerCase() : ''
  if (algorithm !== ARCHIVE_INTEGRITY_ALGORITHM) {
    return {
      present: true,
      error: `Algorithme integrity invalide. Valeur attendue: ${ARCHIVE_INTEGRITY_ALGORITHM}.`,
      signature: null,
    }
  }

  const signature = typeof integrity.signature === 'string' ? integrity.signature.trim().toLowerCase() : ''
  if (!/^[a-f0-9]{64}$/.test(signature)) {
    return { present: true, error: 'Signature integrity invalide.', signature: null }
  }

  return { present: true, error: null, signature }
}

function withArchiveIntegrity(payload, secret) {
  return {
    ...payload,
    integrity: {
      algorithm: ARCHIVE_INTEGRITY_ALGORITHM,
      signature: computeArchiveIntegritySignature(payload, secret),
    },
  }
}

function readNewestIsoTimestamp(candidates) {
  let latestTimestamp = 0

  for (const candidate of candidates) {
    const parsed = Date.parse(String(candidate ?? ''))
    if (Number.isNaN(parsed)) {
      continue
    }
    latestTimestamp = Math.max(latestTimestamp, parsed)
  }

  if (latestTimestamp <= 0) {
    return null
  }

  return new Date(latestTimestamp).toISOString()
}

async function readLatestStoredDataTimestampIso() {
  const [entries, pendingEntries, maintenanceState] = await Promise.all([
    showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT }),
    showcaseStorage.listPending({ limit: MAX_PENDING_ARCHIVE_SCAN_LIMIT }),
    showcaseStorage.getMaintenanceState(),
  ])

  const latestEntryUpdatedAt = Array.isArray(entries) && entries[0] ? entries[0].updatedAt : null
  const latestPendingCreatedAt = Array.isArray(pendingEntries) && pendingEntries[0] ? pendingEntries[0].createdAt : null
  const latestMaintenanceUpdatedAt =
    maintenanceState && typeof maintenanceState.updatedAt === 'string'
      ? maintenanceState.updatedAt
      : null
  return readNewestIsoTimestamp([latestEntryUpdatedAt, latestPendingCreatedAt, latestMaintenanceUpdatedAt])
}

function extractSubmissionId(value) {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 200) {
    return null
  }

  return trimmed
}

function extractNormalizedUrl(value) {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 400) {
    return null
  }

  try {
    const parsed = new URL(trimmed)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null
    }
  } catch {
    return null
  }

  return trimmed
}

function extractVoteAction(value) {
  if (value === 'remove' || value === 'upvote') {
    return value
  }

  return 'upvote'
}

function parseScoreForModeration(value) {
  if (value === null || value === undefined || value === '') {
    return null
  }

  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    return null
  }

  return Math.round(parsed * 100) / 100
}

function parseRgaaBaselineForModeration(value, fallback = '4.1') {
  if (value === null || value === undefined || value === '') {
    return fallback
  }

  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!MODERATION_EDITABLE_RGAA_BASELINES.has(trimmed)) {
    return null
  }

  return trimmed
}

function parseBooleanFlag(value) {
  if (value === true || value === false) {
    return value
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
      return true
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no') {
      return false
    }
  }

  return null
}

function sanitizeMaintenanceMessage(value) {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.replace(/\s+/g, ' ').trim().slice(0, MAX_MAINTENANCE_MESSAGE_LENGTH)
  return normalized || null
}

function toPublicMaintenanceState(state) {
  const customMessage = sanitizeMaintenanceMessage(state?.message)
  const updatedAt =
    typeof state?.updatedAt === 'string' && !Number.isNaN(Date.parse(state.updatedAt))
      ? new Date(Date.parse(state.updatedAt)).toISOString()
      : null

  return {
    enabled: state?.enabled === true,
    message: customMessage ?? DEFAULT_MAINTENANCE_MESSAGE,
    customMessage,
    updatedAt,
    retryAfterSeconds: MAINTENANCE_RETRY_AFTER_SECONDS,
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function isMaintenanceBypassPath(pathname) {
  return (
    pathname === '/api/health' ||
    pathname === '/api/maintenance' ||
    pathname === '/api/moderation' ||
    pathname.startsWith('/api/moderation/')
  )
}

function buildMaintenanceHtmlDocument(maintenanceState) {
  const message = escapeHtml(maintenanceState.message)
  const updatedAt = maintenanceState.updatedAt
    ? escapeHtml(
        new Intl.DateTimeFormat('fr-FR', {
          dateStyle: 'long',
          timeStyle: 'short',
          timeZone: 'Europe/Paris',
        }).format(new Date(maintenanceState.updatedAt)),
      )
    : null

  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex,nofollow,noarchive" />
    <meta name="color-scheme" content="light dark" />
    <title>Maintenance | Annuaire RGAA</title>
    <style>
      html {
        color-scheme: light dark;
        background: #f3f6fd;
      }

      body {
        margin: 0;
        min-width: 320px;
        min-height: 100vh;
        font-family:
          "Atkinson Hyperlegible",
          "OpenDyslexic",
          "Lexend",
          "Noto Sans",
          "Segoe UI",
          Arial,
          sans-serif;
        background:
          radial-gradient(circle at top, rgba(225, 232, 250, 0.92), rgba(243, 246, 253, 0.98) 58%),
          linear-gradient(180deg, #f8fbff 0%, #eef4ff 100%);
        color: #121a2b;
      }

      * {
        box-sizing: border-box;
      }

      .maintenance-shell {
        display: grid;
        min-height: 100vh;
        padding: 1.5rem;
      }

      .maintenance-card {
        width: min(100%, 42rem);
        margin: auto;
        border: 1px solid #bec9dc;
        border-radius: 1.5rem;
        padding: 1.5rem;
        background: rgba(255, 255, 255, 0.96);
        box-shadow: 0 1.5rem 4rem rgba(18, 26, 43, 0.12);
      }

      .maintenance-card:focus-visible {
        outline: 3px solid #0f62fe;
        outline-offset: 0.35rem;
      }

      .maintenance-kicker {
        margin: 0;
        font-size: 0.875rem;
        font-weight: 800;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #7c2d12;
      }

      h1 {
        margin: 0.75rem 0 0;
        font-size: clamp(2rem, 4vw, 2.8rem);
        line-height: 1.1;
      }

      p {
        margin: 1rem 0 0;
        font-size: 1rem;
      }

      .maintenance-status {
        border: 1px solid #cbd5e1;
        border-radius: 1rem;
        padding: 1rem;
        background: #f8fafc;
      }

      .maintenance-meta {
        color: #334155;
        font-size: 0.95rem;
      }

      @media (prefers-color-scheme: dark) {
        html {
          background: #050913;
        }

        body {
          background:
            radial-gradient(circle at top, rgba(30, 58, 138, 0.34), rgba(5, 9, 19, 0.98) 58%),
            linear-gradient(180deg, #08101f 0%, #050913 100%);
          color: #f8fbff;
        }

        .maintenance-card {
          border-color: #5b728f;
          background: rgba(8, 16, 31, 0.94);
          box-shadow: 0 1.5rem 4rem rgba(2, 6, 23, 0.45);
        }

        .maintenance-kicker {
          color: #fdba74;
        }

        .maintenance-status {
          border-color: #5b728f;
          background: rgba(15, 23, 42, 0.92);
        }

        .maintenance-meta {
          color: #cbd5e1;
        }
      }
    </style>
  </head>
  <body>
    <div class="maintenance-shell">
      <main id="contenu-maintenance" class="maintenance-card" tabindex="-1">
        <p class="maintenance-kicker">Interruption temporaire</p>
        <h1>Annuaire RGAA momentanément indisponible</h1>
        <p class="maintenance-status">${message}</p>
        <p>Le service public reviendra dès que possible. L’espace de réouverture reste réservé à l’équipe de modération.</p>
        ${updatedAt ? `<p class="maintenance-meta">Dernière mise à jour: ${updatedAt}.</p>` : ''}
      </main>
    </div>
    <script>
      (function () {
        var main = document.getElementById('contenu-maintenance');
        if (main) {
          window.requestAnimationFrame(function () {
            main.focus();
          });
        }
      })();
    </script>
  </body>
</html>`
}

function sendMaintenanceUnavailable(request, response, maintenanceState) {
  const publicState = toPublicMaintenanceState(maintenanceState)
  response.setHeader('retry-after', String(publicState.retryAfterSeconds))
  response.setHeader('cache-control', 'no-store, max-age=0')

  if (
    request.path === '/sitemap.xml' ||
    request.path === '/api/sitemap' ||
    request.path === '/ai-context.json' ||
    request.path === '/api/ai-context'
  ) {
    response.status(503).type('text/plain; charset=utf-8').send('Maintenance temporaire. Merci de réessayer plus tard.')
    return
  }

  if (request.path.startsWith('/api/')) {
    response.status(503).json({
      error: 'Service temporairement indisponible pour maintenance.',
      maintenance: publicState,
    })
    return
  }

  response.status(503).type('text/html; charset=utf-8').send(buildMaintenanceHtmlDocument(publicState))
}

function parseArchiveImportMode(value) {
  if (value === 'merge' || value === 'replace') {
    return value
  }
  return null
}

function extractClientVoterId(value) {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }

  if (!/^[a-zA-Z0-9_-]{16,120}$/.test(trimmed)) {
    return null
  }

  return trimmed
}

function readCandidateIp(rawValue) {
  if (typeof rawValue !== 'string') {
    return null
  }

  const first = rawValue.split(',')[0]?.trim().replace(/^\[|\]$/g, '')
  if (!first || first.length > 100) {
    return null
  }

  if (isIP(first) === 0) {
    return null
  }

  return first
}

function readRequestIp(request) {
  return (
    readCandidateIp(request.get('x-vercel-forwarded-for')) ||
    readCandidateIp(request.get('cf-connecting-ip')) ||
    readCandidateIp(request.get('x-forwarded-for')) ||
    readCandidateIp(request.ip) ||
    readCandidateIp(request.socket?.remoteAddress ?? '') ||
    'unknown-ip'
  )
}

function buildRateLimitKey(request) {
  return `ip:${readRequestIp(request)}`
}

function createFingerprint(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 48)
}

function buildClientVoteIndexId(clientVoterId) {
  if (!clientVoterId) {
    return null
  }

  return `client:${createFingerprint(`${VOTE_FINGERPRINT_SALT}|client-index|${clientVoterId}`)}`
}

function buildVoteFingerprints(request, clientVoterId, normalizedUrl) {
  const userAgent = request.get('user-agent')?.trim().slice(0, 220) ?? 'unknown-ua'
  const requestIp = readRequestIp(request)

  const ipFingerprint = createFingerprint(
    `${VOTE_FINGERPRINT_SALT}|${normalizedUrl}|ip|${requestIp}|ua|${userAgent}`,
  )
  const ipOnlyFingerprint = createFingerprint(`${VOTE_FINGERPRINT_SALT}|${normalizedUrl}|ip-only|${requestIp}`)

  const fingerprints = {
    ip: `ip:${ipFingerprint}`,
    ipOnly: `ip-only:${ipOnlyFingerprint}`,
  }

  if (clientVoterId) {
    const clientFingerprint = createFingerprint(
      `${VOTE_FINGERPRINT_SALT}|${normalizedUrl}|client|${clientVoterId}`,
    )
    fingerprints.client = `client:${clientFingerprint}`
  }

  return fingerprints
}

function normalizeForMatch(value) {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function sanitizeSlugPart(value) {
  return normalizeForMatch(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

function computeShortHash(value) {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0
  }

  return hash.toString(36).padStart(6, '0').slice(0, 6)
}

function buildShowcaseEntrySlug(normalizedUrl) {
  try {
    const parsed = new URL(normalizedUrl)
    const hostSlug = sanitizeSlugPart(parsed.hostname.replace(/^www\./i, '')) || 'site'
    const pathParts = parsed.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => sanitizeSlugPart(segment))
      .filter(Boolean)
      .slice(0, 2)
    const base = [hostSlug, ...pathParts].join('-').slice(0, 84).replace(/-+$/g, '')
    return `${base || hostSlug}-${computeShortHash(normalizedUrl)}`
  } catch {
    return `site-${computeShortHash(normalizedUrl)}`
  }
}

function extractShowcaseSlug(value) {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim().toLowerCase()
  if (!/^[a-z0-9-]{4,120}$/.test(trimmed)) {
    return null
  }

  return trimmed
}

function extractDomainGroupSlug(value) {
  return normalizeDomainGroupSlug(value)
}

function toPublicThumbnailProxyPath(rawThumbnailUrl) {
  if (typeof rawThumbnailUrl !== 'string') {
    return null
  }

  const trimmed = rawThumbnailUrl.trim()
  if (!trimmed) {
    return null
  }

  return `/api/thumbnail-proxy?url=${encodeURIComponent(trimmed)}`
}

function withPublicThumbnailProxy(entry) {
  if (!entry || typeof entry !== 'object') {
    return entry
  }

  const proxiedThumbnailUrl = toPublicThumbnailProxyPath(entry.thumbnailUrl)
  if (!proxiedThumbnailUrl) {
    return entry
  }

  return {
    ...entry,
    thumbnailUrl: proxiedThumbnailUrl,
  }
}

function normalizeComplianceSnapshot(entry) {
  const score =
    typeof entry?.complianceScore === 'number' && Number.isFinite(entry.complianceScore)
      ? entry.complianceScore
      : null
  const statusCandidate = entry?.complianceStatus
  const status =
    statusCandidate === 'full' || statusCandidate === 'partial' || statusCandidate === 'none'
      ? statusCandidate
      : null

  if (status === 'full' && typeof score === 'number' && score < 100) {
    return {
      complianceStatus: 'partial',
      complianceStatusLabel: COMPLIANCE_LABELS.partial,
      complianceScore: score,
    }
  }

  return {
    complianceStatus: status,
    complianceStatusLabel: status ? COMPLIANCE_LABELS[status] : null,
    complianceScore: score,
  }
}

function withShowcasePublicMetadata(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.normalizedUrl !== 'string') {
    return entry
  }

  const normalizedCompliance = normalizeComplianceSnapshot(entry)
  const slug = buildShowcaseEntrySlug(entry.normalizedUrl)
  const siteHost = readSiteHost(entry.normalizedUrl)
  const siteOrigin = readSiteOrigin(entry.normalizedUrl)
  const registrableDomain = readRegistrableDomain(entry.normalizedUrl)
  const domainGroupSlug = registrableDomain ? buildDomainGroupSlug(registrableDomain) : null
  return {
    ...entry,
    ...normalizedCompliance,
    slug,
    profilePath: `/site/${slug}`,
    siteHost,
    siteOrigin,
    registrableDomain,
    domainGroupSlug,
    domainGroupPath: domainGroupSlug ? resolveDomainGroupPath(domainGroupSlug) : null,
    hasAccessibilityPage: Boolean(entry.accessibilityPageUrl),
  }
}

function toSiblingPreview(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.normalizedUrl !== 'string') {
    return null
  }

  const normalizedCompliance = normalizeComplianceSnapshot(entry)
  return {
    normalizedUrl: entry.normalizedUrl,
    slug: typeof entry.slug === 'string' ? entry.slug : null,
    profilePath: typeof entry.profilePath === 'string' ? entry.profilePath : null,
    siteTitle: typeof entry.siteTitle === 'string' ? entry.siteTitle : entry.normalizedUrl,
    updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
    category: typeof entry.category === 'string' ? entry.category : 'Autre',
    complianceStatus: normalizedCompliance.complianceStatus,
    complianceStatusLabel: normalizedCompliance.complianceStatusLabel,
    complianceScore: normalizedCompliance.complianceScore,
    accessibilityPageUrl:
      typeof entry.accessibilityPageUrl === 'string' ? entry.accessibilityPageUrl : null,
    hasAccessibilityPage: Boolean(entry.accessibilityPageUrl),
  }
}

function buildPublishedDomainContext(entry, domainGroup) {
  if (!entry || !domainGroup) {
    return null
  }

  const siblings = domainGroup.children
    .filter((candidate) => candidate.normalizedUrl !== entry.normalizedUrl)
    .slice(0, domainGroup.siblingPreviewLimit)

  return {
    registrableDomain: domainGroup.registrableDomain,
    groupSlug: domainGroup.groupSlug,
    groupPath: domainGroup.siteCount > 1 ? domainGroup.groupPath : null,
    siteCount: domainGroup.siteCount,
    siblingCount: Math.max(0, domainGroup.siteCount - 1),
    role:
      domainGroup.siteCount <= 1
        ? 'standalone'
        : domainGroup.primaryEntry?.normalizedUrl === entry.normalizedUrl
          ? 'primary'
          : 'child',
    primarySiteTitle: domainGroup.primaryEntry?.siteTitle ?? null,
    primarySitePath: domainGroup.primaryEntry?.profilePath ?? null,
    primaryNormalizedUrl: domainGroup.primaryEntry?.normalizedUrl ?? null,
    statusSummary: domainGroup.statusSummary,
    siblings,
  }
}

function toPublicDomainGroup(domainGroup) {
  if (!domainGroup) {
    return null
  }

  return {
    groupSlug: domainGroup.groupSlug,
    groupPath: domainGroup.groupPath,
    registrableDomain: domainGroup.registrableDomain,
    siteCount: domainGroup.siteCount,
    updatedAt: domainGroup.updatedAt,
    statusSummary: domainGroup.statusSummary,
    primaryEntry: domainGroup.primaryEntry,
    children: domainGroup.children,
  }
}

function buildPendingDomainContext(entry, { publishedGroup, pendingEntriesByGroupSlug }) {
  if (!entry || typeof entry.normalizedUrl !== 'string') {
    return null
  }

  const registrableDomain =
    typeof entry.registrableDomain === 'string'
      ? entry.registrableDomain
      : readRegistrableDomain(entry.normalizedUrl)
  const groupSlug =
    typeof entry.domainGroupSlug === 'string'
      ? entry.domainGroupSlug
      : registrableDomain
        ? buildDomainGroupSlug(registrableDomain)
        : null

  if (!registrableDomain || !groupSlug) {
    return null
  }

  const pendingSiblings = (pendingEntriesByGroupSlug.get(groupSlug) ?? [])
    .filter((candidate) => candidate.normalizedUrl !== entry.normalizedUrl)
    .slice(0, 6)
    .map((candidate) => toSiblingPreview(candidate))
    .filter(Boolean)
  const publishedSiblings = publishedGroup
    ? publishedGroup.children.slice(0, publishedGroup.siblingPreviewLimit)
    : []

  return {
    registrableDomain,
    groupSlug,
    groupPath:
      (publishedGroup && publishedGroup.siteCount > 1 ? publishedGroup.groupPath : null) ??
      resolveDomainGroupPath(groupSlug),
    siteCount: publishedGroup?.siteCount ?? 0,
    publishedSiteCount: publishedGroup?.siteCount ?? 0,
    pendingSiteCount: (pendingEntriesByGroupSlug.get(groupSlug) ?? []).length,
    siblingCount: publishedGroup?.siteCount ?? 0,
    role:
      publishedGroup?.primaryEntry?.normalizedUrl === entry.normalizedUrl
        ? 'primary'
        : publishedGroup?.siteCount
          ? 'child'
          : 'standalone',
    primarySiteTitle: publishedGroup?.primaryEntry?.siteTitle ?? null,
    primarySitePath: publishedGroup?.primaryEntry?.profilePath ?? null,
    primaryNormalizedUrl: publishedGroup?.primaryEntry?.normalizedUrl ?? null,
    statusSummary:
      publishedGroup?.statusSummary ?? {
        full: 0,
        partial: 0,
        none: 0,
        unknown: 0,
      },
    siblings: publishedSiblings,
    pendingSiblings,
  }
}

function attachDomainContextToPublishedEntries(entries) {
  const groups = buildDomainGroups(entries)

  return {
    groups,
    entries: entries.map((entry) => ({
      ...entry,
      domainContext: buildPublishedDomainContext(entry, groups.groupsByUrl.get(entry.normalizedUrl)),
    })),
  }
}

function attachDomainContextToPendingEntries(pendingEntries, publishedGroups) {
  const pendingWithMetadata = pendingEntries.map((entry) => withShowcasePublicMetadata(entry))
  const pendingEntriesByGroupSlug = new Map()

  for (const entry of pendingWithMetadata) {
    if (!entry.domainGroupSlug) {
      continue
    }

    const current = pendingEntriesByGroupSlug.get(entry.domainGroupSlug) ?? []
    current.push(entry)
    pendingEntriesByGroupSlug.set(entry.domainGroupSlug, current)
  }

  return pendingWithMetadata.map((entry) => ({
    ...entry,
    domainContext: buildPendingDomainContext(entry, {
      publishedGroup: entry.domainGroupSlug
        ? publishedGroups.groupsBySlug.get(entry.domainGroupSlug) ?? null
        : null,
      pendingEntriesByGroupSlug,
    }),
  }))
}

async function buildSubmissionDomainSnapshot() {
  const [publishedEntries, pendingEntries, blockedUrls] = await Promise.all([
    showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT }),
    showcaseStorage.listPending({ limit: MAX_PENDING_ARCHIVE_SCAN_LIMIT }),
    showcaseStorage.listSiteBlocklist(),
  ])
  const blockedSet = new Set(blockedUrls)
  const visiblePublishedEntries = publishedEntries
    .filter((entry) => !blockedSet.has(entry.normalizedUrl))
    .map((entry) => withShowcasePublicMetadata(entry))
  const publishedGroups = buildDomainGroups(visiblePublishedEntries)
  const pendingEntriesWithDomain = attachDomainContextToPendingEntries(pendingEntries, publishedGroups)
  const publishedEntriesWithDomain = visiblePublishedEntries.map((entry) => ({
    ...entry,
    domainContext: buildPublishedDomainContext(entry, publishedGroups.groupsByUrl.get(entry.normalizedUrl)),
  }))

  return {
    publishedEntries: publishedEntriesWithDomain,
    pendingEntries: pendingEntriesWithDomain,
    publishedGroups,
  }
}

function buildCandidateDomainContext(entryLike, domainSnapshot) {
  if (!entryLike || typeof entryLike.normalizedUrl !== 'string') {
    return null
  }

  const publicEntry = withShowcasePublicMetadata(entryLike)
  const groupSlug = publicEntry.domainGroupSlug
  const publishedGroup = groupSlug
    ? domainSnapshot.publishedGroups.groupsBySlug.get(groupSlug) ?? null
    : null
  const pendingSameDomain = groupSlug
    ? domainSnapshot.pendingEntries.filter((candidate) => candidate.domainContext?.groupSlug === groupSlug)
    : []

  return {
    registrableDomain: publicEntry.registrableDomain ?? null,
    groupSlug,
    groupPath:
      (publishedGroup && publishedGroup.siteCount > 1 ? publishedGroup.groupPath : null) ??
      (groupSlug ? resolveDomainGroupPath(groupSlug) : null),
    siteCount: publishedGroup?.siteCount ?? 0,
    publishedSiteCount: publishedGroup?.siteCount ?? 0,
    pendingSiteCount: pendingSameDomain.length,
    siblingCount: publishedGroup?.siteCount ?? 0,
    role: publishedGroup?.siteCount ? 'child' : 'standalone',
    primarySiteTitle: publishedGroup?.primaryEntry?.siteTitle ?? null,
    primarySitePath: publishedGroup?.primaryEntry?.profilePath ?? null,
    primaryNormalizedUrl: publishedGroup?.primaryEntry?.normalizedUrl ?? null,
    statusSummary:
      publishedGroup?.statusSummary ?? {
        full: 0,
        partial: 0,
        none: 0,
        unknown: 0,
      },
    siblings: publishedGroup ? publishedGroup.children.slice(0, publishedGroup.siblingPreviewLimit) : [],
    pendingSiblings: pendingSameDomain
      .filter((candidate) => candidate.normalizedUrl !== entryLike.normalizedUrl)
      .slice(0, 6)
      .map((candidate) => toSiblingPreview(candidate))
      .filter(Boolean),
  }
}

function withCandidateDomainContext(entryLike, domainSnapshot) {
  const publicEntry = withShowcasePublicMetadata(entryLike)
  return {
    ...publicEntry,
    domainContext: buildCandidateDomainContext(publicEntry, domainSnapshot),
  }
}

// `selfKind` is set when the context was computed after saving the entry itself ('published' or
// 'pending'), so the entry is not counted among the sites the domain "already" has.
function buildSubsiteContextMessage(prefix, domainContext, suffix, selfKind = null) {
  if (!domainContext || typeof domainContext.registrableDomain !== 'string') {
    return prefix
  }

  const publishedCount = Math.max(
    0,
    (domainContext.publishedSiteCount ?? domainContext.siteCount ?? 0) - (selfKind === 'published' ? 1 : 0),
  )
  const pendingCount = Math.max(0, (domainContext.pendingSiteCount ?? 0) - (selfKind === 'pending' ? 1 : 0))
  if (publishedCount <= 0 && pendingCount <= 0) {
    return prefix
  }
  const details = []
  if (publishedCount > 0) {
    details.push(`${publishedCount} fiche(s) publiée(s)`)
  }
  if (pendingCount > 0) {
    details.push(`${pendingCount} soumission(s) en attente`)
  }

  return `${prefix} Le domaine ${domainContext.registrableDomain} compte déjà ${details.join(' et ')}. ${suffix}`
}

function sanitizePublicSubmissionCategory(value) {
  const sanitizedCategory = sanitizeCategory(value)
  const normalized = normalizeForMatch(sanitizedCategory)
  return PUBLIC_SUBMISSION_CATEGORY_BY_NORMALIZED.get(normalized) ?? PUBLIC_SUBMISSION_CATEGORY_FALLBACK
}

function normalizeSiteInsightForSubmission(siteInsight) {
  return {
    normalizedUrl: typeof siteInsight?.normalizedUrl === 'string' ? siteInsight.normalizedUrl : '',
    siteTitle: typeof siteInsight?.siteTitle === 'string' ? siteInsight.siteTitle : '',
    thumbnailUrl: typeof siteInsight?.thumbnailUrl === 'string' ? siteInsight.thumbnailUrl : null,
    accessibilityPageUrl:
      typeof siteInsight?.accessibilityPageUrl === 'string' ? siteInsight.accessibilityPageUrl : null,
    complianceStatus:
      siteInsight?.complianceStatus === 'full' ||
      siteInsight?.complianceStatus === 'partial' ||
      siteInsight?.complianceStatus === 'none'
        ? siteInsight.complianceStatus
        : null,
    complianceStatusLabel:
      typeof siteInsight?.complianceStatusLabel === 'string' ? siteInsight.complianceStatusLabel : null,
    complianceScore:
      typeof siteInsight?.complianceScore === 'number' && Number.isFinite(siteInsight.complianceScore)
        ? siteInsight.complianceScore
        : null,
    rgaaBaseline: '4.1',
    rgaaBaselineEdited: false,
    updatedAt: typeof siteInsight?.updatedAt === 'string' ? siteInsight.updatedAt : new Date().toISOString(),
  }
}

function requireModerationAuth(request, response, next) {
  const configuredToken = readModerationToken()
  if (!configuredToken) {
    sendJsonError(
      response,
      503,
      'Modération indisponible: définissez MODERATION_API_TOKEN pour activer la validation manuelle.',
    )
    return
  }

  if (!isStrongModerationToken(configuredToken)) {
    sendJsonError(
      response,
      503,
      `Modération indisponible: MODERATION_API_TOKEN doit contenir au moins ${MIN_MODERATION_TOKEN_LENGTH} caractères.`,
    )
    return
  }

  const providedToken =
    request.get('x-moderation-token')?.trim() ||
    parseAuthorizationToken(request)

  if (!providedToken || !safeTokenEquals(providedToken, configuredToken)) {
    sendJsonError(response, 401, 'Accès modération refusé.')
    return
  }

  next()
}

async function findSensitiveSubmissionReasons(siteInsight) {
  const reasons = []
  const title = typeof siteInsight.siteTitle === 'string' ? siteInsight.siteTitle.trim() : ''
  if (title.length < 3 || title.length > 120) {
    reasons.push('Titre de site atypique: longueur hors plage attendue pour publication automatique.')
  }

  const haystack = normalizeForMatch(
    `${siteInsight.siteTitle} ${siteInsight.normalizedUrl} ${siteInsight.accessibilityPageUrl ?? ''}`,
  )
  for (const dictionary of SENSITIVE_SUBMISSION_DICTIONARIES) {
    const matchedTokens = dictionary.tokens
      .filter((token) => haystack.includes(normalizeForMatch(token)))
      .slice(0, 4)
    if (matchedTokens.length <= 0) {
      continue
    }

    reasons.push(`${dictionary.reason} Mots-clés détectés: ${matchedTokens.join(', ')}.`)
  }

  const blocklistProjectReason = await readBlocklistProjectSensitiveReason(siteInsight.normalizedUrl)
  if (blocklistProjectReason) {
    reasons.push(blocklistProjectReason)
  }

  return reasons
}

function formatManualReviewReason(reasons) {
  if (!Array.isArray(reasons) || reasons.length === 0) {
    return null
  }

  return reasons
    .map((reason) => String(reason).trim())
    .filter(Boolean)
    .join(' ')
}

async function getManualReviewReasons(siteInsight, { complianceConsistencyIssue = null } = {}) {
  const reasons = []
  const [sensitiveReasons, thumbnailReviewReason] = await Promise.all([
    findSensitiveSubmissionReasons(siteInsight),
    readSubmissionThumbnailReviewReason(siteInsight.thumbnailUrl),
  ])
  reasons.push(...sensitiveReasons)

  if (typeof complianceConsistencyIssue === 'string' && complianceConsistencyIssue.trim()) {
    reasons.push(complianceConsistencyIssue.trim())
  }

  if (!siteInsight.accessibilityPageUrl) {
    reasons.push('Aucune déclaration d’accessibilité détectée.')
  } else if (hasAccessibilityDomainMismatch(siteInsight.normalizedUrl, siteInsight.accessibilityPageUrl)) {
    reasons.push('La déclaration d’accessibilité détectée pointe vers un domaine différent du site soumis.')
  }

  if (thumbnailReviewReason) {
    reasons.push(thumbnailReviewReason)
  }

  if (!AUTO_PUBLISH_STATUSES.has(siteInsight.complianceStatus ?? '')) {
    reasons.push('Niveau de conformité insuffisant pour publication automatique.')
  }

  return reasons
}

function readMostRecentUpdatedAt(entries) {
  const latestTimestamp = entries.reduce((currentLatest, entry) => {
    const updatedAt = Date.parse(entry.updatedAt)
    if (Number.isNaN(updatedAt)) {
      return currentLatest
    }
    return Math.max(currentLatest, updatedAt)
  }, 0)

  return latestTimestamp > 0 ? new Date(latestTimestamp).toISOString() : new Date().toISOString()
}

app.use(
  helmet({
    contentSecurityPolicy: false,
  }),
)

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: buildRateLimitKey,
    standardHeaders: true,
    legacyHeaders: false,
    validate: rateLimitValidationOptions,
    handler: (_request, response, _next, options) => {
      sendJsonError(
        response,
        options.statusCode,
        'Trop de requêtes. Merci de réessayer dans quelques minutes.',
      )
    },
  }),
)

app.use(express.json({ limit: '3mb' }))

function createSubmissionLimiter(max, stage) {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    max,
    keyGenerator: buildRateLimitKey,
    standardHeaders: true,
    legacyHeaders: false,
    validate: rateLimitValidationOptions,
    handler: (request, response, _next, options) => {
      void sendSubmissionFailure(response, request, {
        stage,
        inputUrl: request.body?.url,
        statusCode: options.statusCode,
        message: 'Trop de soumissions depuis votre connexion. Merci de réessayer dans une heure.',
        errorCode: 'rate-limited',
      }).catch((error) => {
        console.error('Unable to send rate-limited submission response', error)
        if (!response.headersSent) {
          sendJsonError(response, options.statusCode, 'Trop de soumissions. Merci de réessayer dans une heure.')
        }
      })
    },
  })
}

// Preview and confirmation are counted separately so that one submission (preview + confirm)
// and a few corrected retries never exhaust the confirmation quota.
const submissionPreviewLimiter = createSubmissionLimiter(20, 'preview')
const submissionConfirmLimiter = createSubmissionLimiter(10, 'confirmation')
const submissionFailureReportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: buildRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidationOptions,
  message: {
    error: 'Trop de signalements. Merci de réessayer plus tard.',
  },
})

function submissionLimiter(request, response, next) {
  const limiter = isPreviewRequested(request) ? submissionPreviewLimiter : submissionConfirmLimiter
  return limiter(request, response, next)
}

const voteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 25,
  keyGenerator: buildRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidationOptions,
  message: {
    error: "Trop de votes. Merci de réessayer dans une heure.",
  },
})

const moderationAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyGenerator: buildRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  validate: rateLimitValidationOptions,
  skipSuccessfulRequests: true,
  message: {
    error: 'Trop de tentatives d’accès modération. Réessayez dans quelques minutes.',
  },
})

app.use('/api/moderation', moderationAuthLimiter)

app.use(async (request, response, next) => {
  if (isMaintenanceBypassPath(request.path)) {
    next()
    return
  }

  try {
    const maintenanceState = await showcaseStorage.getMaintenanceState()
    if (!maintenanceState?.enabled) {
      next()
      return
    }

    sendMaintenanceUnavailable(request, response, maintenanceState)
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected maintenance gate error', error)
    sendJsonError(response, 500, 'Erreur interne lors de la vérification du mode maintenance.')
  }
})

app.get(['/sitemap.xml', '/api/sitemap'], async (_request, response) => {
  const baseUrl = resolvePublicAppUrl()
  let lastModified = null
  let siteProfileEntries = []
  let domainGroupEntries = []

  try {
    const [entries, blockedUrls] = await Promise.all([
      showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT }),
      showcaseStorage.listSiteBlocklist(),
    ])
    const blockedSet = new Set(blockedUrls)
    const visibleEntries = entries.filter((entry) => !blockedSet.has(entry.normalizedUrl))
    lastModified = readMostRecentUpdatedAt(visibleEntries.length > 0 ? visibleEntries : entries)

    const profileBySlug = new Map()
    for (const entry of visibleEntries) {
      const slug = buildShowcaseEntrySlug(entry.normalizedUrl)
      const current = profileBySlug.get(slug)
      if (!current || Date.parse(entry.updatedAt) > Date.parse(current.updatedAt)) {
        profileBySlug.set(slug, entry)
      }
    }

    siteProfileEntries = Array.from(profileBySlug.entries()).map(([slug, entry]) => ({
      path: `/site/${slug}`,
      lastModified: entry.updatedAt,
      changeFrequency: 'weekly',
      priority: 0.7,
    }))
    domainGroupEntries = buildDomainGroups(
      visibleEntries.map((entry) => withShowcasePublicMetadata(entry)),
    ).groups
      .filter((group) => group.siteCount > 1 && group.groupPath)
      .map((group) => ({
        path: group.groupPath,
        lastModified: group.updatedAt,
        changeFrequency: 'weekly',
        priority: 0.65,
      }))
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      console.error('Sitemap uses fallback date because storage is unavailable', error.message)
    } else {
      console.error('Unexpected sitemap generation error', error)
    }
  }

  const sitemapXml = buildSitemapXml(baseUrl, [
    {
      path: '/',
      lastModified,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      path: '/plan-du-site',
      lastModified,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      path: '/accessibilite',
      lastModified: accessibilityAuditSummary.auditDateIso,
      changeFrequency: 'monthly',
      priority: 0.9,
    },
    ...domainGroupEntries,
    ...siteProfileEntries,
  ])

  response.setHeader('content-type', 'application/xml; charset=utf-8')
  response.setHeader('cache-control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400')
  response.status(200).send(sitemapXml)
})

app.get(['/ai-context.json', '/api/ai-context'], async (_request, response) => {
  const baseUrl = resolvePublicAppUrl()
  let entries = []
  let domainGroups = []

  try {
    entries = (await showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT }))
      .map((entry) => withShowcasePublicMetadata(entry))
    domainGroups = buildDomainGroups(entries)
      .groups
      .filter((group) => group.siteCount > 1)
      .map((group) => toPublicDomainGroup(group))
      .filter(Boolean)
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      console.error('AI context uses empty dataset because storage is unavailable', error.message)
    } else {
      console.error('Unexpected AI context generation error', error)
    }
  }

  const payload = buildAiContextPayload({ baseUrl, entries, domainGroups })
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'public, max-age=300, s-maxage=300, stale-while-revalidate=600')
  response.status(200).json(payload)
})

const AGENT_DISCOVERY_LINKS = [
  '</llms.txt>; rel="describedby"; type="text/plain"',
  '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
  '</.well-known/api-catalog>; rel="api-catalog"',
]

async function readVisiblePublishedEntries() {
  const [entries, blockedUrls] = await Promise.all([
    showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT }),
    showcaseStorage.listSiteBlocklist(),
  ])
  const blockedSet = new Set(blockedUrls)
  return entries
    .filter((entry) => !blockedSet.has(entry.normalizedUrl))
    .map((entry) => withShowcasePublicMetadata(entry))
}

function sendMarkdown(response, { baseUrl, htmlPath, markdown, lastModified = null }) {
  response.setHeader('content-type', 'text/markdown; charset=utf-8')
  response.setHeader('vary', 'Accept')
  // The HTML page stays the indexable original: the Markdown rendition points to it and is not indexed.
  response.setHeader('x-robots-tag', 'noindex, follow')
  response.setHeader(
    'link',
    [`<${new URL(htmlPath, `${baseUrl}/`).toString()}>; rel="canonical"`, ...AGENT_DISCOVERY_LINKS].join(', '),
  )
  response.setHeader('cache-control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=600')
  const lastModifiedTimestamp = lastModified ? Date.parse(lastModified) : Number.NaN
  if (!Number.isNaN(lastModifiedTimestamp)) {
    response.setHeader('last-modified', new Date(lastModifiedTimestamp).toUTCString())
  }
  response.status(200).send(markdown)
}

function sendMarkdownNotFound(response, message) {
  response.setHeader('content-type', 'text/markdown; charset=utf-8')
  response.setHeader('x-robots-tag', 'noindex')
  response.setHeader('cache-control', 'public, max-age=60, s-maxage=60')
  response.status(404).send(`# Page introuvable\n\n${message}\n\n[Retour à l’annuaire](/index.md)\n`)
}

// Markdown renditions of the public pages: `/index.md`, `/plan-du-site.md`, `/accessibilite.md`,
// `/site/{slug}.md`, `/domaine/{groupSlug}.md`. On Vercel they arrive as `/api/markdown/{path}`,
// including HTML URLs requested with `Accept: text/markdown` (see vercel.json).
app.get([/^\/api\/markdown\/(.+)$/, /^\/(.+)\.md$/], async (request, response) => {
  const page = resolveMarkdownPage(request.params[0])
  if (!page) {
    sendMarkdownNotFound(response, 'Aucune version Markdown n’existe pour cette adresse.')
    return
  }

  const baseUrl = resolvePublicAppUrl()
  const htmlPath = toCanonicalHtmlPath(page)

  try {
    if (page.kind === 'accessibility') {
      sendMarkdown(response, {
        baseUrl,
        htmlPath,
        markdown: buildAccessibilityMarkdown({ baseUrl }),
        lastModified: accessibilityAuditSummary.auditDateIso,
      })
      return
    }

    const visibleEntries = await readVisiblePublishedEntries()
    const { groups, entries } = attachDomainContextToPublishedEntries(visibleEntries)
    const multiSiteGroups = groups.groups.filter((group) => group.siteCount > 1)

    if (page.kind === 'sitemap') {
      sendMarkdown(response, {
        baseUrl,
        htmlPath,
        markdown: buildSiteMapMarkdown({ baseUrl, domainGroups: multiSiteGroups }),
        lastModified: readMostRecentUpdatedAt(entries),
      })
      return
    }

    if (page.kind === 'home') {
      const readQueryText = (value, maxLength) =>
        typeof value === 'string' ? value.slice(0, maxLength).trim() : ''
      const search = readQueryText(firstQueryValue(request.query.recherche), 120)
      const statusQuery = readQueryText(firstQueryValue(request.query.statut), 10)
      const status = ['full', 'partial', 'none'].includes(statusQuery) ? statusQuery : ''
      const category = readQueryText(firstQueryValue(request.query.categorie), 60)
      const filtered = search || status || category
        ? new Set(
            (
              await showcaseStorage.list({
                search: search || undefined,
                status: status || undefined,
                category: category || undefined,
                limit: MAX_SHOWCASE_ENTRY_LIMIT,
              })
            ).map((entry) => entry.normalizedUrl),
          )
        : null
      const listed = filtered ? entries.filter((entry) => filtered.has(entry.normalizedUrl)) : entries
      sendMarkdown(response, {
        baseUrl,
        htmlPath,
        markdown: buildHomeMarkdown({
          baseUrl,
          entries: listed,
          total: listed.length,
          filters: { search, status, category },
        }),
        lastModified: readMostRecentUpdatedAt(entries),
      })
      return
    }

    if (page.kind === 'domain') {
      const group = multiSiteGroups.find((candidate) => candidate.groupSlug === page.slug)
      if (!group) {
        sendMarkdownNotFound(response, 'Aucun domaine multi-sites ne correspond à cette adresse.')
        return
      }
      sendMarkdown(response, {
        baseUrl,
        htmlPath,
        markdown: buildDomainGroupMarkdown({ baseUrl, group }),
        lastModified: readMostRecentUpdatedAt(group.children),
      })
      return
    }

    const entry = entries.find((candidate) => candidate.slug === page.slug)
    if (!entry) {
      const redirectedUrl = await showcaseStorage.resolveSlugRedirect(page.slug)
      const redirected = redirectedUrl ? entries.find((candidate) => candidate.normalizedUrl === redirectedUrl) : null
      if (redirected?.profilePath) {
        response.redirect(301, toMarkdownPath(redirected.profilePath))
        return
      }
      sendMarkdownNotFound(response, 'La fiche demandée n’a pas été trouvée dans l’annuaire RGAA.')
      return
    }

    sendMarkdown(response, {
      baseUrl,
      htmlPath: entry.profilePath,
      markdown: buildSiteProfileMarkdown({ baseUrl, entry }),
      lastModified: readMostRecentUpdatedAt([entry]),
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error while rendering Markdown page', error)
    sendJsonError(response, 500, 'Erreur lors de la génération de la version Markdown.')
  }
})

// RFC 9727 API catalog: points agents to the OpenAPI description and documentation of the public API.
app.get(['/.well-known/api-catalog', '/api/api-catalog'], (_request, response) => {
  const baseUrl = resolvePublicAppUrl()
  response.setHeader(
    'content-type',
    'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"; charset=utf-8',
  )
  response.setHeader('cache-control', 'public, max-age=3600, s-maxage=86400')
  response.status(200).send(
    JSON.stringify({
      linkset: [
        {
          anchor: `${baseUrl}/api`,
          'service-desc': [{ href: `${baseUrl}/openapi.json`, type: 'application/openapi+json' }],
          'service-doc': [{ href: `${baseUrl}/llms-full.txt`, type: 'text/plain' }],
          status: [{ href: `${baseUrl}/api/health`, type: 'application/json' }],
        },
      ],
    }),
  )
})

app.get('/api/maintenance', async (_request, response) => {
  try {
    const maintenanceState = await showcaseStorage.getMaintenanceState()
    response.setHeader('cache-control', 'no-store, max-age=0')
    response.json(toPublicMaintenanceState(maintenanceState))
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/maintenance', error)
    sendJsonError(response, 500, 'Erreur lors de la lecture du mode maintenance.')
  }
})

app.get('/api/health', async (_request, response) => {
  try {
    const maintenanceState = await showcaseStorage.getMaintenanceState()
    response.json({
      ok: true,
      storage: showcaseStorage.mode,
      moderation: {
        enabled: Boolean(readModerationToken()),
      },
      maintenance: toPublicMaintenanceState(maintenanceState),
      notifications: {
        githubIssues: isGithubNotifierEnabled(),
      },
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/health', error)
    sendJsonError(response, 500, 'Erreur lors de la lecture de l’état du service.')
  }
})

app.get('/api/thumbnail-proxy', async (request, response) => {
  const rawUrl = firstQueryValue(request.query.url)
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    sendJsonError(response, 400, "Le paramètre d'URL de vignette est obligatoire.")
    return
  }

  let validatedUrl
  try {
    validatedUrl = await validatePublicHttpUrl(rawUrl)
  } catch (error) {
    if (error instanceof SiteInsightError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected URL validation error in /api/thumbnail-proxy', error)
    sendJsonError(response, 500, "Erreur interne lors de la validation de l'URL de vignette.")
    return
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), THUMBNAIL_PROXY_TIMEOUT_MS)

  try {
    let remoteResponse = null
    let finalThumbnailUrl = validatedUrl

    for (let redirectCount = 0; redirectCount <= THUMBNAIL_PROXY_MAX_REDIRECTS; redirectCount += 1) {
      remoteResponse = await fetch(finalThumbnailUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'Annuaire-RGAA/1.0 (+https://www.annuaire-rgaa.fr)',
          accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        },
      })

      if (!(remoteResponse.status >= 300 && remoteResponse.status < 400)) {
        break
      }

      if (redirectCount >= THUMBNAIL_PROXY_MAX_REDIRECTS) {
        throw new SiteInsightError('La vignette distante redirige trop de fois.', 502)
      }

      const redirectUrl = resolveRedirectUrl(
        remoteResponse.headers.get('location') ?? '',
        finalThumbnailUrl,
      )
      if (!redirectUrl) {
        throw new SiteInsightError('La vignette distante redirige vers une URL non prise en charge.', 502)
      }

      finalThumbnailUrl = await validatePublicHttpUrl(redirectUrl)
    }

    if (!remoteResponse) {
      throw new SiteInsightError('Réponse distante introuvable.', 502)
    }

    if (!remoteResponse.ok) {
      throw new SiteInsightError(
        `La vignette distante a répondu avec le statut ${remoteResponse.status}.`,
        502,
      )
    }

    const contentLengthHeader = Number.parseInt(remoteResponse.headers.get('content-length') ?? '', 10)
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > THUMBNAIL_PROXY_MAX_BYTES) {
      throw new SiteInsightError('La vignette distante dépasse la taille autorisée.', 413)
    }

    const payload = await readBinaryBodyWithLimit(remoteResponse, THUMBNAIL_PROXY_MAX_BYTES)
    const contentType = resolveThumbnailContentType(
      remoteResponse.headers.get('content-type') ?? '',
      payload,
      finalThumbnailUrl,
    )
    if (!contentType) {
      throw new SiteInsightError("La ressource distante n'est pas une image.", 422)
    }

    response.setHeader('cache-control', THUMBNAIL_PROXY_CACHE_CONTROL)
    response.setHeader('content-type', contentType)
    response.setHeader('x-content-type-options', 'nosniff')
    response.status(200).send(payload)
  } catch (error) {
    if (error instanceof SiteInsightError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      sendJsonError(response, 504, 'Le chargement de la vignette a expiré.')
      return
    }

    console.error('Unexpected error in /api/thumbnail-proxy', error)
    sendJsonError(response, 502, 'Impossible de récupérer la vignette distante.')
  } finally {
    clearTimeout(timeout)
  }
})

app.get('/api/showcase', async (request, response) => {
  try {
    const slugFilter = extractShowcaseSlug(firstQueryValue(request.query.slug))
    const entries = await showcaseStorage.list({
      search: firstQueryValue(request.query.search),
      status: firstQueryValue(request.query.status),
      category: firstQueryValue(request.query.category),
      limit: slugFilter ? MAX_SHOWCASE_ENTRY_LIMIT : firstQueryValue(request.query.limit),
    })
    const siteBlocklist = new Set(await showcaseStorage.listSiteBlocklist())
    const voteBlocklist = new Set(await showcaseStorage.listVoteBlocklist())
    const visibleEntries = entries.filter((entry) => !siteBlocklist.has(entry.normalizedUrl))

    const clientVoterId = extractClientVoterId(firstQueryValue(request.query.clientVoterId))
    const clientVoteIndexId = buildClientVoteIndexId(clientVoterId)
    const votedUrls = clientVoteIndexId ? await showcaseStorage.listClientVotedUrls(clientVoteIndexId) : new Set()
    const entriesWithVoteState = visibleEntries.map((entry) => ({
      ...entry,
      hasUpvoted: clientVoteIndexId ? votedUrls.has(entry.normalizedUrl) : false,
      votesBlocked: voteBlocklist.has(entry.normalizedUrl),
    })).map((entry) => withPublicThumbnailProxy(withShowcasePublicMetadata(entry)))
    const { groups: domainGroups, entries: entriesWithDomainContext } = attachDomainContextToPublishedEntries(
      entriesWithVoteState,
    )
    let filteredEntries = slugFilter
      ? entriesWithDomainContext.filter((entry) => entry.slug === slugFilter)
      : entriesWithDomainContext
    let redirectPath = null

    if (slugFilter && filteredEntries.length === 0) {
      const normalizedRedirectUrl = await showcaseStorage.resolveSlugRedirect(slugFilter)
      if (normalizedRedirectUrl && !siteBlocklist.has(normalizedRedirectUrl)) {
        const redirectedEntry =
          entriesWithDomainContext.find((entry) => entry.normalizedUrl === normalizedRedirectUrl) ?? null
        if (redirectedEntry?.profilePath && redirectedEntry.profilePath !== `/site/${slugFilter}`) {
          filteredEntries = [redirectedEntry]
          redirectPath = redirectedEntry.profilePath
        }
      }
    }

    const lastModifiedSource = filteredEntries.length > 0 ? filteredEntries : entriesWithDomainContext

    response.setHeader(
      'cache-control',
      clientVoteIndexId ? 'private, no-store' : 'public, max-age=120, s-maxage=120, stale-while-revalidate=600',
    )
    response.setHeader('last-modified', readMostRecentUpdatedAt(lastModifiedSource))
    if (redirectPath) {
      response.setHeader('x-rgaa-canonical-profile', redirectPath)
    }
    response.json({
      entries: filteredEntries,
      total: filteredEntries.length,
      domainGroups: domainGroups.groups
        .filter((group) => group.siteCount > 1)
        .map((group) => toPublicDomainGroup(group))
        .filter(Boolean),
      storage: showcaseStorage.mode,
      redirectPath,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/showcase', error)
    sendJsonError(response, 500, 'Erreur lors de la lecture de la vitrine.')
  }
})

app.get('/api/domain-groups', async (request, response) => {
  try {
    const requestedSlug = extractDomainGroupSlug(firstQueryValue(request.query.slug))
    const entries = await showcaseStorage.list({
      limit: MAX_SHOWCASE_ENTRY_LIMIT,
    })
    const siteBlocklist = new Set(await showcaseStorage.listSiteBlocklist())
    const visibleEntries = entries
      .filter((entry) => !siteBlocklist.has(entry.normalizedUrl))
      .map((entry) => withPublicThumbnailProxy(withShowcasePublicMetadata(entry)))
    const groups = buildDomainGroups(visibleEntries).groups.filter((group) => group.siteCount > 1)
    const filteredGroups = requestedSlug
      ? groups.filter((group) => group.groupSlug === requestedSlug)
      : groups

    if (requestedSlug && filteredGroups.length === 0) {
      sendJsonError(response, 404, 'Aucun domaine multi-sites ne correspond à cette adresse.')
      return
    }

    response.setHeader('cache-control', 'public, max-age=120, s-maxage=120, stale-while-revalidate=600')
    response.setHeader('last-modified', readMostRecentUpdatedAt(filteredGroups))
    response.json({
      groups: filteredGroups.map((group) => toPublicDomainGroup(group)).filter(Boolean),
      total: filteredGroups.length,
      storage: showcaseStorage.mode,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/domain-groups', error)
    sendJsonError(response, 500, 'Erreur lors de la lecture des domaines multi-sites.')
  }
})

app.get('/api/showcase/vote-state', async (request, response) => {
  try {
    const clientVoterId = extractClientVoterId(firstQueryValue(request.query.clientVoterId))
    const clientVoteIndexId = buildClientVoteIndexId(clientVoterId)
    const votedUrls = clientVoteIndexId ? await showcaseStorage.listClientVotedUrls(clientVoteIndexId) : new Set()
    const verifiedVotedEntries = await Promise.all(
      Array.from(votedUrls).map(async (normalizedUrl) => {
        const fingerprints = buildVoteFingerprints(request, clientVoterId, normalizedUrl)
        const hasActiveVote = await showcaseStorage.hasVoted(normalizedUrl, fingerprints)
        if (!hasActiveVote) {
          return null
        }

        const entry = await showcaseStorage.getByNormalizedUrl(normalizedUrl)
        if (!entry) {
          return null
        }

        return {
          normalizedUrl,
          entry,
        }
      }),
    )
    const verifiedVotes = verifiedVotedEntries.filter(Boolean)
    const countsByUrl = Object.fromEntries(
      verifiedVotes.map(({ normalizedUrl, entry }) => [
        normalizedUrl,
        Number.isFinite(entry.upvoteCount) ? Math.max(1, entry.upvoteCount) : 1,
      ]),
    )
    const verifiedVotedUrls = verifiedVotes
      .map(({ normalizedUrl }) => normalizedUrl)
      .sort((left, right) => left.localeCompare(right, 'fr'))

    response.setHeader('cache-control', 'private, no-store')
    response.json({
      votedUrls: verifiedVotedUrls,
      countsByUrl,
      total: verifiedVotedUrls.length,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/showcase/vote-state', error)
    sendJsonError(response, 500, "Erreur lors de la lecture de l'état des votes.")
  }
})

app.post('/api/showcase/upvote', voteLimiter, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  const voteAction = extractVoteAction(request.body?.action)
  const clientVoterId = extractClientVoterId(request.body?.clientVoterId)
  if (!clientVoterId) {
    sendJsonError(response, 400, 'clientVoterId est obligatoire.')
    return
  }

  try {
    const isSiteBlocked = await showcaseStorage.isSiteBlocked(normalizedUrl)
    if (isSiteBlocked) {
      sendJsonError(response, 423, 'Votes indisponibles: ce site est bloqué par la modération.')
      return
    }

    const isVotesBlocked = await showcaseStorage.isVotesBlocked(normalizedUrl)
    if (isVotesBlocked) {
      sendJsonError(response, 423, 'Votes temporairement indisponibles pour ce site.')
      return
    }

    const fingerprints = buildVoteFingerprints(request, clientVoterId, normalizedUrl)
    const clientVoteIndexId = buildClientVoteIndexId(clientVoterId)
    const voteResult =
      voteAction === 'remove'
        ? await showcaseStorage.unregisterUpvote(normalizedUrl, fingerprints, clientVoteIndexId)
        : await showcaseStorage.registerUpvote(normalizedUrl, fingerprints, clientVoteIndexId)
    if (!voteResult) {
      sendJsonError(response, 404, 'Entrée introuvable dans l’annuaire.')
      return
    }

    const voteAccepted = voteAction === 'remove' ? voteResult.removed : voteResult.accepted
    const alreadyVoted = voteAction === 'remove' ? !voteResult.removed : voteResult.alreadyVoted
    const responseMessage =
      typeof voteResult.message === 'string'
        ? voteResult.message
        : voteAction === 'remove'
          ? voteResult.removed
            ? 'Vote retiré pour cette session.'
            : 'Aucun vote actif à retirer pour cette session.'
          : voteResult.accepted
            ? 'Vote enregistré.'
            : voteResult.hasUpvoted
              ? 'Vote déjà pris en compte pour cette session.'
              : 'Vote déjà pris en compte.'

    response.json({
      ...withPublicThumbnailProxy(withShowcasePublicMetadata(voteResult.entry)),
      hasUpvoted: voteResult.hasUpvoted === true,
      votesBlocked: false,
      alreadyVoted,
      upvoteAccepted: voteAccepted,
      voteAction,
      message: responseMessage,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/showcase/upvote', error)
    sendJsonError(response, 500, 'Erreur interne lors de l’enregistrement du vote.')
  }
})

function formatScoreForMessage(score) {
  return typeof score === 'number' && Number.isFinite(score) ? `${Math.round(score * 100) / 100} %` : 'non renseigné'
}

// Compares a fresh analysis with a published entry: only a detected score or status can update it.
function readComplianceUpdate(existingEntry, insight, analysisFailure) {
  const previous = normalizeComplianceSnapshot(existingEntry)
  const next = normalizeComplianceSnapshot(insight)
  const summary = {
    previousScore: previous.complianceScore,
    previousStatus: previous.complianceStatus,
    previousStatusLabel: previous.complianceStatusLabel,
    nextScore: next.complianceScore,
    nextStatus: next.complianceStatus,
    nextStatusLabel: next.complianceStatusLabel,
  }

  if (analysisFailure) {
    return {
      ...summary,
      changed: false,
      message: `Ce site est déjà référencé. L’analyse automatique n’a pas pu vérifier une évolution du score (${analysisFailure.message})`,
    }
  }

  if (next.complianceScore === null && !next.complianceStatus) {
    return {
      ...summary,
      changed: false,
      message:
        'Ce site est déjà référencé. Aucun score ni niveau de conformité n’a été détecté par la nouvelle analyse : la fiche reste inchangée.',
    }
  }

  const scoreChanged =
    next.complianceScore !== null &&
    (previous.complianceScore === null || Math.abs(next.complianceScore - previous.complianceScore) >= 0.01)
  const statusChanged = Boolean(next.complianceStatus) && next.complianceStatus !== previous.complianceStatus

  if (!scoreChanged && !statusChanged) {
    return {
      ...summary,
      changed: false,
      message: `Ce site est déjà référencé et son score est inchangé (${formatScoreForMessage(previous.complianceScore)}${
        previous.complianceStatusLabel ? `, ${previous.complianceStatusLabel}` : ''
      }).`,
    }
  }

  return {
    ...summary,
    changed: true,
    message: `Score de conformité modifié depuis la publication : ${formatScoreForMessage(previous.complianceScore)}${
      previous.complianceStatusLabel ? ` (${previous.complianceStatusLabel})` : ''
    } → ${formatScoreForMessage(next.complianceScore)}${next.complianceStatusLabel ? ` (${next.complianceStatusLabel})` : ''}.`,
  }
}

// Same integrity rules as a first publication, minus checks already passed by the published entry
// (sensitive categorisation, thumbnail): the update only touches compliance data.
function getComplianceUpdateReviewReasons(insight, { complianceConsistencyIssue = null } = {}) {
  const reasons = []
  if (typeof complianceConsistencyIssue === 'string' && complianceConsistencyIssue.trim()) {
    reasons.push(complianceConsistencyIssue.trim())
  }
  if (!insight.accessibilityPageUrl) {
    reasons.push('Aucune déclaration d’accessibilité détectée.')
  } else if (hasAccessibilityDomainMismatch(insight.normalizedUrl, insight.accessibilityPageUrl)) {
    reasons.push('La déclaration d’accessibilité détectée pointe vers un domaine différent du site soumis.')
  }
  if (!AUTO_PUBLISH_STATUSES.has(insight.complianceStatus ?? '')) {
    reasons.push('Niveau de conformité insuffisant pour une mise à jour automatique.')
  }
  return reasons
}

// Keeps votes, category, title, thumbnail and moderator edits; refreshing updatedAt ranks the entry as new.
function buildComplianceUpdatedEntry(existingEntry, compliance) {
  const normalized = normalizeComplianceSnapshot(compliance)
  return {
    ...existingEntry,
    complianceStatus: normalized.complianceStatus ?? existingEntry.complianceStatus ?? null,
    complianceStatusLabel: normalized.complianceStatusLabel ?? existingEntry.complianceStatusLabel ?? null,
    complianceScore: normalized.complianceScore ?? existingEntry.complianceScore ?? null,
    accessibilityPageUrl: compliance.accessibilityPageUrl ?? existingEntry.accessibilityPageUrl ?? null,
    updatedAt: new Date().toISOString(),
  }
}

function buildAnalysisFallbackReason(analysisFailure) {
  const detail =
    typeof analysisFailure?.message === 'string' && analysisFailure.message.trim()
      ? ` ${analysisFailure.message.trim()}`
      : ''
  return `Analyse automatique impossible:${detail} Vérification manuelle requise.`
}

async function resolveSubmissionInsight(url, previewMode, previewToken) {
  const cachedPreview = !previewMode ? await readSiteInsightPreview(url, previewToken) : null
  if (cachedPreview?.insight) {
    return {
      insight: cachedPreview.insight,
      complianceConsistencyIssue: cachedPreview.complianceConsistencyIssue ?? null,
      analysisFailure: cachedPreview.analysisFailure ?? null,
    }
  }

  try {
    const insight = await buildSiteInsight(url)
    return {
      insight,
      complianceConsistencyIssue:
        typeof insight?.complianceConsistencyIssue === 'string' ? insight.complianceConsistencyIssue : null,
      analysisFailure: null,
    }
  } catch (error) {
    if (!isManualReviewFallbackError(error)) {
      throw error
    }

    // The site exists but refuses or delays automated analysis: keep the submission
    // and hand it to manual moderation instead of rejecting it.
    console.warn(
      JSON.stringify({
        event: 'submission-analysis-fallback',
        host: readSubmissionHost(url),
        errorCode: error.code,
        message: error.message,
      }),
    )
    return {
      insight: buildUnreachableSiteInsight(url),
      complianceConsistencyIssue: null,
      analysisFailure: { code: error.code, message: error.message },
    }
  }
}

app.post('/api/site-insight', submissionLimiter, async (request, response) => {
  const url = request.body?.url
  const category = request.body?.category
  const honeypot = request.body?.website
  const previewMode = isPreviewRequested(request)
  const previewToken = normalizePreviewToken(request.body?.previewToken)
  const stage = previewMode ? 'preview' : 'confirmation'

  if (typeof url !== 'string') {
    await sendSubmissionFailure(response, request, {
      stage,
      inputUrl: null,
      statusCode: 400,
      message: 'Le champ URL est obligatoire.',
      errorCode: 'invalid-input',
    })
    return
  }

  if (typeof honeypot === 'string' && honeypot.trim()) {
    sendJsonError(response, 400, 'Soumission invalide.')
    return
  }

  // Warm the sensitive-category feeds while the remote site is analysed.
  void ensureBlocklistProjectFeedsLoaded()?.catch(() => {})

  try {
    const { insight, complianceConsistencyIssue, analysisFailure } = await resolveSubmissionInsight(
      url,
      previewMode,
      previewToken,
    )
    const normalizedInsight = normalizeSiteInsightForSubmission(insight)
    const isBlocked = await showcaseStorage.isSiteBlocked(normalizedInsight.normalizedUrl)
    if (isBlocked) {
      await sendSubmissionFailure(response, request, {
        stage,
        inputUrl: url,
        statusCode: 423,
        message: 'Soumission refusée: ce site est actuellement bloqué par la modération.',
        errorCode: 'site-blocked',
      })
      return
    }

    const sanitizedCategory = sanitizePublicSubmissionCategory(category)
    const [existingEntry, existingPending, domainSnapshot] = await Promise.all([
      showcaseStorage.getByNormalizedUrl(normalizedInsight.normalizedUrl),
      showcaseStorage.getPendingByNormalizedUrl(normalizedInsight.normalizedUrl),
      buildSubmissionDomainSnapshot(),
    ])

    if (existingEntry) {
      const existingPublishedEntry =
        domainSnapshot.publishedEntries.find((entry) => entry.normalizedUrl === normalizedInsight.normalizedUrl) ??
        withCandidateDomainContext(existingEntry, domainSnapshot)
      const complianceUpdate = readComplianceUpdate(existingEntry, normalizedInsight, analysisFailure)
      const scoreUpdatePayload = {
        previousScore: complianceUpdate.previousScore,
        previousStatusLabel: complianceUpdate.previousStatusLabel,
        nextScore: complianceUpdate.nextScore,
        nextStatusLabel: complianceUpdate.nextStatusLabel,
      }

      if (!complianceUpdate.changed) {
        response.json({
          ...existingPublishedEntry,
          submissionStatus: 'duplicate',
          preview: previewMode,
          scoreUpdate: { ...scoreUpdatePayload, changed: false },
          message: complianceUpdate.message,
        })
        return
      }

      if (existingPending) {
        const existingPendingEntry =
          domainSnapshot.pendingEntries.find((entry) => entry.normalizedUrl === normalizedInsight.normalizedUrl) ??
          withCandidateDomainContext(existingPending, domainSnapshot)
        response.status(202).json({
          ...existingPendingEntry,
          submissionStatus: 'pending',
          alreadySubmitted: true,
          preview: previewMode,
          message:
            'Une mise à jour de cette fiche est déjà en attente de validation manuelle. Inutile de la renvoyer.',
        })
        return
      }

      const updateReviewReasons = getComplianceUpdateReviewReasons(normalizedInsight, {
        complianceConsistencyIssue,
      })
      const requiresReview = updateReviewReasons.length > 0
      const updatedEntry = buildComplianceUpdatedEntry(existingEntry, normalizedInsight)

      if (previewMode) {
        const nextPreviewToken = await storeSiteInsightPreview(
          url,
          normalizedInsight,
          complianceConsistencyIssue,
          analysisFailure,
        )
        response.status(requiresReview ? 202 : 200).json({
          ...withCandidateDomainContext(updatedEntry, domainSnapshot),
          submissionStatus: requiresReview ? 'pending' : 'update',
          preview: true,
          previewToken: nextPreviewToken,
          scoreUpdate: { ...scoreUpdatePayload, changed: true, requiresReview },
          message: requiresReview
            ? `${complianceUpdate.message} Si vous confirmez, la mise à jour sera vérifiée par la modération : ${formatManualReviewReason(updateReviewReasons)}`
            : `${complianceUpdate.message} Confirmez l’envoi pour mettre à jour la fiche publiée.`,
        })
        return
      }

      if (requiresReview) {
        const pendingUpdate = buildPendingSubmission(
          { ...normalizedInsight, siteTitle: existingEntry.siteTitle, thumbnailUrl: existingEntry.thumbnailUrl ?? null },
          existingEntry.category,
          `Mise à jour d’une fiche publiée demandée. ${complianceUpdate.message} ${formatManualReviewReason(updateReviewReasons)}`,
        )
        const savedPendingUpdate = await showcaseStorage.upsertPending(pendingUpdate)
        await tryGithubNotification('moderation', () => notifyPendingModerationOnGithub(savedPendingUpdate))
        response.status(202).json({
          ...withCandidateDomainContext(savedPendingUpdate, domainSnapshot),
          submissionStatus: 'pending',
          scoreUpdate: { ...scoreUpdatePayload, changed: true, requiresReview: true },
          message: `${complianceUpdate.message} La mise à jour est enregistrée en file de validation manuelle avant publication.`,
        })
        return
      }

      const persistedUpdate = await showcaseStorage.upsert(updatedEntry)
      const updatedSnapshot = await buildSubmissionDomainSnapshot()
      const persistedUpdateWithContext =
        updatedSnapshot.publishedEntries.find((entry) => entry.normalizedUrl === persistedUpdate.normalizedUrl) ??
        withCandidateDomainContext(persistedUpdate, updatedSnapshot)
      await tryGithubNotification('auto-publication', () =>
        notifyApprovedPublicationOnGithub(persistedUpdateWithContext),
      )
      response.json({
        ...persistedUpdateWithContext,
        submissionStatus: 'updated',
        scoreUpdate: { ...scoreUpdatePayload, changed: true, requiresReview: false },
        message: `${complianceUpdate.message} La fiche est mise à jour et remonte en tête des fiches les plus récentes.`,
      })
      return
    }

    if (existingPending) {
      const existingPendingEntry =
        domainSnapshot.pendingEntries.find((entry) => entry.normalizedUrl === normalizedInsight.normalizedUrl) ??
        withCandidateDomainContext(existingPending, domainSnapshot)
      response.status(202).json({
        ...existingPendingEntry,
        submissionStatus: 'pending',
        alreadySubmitted: true,
        preview: previewMode,
        message:
          'Ce site a déjà été soumis et reste en attente de validation manuelle. Inutile de le renvoyer.',
      })
      return
    }

    const manualReviewReasons = await getManualReviewReasons(normalizedInsight, {
      complianceConsistencyIssue,
    })
    if (analysisFailure) {
      manualReviewReasons.unshift(buildAnalysisFallbackReason(analysisFailure))
    }
    const manualReviewReason = formatManualReviewReason(manualReviewReasons)
    if (previewMode) {
      const previewStatus = manualReviewReason ? 'pending' : 'approved'
      const previewEntry = withCandidateDomainContext(
        {
          ...normalizedInsight,
          category: sanitizedCategory,
        },
        domainSnapshot,
      )
      const previewMessage = analysisFailure
        ? buildSubsiteContextMessage(
            `Pré-analyse partielle: notre robot n’a pas pu analyser ce site (${analysisFailure.message}) Si vous confirmez l’envoi, la soumission sera transmise à la modération pour une vérification manuelle.`,
            previewEntry.domainContext,
            'Cette URL sera traitée comme un sous-site distinct si vous confirmez l’envoi.',
          )
        : manualReviewReason
          ? buildSubsiteContextMessage(
              `Pré-analyse terminée: ${manualReviewReason}`,
              previewEntry.domainContext,
              'Cette URL sera traitée comme un sous-site distinct si vous confirmez l’envoi.',
            )
          : buildSubsiteContextMessage(
              'Pré-analyse terminée. Le site est prêt pour confirmation.',
              previewEntry.domainContext,
              'Cette URL sera publiée comme sous-site distinct si vous confirmez l’envoi.',
            )
      const nextPreviewToken = await storeSiteInsightPreview(
        url,
        normalizedInsight,
        complianceConsistencyIssue,
        analysisFailure,
      )

      response.status(previewStatus === 'pending' ? 202 : 200).json({
        ...previewEntry,
        submissionStatus: previewStatus,
        preview: true,
        previewToken: nextPreviewToken,
        analysisFallback: Boolean(analysisFailure),
        message: previewMessage,
      })
      return
    }

    if (manualReviewReason) {
      const pendingSubmission = buildPendingSubmission(normalizedInsight, sanitizedCategory, manualReviewReason)
      const savedPendingSubmission = await showcaseStorage.upsertPending(pendingSubmission)
      const updatedDomainSnapshot = await buildSubmissionDomainSnapshot()
      const pendingEntryWithContext =
        updatedDomainSnapshot.pendingEntries.find((entry) => entry.normalizedUrl === savedPendingSubmission.normalizedUrl) ??
        withCandidateDomainContext(savedPendingSubmission, updatedDomainSnapshot)

      await tryGithubNotification('moderation', () => notifyPendingModerationOnGithub(savedPendingSubmission))

      response.status(202).json({
        ...pendingEntryWithContext,
        submissionStatus: 'pending',
        analysisFallback: Boolean(analysisFailure),
        message: buildSubsiteContextMessage(
          analysisFailure
            ? 'Soumission reçue. Le site n’a pas pu être analysé automatiquement: il est enregistré en file de validation manuelle avant publication.'
            : 'Soumission reçue. Elle est enregistrée en file de validation manuelle avant publication.',
          pendingEntryWithContext.domainContext,
          'La modération verra ce site comme un sous-site distinct du même domaine.',
          'pending',
        ),
      })
      return
    }

    const showcaseEntry = buildShowcaseEntry(normalizedInsight, sanitizedCategory)
    const persistedEntry = await showcaseStorage.upsert(showcaseEntry)
    const updatedDomainSnapshot = await buildSubmissionDomainSnapshot()
    const persistedEntryWithContext =
      updatedDomainSnapshot.publishedEntries.find((entry) => entry.normalizedUrl === persistedEntry.normalizedUrl) ??
      withCandidateDomainContext(persistedEntry, updatedDomainSnapshot)

    await tryGithubNotification('auto-publication', () =>
      notifyApprovedPublicationOnGithub(persistedEntryWithContext),
    )

    response.json({
      ...persistedEntryWithContext,
      submissionStatus: 'approved',
      message: buildSubsiteContextMessage(
        'Site publié dans la vitrine.',
        persistedEntryWithContext.domainContext,
        'Cette fiche est désormais rattachée au même domaine que les autres sous-sites déjà référencés.',
        'published',
      ),
    })
  } catch (error) {
    if (error instanceof SiteInsightError) {
      await sendSubmissionFailure(response, request, {
        stage,
        inputUrl: url,
        statusCode: error.statusCode,
        message: error.message,
        errorCode: error.code,
      })
      return
    }

    if (error instanceof ShowcaseStorageError) {
      console.error('Storage error in /api/site-insight', error)
      await sendSubmissionFailure(response, request, {
        stage,
        inputUrl: url,
        statusCode: error.statusCode,
        message: error.message,
        errorCode: 'storage-unavailable',
      })
      return
    }

    console.error('Unexpected error in /api/site-insight', error)
    await sendSubmissionFailure(response, request, {
      stage,
      inputUrl: url,
      statusCode: 500,
      message: 'Erreur interne lors de l’analyse.',
      errorCode: 'internal-error',
    })
  }
})

// Relay for failures the API could not report itself (function killed by the platform
// timeout, network loss, non-JSON gateway response). The URL is recorded, never fetched.
app.post('/api/site-insight/failure-report', submissionFailureReportLimiter, async (request, response) => {
  const rawUrl = request.body?.url
  const rawStage = request.body?.stage
  const rawKind = request.body?.kind
  const rawStatus = request.body?.statusCode
  const rawMessage = request.body?.message

  if (
    typeof rawUrl !== 'string' ||
    !rawUrl.trim() ||
    rawUrl.length > MAX_CLIENT_FAILURE_URL_LENGTH ||
    !readSubmissionHost(rawUrl) ||
    (rawStage !== 'preview' && rawStage !== 'confirmation') ||
    typeof rawKind !== 'string' ||
    !CLIENT_SUBMISSION_FAILURE_KINDS.has(rawKind)
  ) {
    sendJsonError(response, 400, 'Signalement invalide.')
    return
  }

  const statusCode =
    Number.isInteger(rawStatus) && rawStatus >= 0 && rawStatus <= 599 ? rawStatus : null
  const message =
    typeof rawMessage === 'string' && rawMessage.trim()
      ? rawMessage.trim().slice(0, MAX_CLIENT_FAILURE_MESSAGE_LENGTH)
      : null
  const reference = buildSubmissionReference()

  try {
    await reportSubmissionFailure({
      request,
      stage: rawStage,
      source: 'client',
      inputUrl: rawUrl,
      errorCode: `client-${rawKind}`,
      statusCode,
      message,
      reference,
    })
  } catch (error) {
    console.error('Unable to relay client submission failure', error)
  }

  response.status(202).json({ reference })
})

app.get('/api/moderation/pending', requireModerationAuth, async (request, response) => {
  try {
    const [pendingEntries, publishedEntries] = await Promise.all([
      showcaseStorage.listPending({
        limit: firstQueryValue(request.query.limit),
      }),
      showcaseStorage.list({
        limit: MAX_SHOWCASE_ENTRY_LIMIT,
      }),
    ])
    const publishedGroups = buildDomainGroups(
      publishedEntries.map((entry) => withShowcasePublicMetadata(entry)),
    )
    const pendingEntriesWithDomain = attachDomainContextToPendingEntries(
      pendingEntries,
      publishedGroups,
    )

    response.json({
      entries: pendingEntriesWithDomain,
      total: pendingEntriesWithDomain.length,
      storage: showcaseStorage.mode,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/pending', error)
    sendJsonError(response, 500, 'Erreur interne lors de la lecture de la file de modération.')
  }
})

const MAX_SUBMISSION_FAILURES_PER_DELETE = 100

app.post('/api/moderation/submission-failures/delete', requireModerationAuth, async (request, response) => {
  const clearAll = request.body?.all === true
  const rawReferences = request.body?.references

  try {
    if (clearAll) {
      const deletedCount = await showcaseStorage.clearSubmissionFailures()
      response.json({ deletedCount, cleared: true })
      return
    }

    const references = Array.isArray(rawReferences)
      ? [
          ...new Set(
            rawReferences
              .filter((value) => typeof value === 'string')
              .map((value) => value.trim().toUpperCase()),
          ),
        ]
      : []
    if (
      references.length === 0 ||
      references.length !== rawReferences.length ||
      references.some((reference) => !SUBMISSION_REFERENCE_PATTERN.test(reference))
    ) {
      sendJsonError(response, 400, 'Liste de références invalide. Format attendu: SUB- suivi de 10 caractères hexadécimaux.')
      return
    }
    if (references.length > MAX_SUBMISSION_FAILURES_PER_DELETE) {
      sendJsonError(response, 400, `Suppression limitée à ${MAX_SUBMISSION_FAILURES_PER_DELETE} incidents par opération.`)
      return
    }

    const deletedCount = await showcaseStorage.deleteSubmissionFailures(references)
    response.json({ deletedCount, cleared: false, references })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }
    console.error('Unexpected error in /api/moderation/submission-failures/delete', error)
    sendJsonError(response, 500, 'Erreur interne lors de la suppression des échecs de soumission.')
  }
})

function sendGithubIssuesError(response, error, fallbackMessage) {
  if (error instanceof GithubNotifierError) {
    sendJsonError(response, error.statusCode, error.message)
    return
  }
  console.error(fallbackMessage, error)
  sendJsonError(response, 502, 'GitHub est injoignable pour le moment.')
}

app.get('/api/moderation/github-issues', requireModerationAuth, async (_request, response) => {
  if (!isGithubNotifierEnabled()) {
    response.json({ enabled: false, issues: [] })
    return
  }

  try {
    response.json(await listNotifierIssues())
  } catch (error) {
    sendGithubIssuesError(response, error, 'Unable to list GitHub notifier issues')
  }
})

app.post('/api/moderation/github-issues/close', requireModerationAuth, async (request, response) => {
  if (!isGithubNotifierEnabled()) {
    sendJsonError(response, 503, 'Notifications GitHub non configurées.')
    return
  }

  const rawNumbers = request.body?.numbers
  const stateReason = request.body?.reason === 'not_planned' ? 'not_planned' : 'completed'
  const numbers = Array.isArray(rawNumbers)
    ? [...new Set(rawNumbers.filter((value) => Number.isInteger(value) && value > 0 && value < 10_000_000))]
    : []

  if (numbers.length === 0 || numbers.length !== (Array.isArray(rawNumbers) ? rawNumbers.length : 0)) {
    sendJsonError(response, 400, 'Liste de numéros d’issues invalide.')
    return
  }
  if (numbers.length > MAX_NOTIFIER_ISSUES_PER_CLOSE) {
    sendJsonError(
      response,
      400,
      `Fermeture limitée à ${MAX_NOTIFIER_ISSUES_PER_CLOSE} issues par opération.`,
    )
    return
  }

  // Sequential on purpose: keeps well within GitHub secondary rate limits.
  const results = []
  for (const number of numbers) {
    try {
      const issue = await closeNotifierIssue(number, stateReason)
      results.push({ number, ok: true, alreadyClosed: issue.alreadyClosed })
    } catch (error) {
      results.push({
        number,
        ok: false,
        error:
          error instanceof GithubNotifierError ? error.message : 'Erreur inattendue lors de la fermeture.',
      })
      if (!(error instanceof GithubNotifierError)) {
        console.error(`Unable to close GitHub issue #${number}`, error)
      }
    }
  }

  const closedCount = results.filter((result) => result.ok).length
  response.json({
    results,
    closedCount,
    failedCount: results.length - closedCount,
    reason: stateReason,
  })
})

app.get('/api/moderation/submission-failures', requireModerationAuth, async (request, response) => {
  const rawReference = firstQueryValue(request.query.reference)

  try {
    if (typeof rawReference === 'string' && rawReference.trim()) {
      const reference = rawReference.trim().toUpperCase()
      if (!SUBMISSION_REFERENCE_PATTERN.test(reference)) {
        sendJsonError(response, 400, 'Référence invalide. Format attendu: SUB- suivi de 10 caractères hexadécimaux.')
        return
      }

      const failure = await showcaseStorage.getSubmissionFailure(reference)
      if (!failure) {
        sendJsonError(
          response,
          404,
          'Aucun incident enregistré pour cette référence (inconnue ou expirée après 30 jours).',
        )
        return
      }

      response.json({ failure })
      return
    }

    const failures = await showcaseStorage.listSubmissionFailures({
      limit: firstQueryValue(request.query.limit),
    })
    response.json({ failures, retentionDays: SUBMISSION_FAILURE_RETENTION_MS / (24 * 60 * 60 * 1000) })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/submission-failures', error)
    sendJsonError(response, 500, 'Erreur interne lors de la lecture des échecs de soumission.')
  }
})

app.get('/api/moderation/showcase', requireModerationAuth, async (request, response) => {
  try {
    const entries = await showcaseStorage.list({
      search: firstQueryValue(request.query.search),
      status: firstQueryValue(request.query.status),
      category: firstQueryValue(request.query.category),
      limit: firstQueryValue(request.query.limit ?? 200),
    })
    const siteBlocklist = new Set(await showcaseStorage.listSiteBlocklist())
    const voteBlocklist = new Set(await showcaseStorage.listVoteBlocklist())
    const entriesWithModerationState = entries.map((entry) => ({
      ...withShowcasePublicMetadata(entry),
      siteBlocked: siteBlocklist.has(entry.normalizedUrl),
      votesBlocked: voteBlocklist.has(entry.normalizedUrl),
    }))
    const { entries: entriesWithDomainContext } = attachDomainContextToPublishedEntries(
      entriesWithModerationState,
    )

    response.json({
      entries: entriesWithDomainContext,
      total: entriesWithDomainContext.length,
      storage: showcaseStorage.mode,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/showcase', error)
    sendJsonError(response, 500, 'Erreur interne lors de la lecture de l’annuaire.')
  }
})

app.get('/api/moderation/blocklist', requireModerationAuth, async (_request, response) => {
  try {
    const siteBlocklist = await showcaseStorage.listSiteBlocklist()
    const voteBlocklist = await showcaseStorage.listVoteBlocklist()

    response.json({
      siteBlocklist,
      voteBlocklist,
      storage: showcaseStorage.mode,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/blocklist', error)
    sendJsonError(response, 500, 'Erreur interne lors de la lecture des listes de blocage.')
  }
})

app.get('/api/moderation/maintenance', requireModerationAuth, async (_request, response) => {
  try {
    const maintenanceState = await showcaseStorage.getMaintenanceState()
    response.json({
      ...maintenanceState,
      effectiveMessage: toPublicMaintenanceState(maintenanceState).message,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/maintenance', error)
    sendJsonError(response, 500, 'Erreur interne lors de la lecture du mode maintenance.')
  }
})

app.post('/api/moderation/maintenance', requireModerationAuth, async (request, response) => {
  const enabled = parseBooleanFlag(request.body?.enabled)
  if (enabled === null) {
    sendJsonError(response, 400, 'enabled doit être un booléen.')
    return
  }

  const nextState = {
    enabled,
    message: sanitizeMaintenanceMessage(request.body?.message),
  }

  try {
    const maintenanceState = await showcaseStorage.setMaintenanceState(nextState)
    const effectiveMessage = toPublicMaintenanceState(maintenanceState).message
    response.setHeader('cache-control', 'no-store, max-age=0')
    response.json({
      ...maintenanceState,
      effectiveMessage,
      messageText:
        maintenanceState.enabled
          ? 'Mode maintenance activé.'
          : 'Mode maintenance désactivé.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/maintenance', error)
    sendJsonError(response, 500, 'Erreur interne lors de la mise à jour du mode maintenance.')
  }
})

app.post('/api/moderation/blocklist/site', requireModerationAuth, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  const blocked = parseBooleanFlag(request.body?.blocked)
  if (blocked === null) {
    sendJsonError(response, 400, 'blocked doit être un booléen.')
    return
  }

  try {
    await showcaseStorage.setSiteBlocked(normalizedUrl, blocked)
    const currentBlocklist = await showcaseStorage.listSiteBlocklist()

    response.json({
      normalizedUrl,
      blocked,
      siteBlocklist: currentBlocklist,
      message: blocked
        ? 'Site ajouté à la blocklist.'
        : 'Site retiré de la blocklist.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/blocklist/site', error)
    sendJsonError(response, 500, 'Erreur interne lors de la mise à jour de la blocklist.')
  }
})

app.post('/api/moderation/blocklist/votes', requireModerationAuth, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  const blocked = parseBooleanFlag(request.body?.blocked)
  if (blocked === null) {
    sendJsonError(response, 400, 'blocked doit être un booléen.')
    return
  }

  try {
    await showcaseStorage.setVotesBlocked(normalizedUrl, blocked)
    const currentVoteBlocklist = await showcaseStorage.listVoteBlocklist()

    response.json({
      normalizedUrl,
      blocked,
      voteBlocklist: currentVoteBlocklist,
      message: blocked
        ? 'Votes bloqués pour ce site.'
        : 'Blocage des votes levé pour ce site.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/blocklist/votes', error)
    sendJsonError(response, 500, 'Erreur interne lors de la mise à jour du blocage des votes.')
  }
})

app.get('/api/moderation/archive', requireModerationAuth, async (_request, response) => {
  try {
    const archivePayload = await showcaseStorage.exportArchive()
    const archiveSigningSecret = readArchiveSigningSecret()
    if (archiveSigningSecret && !isStrongArchiveSigningSecret(archiveSigningSecret)) {
      sendJsonError(
        response,
        503,
        `Archivage signé indisponible: MODERATION_ARCHIVE_SIGNING_SECRET doit contenir au moins ${MIN_ARCHIVE_SIGNING_SECRET_LENGTH} caractères.`,
      )
      return
    }

    const responsePayload =
      archiveSigningSecret && isStrongArchiveSigningSecret(archiveSigningSecret)
        ? withArchiveIntegrity(archivePayload, archiveSigningSecret)
        : archivePayload
    const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

    response.setHeader('content-type', 'application/json; charset=utf-8')
    response.setHeader('content-disposition', `attachment; filename="annuaire-rgaa-archive-${timestamp}.json"`)
    response.setHeader('cache-control', 'no-store')
    response.status(200).json(responsePayload)
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/archive', error)
    sendJsonError(response, 500, 'Erreur lors de l’export de la base.')
  }
})

app.post('/api/moderation/archive/import', requireModerationAuth, async (request, response) => {
  const mode = parseArchiveImportMode(request.body?.mode)
  if (!mode) {
    sendJsonError(response, 400, 'Mode d’import invalide. Utilisez merge ou replace.')
    return
  }

  const archivePayload =
    request.body?.archive && typeof request.body.archive === 'object'
      ? request.body.archive
      : request.body

  if (!archivePayload || typeof archivePayload !== 'object') {
    sendJsonError(response, 400, 'Archive invalide.')
    return
  }

  const envelope = readArchiveEnvelopeMetadata(archivePayload)
  if (envelope.error) {
    sendJsonError(response, 400, envelope.error)
    return
  }

  const allowRollbackRaw = request.body?.allowRollback
  const allowRollbackFlag = parseBooleanFlag(allowRollbackRaw)
  if (allowRollbackRaw !== undefined && allowRollbackFlag === null) {
    sendJsonError(response, 400, 'allowRollback doit être un booléen.')
    return
  }
  const allowRollback = allowRollbackFlag === true

  const archiveSigningSecret = readArchiveSigningSecret()
  if (archiveSigningSecret && !isStrongArchiveSigningSecret(archiveSigningSecret)) {
    sendJsonError(
      response,
      503,
      `Import signé indisponible: MODERATION_ARCHIVE_SIGNING_SECRET doit contenir au moins ${MIN_ARCHIVE_SIGNING_SECRET_LENGTH} caractères.`,
    )
    return
  }

  if (archiveSigningSecret) {
    const integrity = readArchiveIntegrity(archivePayload)
    if (integrity.error) {
      sendJsonError(response, 400, integrity.error)
      return
    }

    if (!integrity.present || !integrity.signature) {
      sendJsonError(response, 400, 'Signature d’archive requise pour cet environnement.')
      return
    }

    const expectedSignature = computeArchiveIntegritySignature(archivePayload, archiveSigningSecret)
    if (!safeTokenEquals(integrity.signature, expectedSignature)) {
      sendJsonError(response, 400, 'Signature d’archive invalide.')
      return
    }
  }

  const payloadSize = Buffer.byteLength(JSON.stringify(archivePayload), 'utf8')
  if (payloadSize > MAX_ARCHIVE_IMPORT_BYTES) {
    sendJsonError(response, 413, 'Archive trop volumineuse pour import.')
    return
  }

  try {
    if (mode === 'replace' && !allowRollback) {
      if (!envelope.exportedAtIso) {
        sendJsonError(
          response,
          400,
          'Le champ exportedAt est requis pour un import replace sécurisé (ou activez allowRollback).',
        )
        return
      }

      const currentLatestTimestampIso = await readLatestStoredDataTimestampIso()
      if (currentLatestTimestampIso) {
        const archiveTimestamp = Date.parse(envelope.exportedAtIso)
        const currentTimestamp = Date.parse(currentLatestTimestampIso)
        if (!Number.isNaN(archiveTimestamp) && !Number.isNaN(currentTimestamp) && archiveTimestamp < currentTimestamp) {
          sendJsonError(
            response,
            409,
            'Archive plus ancienne que les données actuelles. Définissez allowRollback=true pour forcer ce remplacement.',
          )
          return
        }
      }
    }

    const importResult = await showcaseStorage.importArchive(archivePayload, mode)
    response.json({
      mode,
      ...importResult,
      message:
        mode === 'replace'
          ? 'Archive importée en mode remplacement.'
          : 'Archive importée en mode fusion.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/archive/import', error)
    sendJsonError(response, 500, 'Erreur lors de l’import de la base.')
  }
})

app.post('/api/moderation/approve', requireModerationAuth, async (request, response) => {
  const submissionId = extractSubmissionId(request.body?.submissionId)
  if (!submissionId) {
    sendJsonError(response, 400, 'submissionId est obligatoire.')
    return
  }

  try {
    const pendingEntry = await showcaseStorage.getPendingById(submissionId)
    if (!pendingEntry) {
      sendJsonError(response, 404, 'Soumission en attente introuvable.')
      return
    }

    const isBlocked = await showcaseStorage.isSiteBlocked(pendingEntry.normalizedUrl)
    if (isBlocked) {
      sendJsonError(response, 423, 'Impossible d’approuver: ce site est dans la blocklist.')
      return
    }

    const existingEntry = await showcaseStorage.getByNormalizedUrl(pendingEntry.normalizedUrl)
    if (existingEntry && readComplianceUpdate(existingEntry, pendingEntry, null).changed) {
      // Pending score update of a published entry: merge it instead of creating a second entry.
      const savedUpdate = await showcaseStorage.upsert(buildComplianceUpdatedEntry(existingEntry, pendingEntry))
      await showcaseStorage.deletePendingById(submissionId)
      const updatedDomainSnapshot = await buildSubmissionDomainSnapshot()
      const savedUpdateWithContext =
        updatedDomainSnapshot.publishedEntries.find((entry) => entry.normalizedUrl === savedUpdate.normalizedUrl) ??
        withCandidateDomainContext(savedUpdate, updatedDomainSnapshot)
      response.json({
        ...savedUpdateWithContext,
        submissionStatus: 'updated',
        message: 'Mise à jour approuvée : le score de la fiche publiée est actualisé et la fiche remonte en tête.',
      })
      return
    }
    if (existingEntry) {
      await showcaseStorage.deletePendingById(submissionId)
      response.json({
        ...withShowcasePublicMetadata(existingEntry),
        submissionStatus: 'duplicate',
        message: 'Le site était déjà publié. La soumission en attente a été supprimée.',
      })
      return
    }

    const approvedEntry = buildShowcaseEntry(
      {
        normalizedUrl: pendingEntry.normalizedUrl,
        siteTitle: pendingEntry.siteTitle,
        thumbnailUrl: pendingEntry.thumbnailUrl,
        accessibilityPageUrl: pendingEntry.accessibilityPageUrl,
        complianceStatus: pendingEntry.complianceStatus,
        complianceStatusLabel: pendingEntry.complianceStatusLabel,
        complianceScore: pendingEntry.complianceScore,
        rgaaBaseline: pendingEntry.rgaaBaseline,
        updatedAt: new Date().toISOString(),
      },
      pendingEntry.category,
    )

    const savedEntry = await showcaseStorage.upsert(approvedEntry)
    await showcaseStorage.deletePendingById(submissionId)
    const updatedDomainSnapshot = await buildSubmissionDomainSnapshot()
    const approvedEntryWithContext =
      updatedDomainSnapshot.publishedEntries.find((entry) => entry.normalizedUrl === savedEntry.normalizedUrl) ??
      withCandidateDomainContext(savedEntry, updatedDomainSnapshot)

    response.json({
      ...approvedEntryWithContext,
      submissionStatus: 'approved',
      message: buildSubsiteContextMessage(
        'Soumission approuvée et publiée dans l’annuaire.',
        approvedEntryWithContext.domainContext,
        'La fiche rejoint désormais le groupe multi-sites de ce domaine.',
        'published',
      ),
      moderation: {
        submissionId,
      },
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/approve', error)
    sendJsonError(response, 500, 'Erreur interne lors de la validation.')
  }
})

app.post('/api/moderation/reject', requireModerationAuth, async (request, response) => {
  const submissionId = extractSubmissionId(request.body?.submissionId)
  if (!submissionId) {
    sendJsonError(response, 400, 'submissionId est obligatoire.')
    return
  }

  const rawReason = request.body?.reason
  const reason = typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim().slice(0, 300) : null

  try {
    const pendingEntry = await showcaseStorage.getPendingById(submissionId)
    if (!pendingEntry) {
      sendJsonError(response, 404, 'Soumission en attente introuvable.')
      return
    }

    await showcaseStorage.deletePendingById(submissionId)
    response.json({
      submissionStatus: 'rejected',
      submissionId,
      normalizedUrl: pendingEntry.normalizedUrl,
      message: reason
        ? `Soumission rejetée: ${reason}`
        : 'Soumission rejetée et supprimée de la file de modération.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/reject', error)
    sendJsonError(response, 500, 'Erreur interne lors du rejet.')
  }
})

app.post('/api/moderation/showcase/update', requireModerationAuth, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  try {
    const existingEntry = await showcaseStorage.getByNormalizedUrl(normalizedUrl)
    if (!existingEntry) {
      sendJsonError(response, 404, 'Entrée introuvable dans l’annuaire.')
      return
    }

    const nextSiteTitleRaw = request.body?.siteTitle
    const nextSiteTitle = typeof nextSiteTitleRaw === 'string' ? nextSiteTitleRaw.trim().slice(0, 160) : ''
    if (!nextSiteTitle) {
      sendJsonError(response, 400, 'siteTitle est obligatoire.')
      return
    }

    const nextCategory = sanitizeCategory(request.body?.category)
    const rawStatus = request.body?.complianceStatus
    const statusCandidate = typeof rawStatus === 'string' ? rawStatus.trim() : ''
    const nextComplianceStatus = MODERATION_EDITABLE_STATUSES.has(statusCandidate) ? statusCandidate : null

    const scoreCandidate = parseScoreForModeration(request.body?.complianceScore)
    if (request.body?.complianceScore !== null && request.body?.complianceScore !== undefined && request.body?.complianceScore !== '' && scoreCandidate === null) {
      sendJsonError(response, 400, 'complianceScore doit être un nombre entre 0 et 100.')
      return
    }
    const nextRgaaBaseline = parseRgaaBaselineForModeration(request.body?.rgaaBaseline, existingEntry.rgaaBaseline ?? '4.1')
    if (!nextRgaaBaseline) {
      sendJsonError(response, 400, 'rgaaBaseline doit être `4.1` ou `5.0-ready`.')
      return
    }

    const thumbnailRaw = typeof request.body?.thumbnailUrl === 'string' ? request.body.thumbnailUrl.trim() : ''
    const accessibilityRaw =
      typeof request.body?.accessibilityPageUrl === 'string' ? request.body.accessibilityPageUrl.trim() : ''

    let nextThumbnailUrl = null
    let nextAccessibilityPageUrl = null

    if (thumbnailRaw) {
      nextThumbnailUrl = await validatePublicHttpUrl(thumbnailRaw)
    }

    if (accessibilityRaw) {
      nextAccessibilityPageUrl = await validatePublicHttpUrl(accessibilityRaw)
    }

    const normalizedModerationCompliance = normalizeComplianceSnapshot({
      complianceStatus: nextComplianceStatus,
      complianceStatusLabel: nextComplianceStatus ? COMPLIANCE_LABELS[nextComplianceStatus] : null,
      complianceScore: scoreCandidate,
    })

    const updatedEntry = {
      ...existingEntry,
      siteTitle: nextSiteTitle,
      category: nextCategory,
      thumbnailUrl: nextThumbnailUrl,
      accessibilityPageUrl: nextAccessibilityPageUrl,
      complianceStatus: normalizedModerationCompliance.complianceStatus,
      complianceStatusLabel: normalizedModerationCompliance.complianceStatusLabel,
      complianceScore: normalizedModerationCompliance.complianceScore,
      rgaaBaseline: nextRgaaBaseline,
      rgaaBaselineEdited: true,
      updatedAt: new Date().toISOString(),
    }

    const persistedEntry = await showcaseStorage.upsert(updatedEntry)
    response.json({
      ...withShowcasePublicMetadata(persistedEntry),
      message: 'Entrée mise à jour.',
    })
  } catch (error) {
    if (error instanceof SiteInsightError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/showcase/update', error)
    sendJsonError(response, 500, 'Erreur interne lors de la mise à jour.')
  }
})

app.post('/api/moderation/showcase/delete', requireModerationAuth, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  try {
    const existingEntry = await showcaseStorage.getByNormalizedUrl(normalizedUrl)
    if (!existingEntry) {
      sendJsonError(response, 404, 'Entrée introuvable dans l’annuaire.')
      return
    }

    const removedSlug = buildShowcaseEntrySlug(existingEntry.normalizedUrl)
    await showcaseStorage.rememberSlugRedirect(removedSlug, existingEntry.normalizedUrl)
    await showcaseStorage.deleteByNormalizedUrl(normalizedUrl)
    response.json({
      normalizedUrl,
      removedSlug,
      message: 'Entrée supprimée de l’annuaire.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/showcase/delete', error)
    sendJsonError(response, 500, 'Erreur interne lors de la suppression.')
  }
})

app.post('/api/moderation/showcase/delete-and-block', requireModerationAuth, async (request, response) => {
  const normalizedUrl = extractNormalizedUrl(request.body?.normalizedUrl)
  if (!normalizedUrl) {
    sendJsonError(response, 400, 'normalizedUrl est obligatoire.')
    return
  }

  try {
    await showcaseStorage.setSiteBlocked(normalizedUrl, true)

    const existingEntry = await showcaseStorage.getByNormalizedUrl(normalizedUrl)
    const removedSlug = existingEntry ? buildShowcaseEntrySlug(existingEntry.normalizedUrl) : null
    if (removedSlug && existingEntry) {
      await showcaseStorage.rememberSlugRedirect(removedSlug, existingEntry.normalizedUrl)
    }
    if (existingEntry) {
      await showcaseStorage.deleteByNormalizedUrl(normalizedUrl)
    }

    const pendingEntry = await showcaseStorage.getPendingByNormalizedUrl(normalizedUrl)
    if (pendingEntry) {
      await showcaseStorage.deletePendingById(pendingEntry.submissionId)
    }

    response.json({
      normalizedUrl,
      removedSlug,
      blocked: true,
      deletedFromShowcase: Boolean(existingEntry),
      deletedFromPending: Boolean(pendingEntry),
      message: 'Site supprimé et ajouté à la blocklist.',
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/showcase/delete-and-block', error)
    sendJsonError(response, 500, 'Erreur interne lors de la suppression avec blocklist.')
  }
})

app.post('/api/moderation/showcase/delete-domain', requireModerationAuth, async (request, response) => {
  const groupSlug = normalizeDomainGroupSlug(request.body?.groupSlug)
  if (!groupSlug) {
    sendJsonError(response, 400, 'groupSlug est obligatoire.')
    return
  }

  try {
    const entries = await showcaseStorage.list({ limit: MAX_SHOWCASE_ENTRY_LIMIT })
    const { groupsBySlug } = buildDomainGroups(entries)
    const group = groupsBySlug.get(groupSlug)

    if (!group || group.entries.length === 0) {
      sendJsonError(response, 404, 'Domaine introuvable dans l’annuaire.')
      return
    }

    const removedUrls = []
    for (const groupEntry of group.entries) {
      const removedSlug = buildShowcaseEntrySlug(groupEntry.normalizedUrl)
      await showcaseStorage.rememberSlugRedirect(removedSlug, groupEntry.normalizedUrl)
      await showcaseStorage.deleteByNormalizedUrl(groupEntry.normalizedUrl)
      removedUrls.push(groupEntry.normalizedUrl)
    }

    response.json({
      groupSlug,
      registrableDomain: group.registrableDomain,
      removedUrls,
      removedCount: removedUrls.length,
      message: `${removedUrls.length} fiche(s) supprimée(s) pour le domaine ${group.registrableDomain}.`,
    })
  } catch (error) {
    if (error instanceof ShowcaseStorageError) {
      sendJsonError(response, error.statusCode, error.message)
      return
    }

    console.error('Unexpected error in /api/moderation/showcase/delete-domain', error)
    sendJsonError(response, 500, 'Erreur interne lors de la suppression du domaine.')
  }
})

app.use('/api', (_request, response) => {
  sendJsonError(response, 404, 'Point d’accès API introuvable.')
})

app.use((error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }

  if (error?.type === 'entity.parse.failed') {
    sendJsonError(response, 400, 'Corps JSON invalide.')
    return
  }

  console.error('Unhandled API middleware error', error)
  sendJsonError(response, 500, 'Erreur interne serveur.')
})

export default app
