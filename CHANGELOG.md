# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project follows semantic-style commit topics.
Changelog entries are written in English; referenced UI labels remain in French where relevant.

## [Unreleased]

### Added
- Server-rendered Markdown versions of the public pages for agents that do not execute JavaScript: `/index.md`, `/plan-du-site.md`, `/accessibilite.md`, `/site/{slug}.md`, `/domaine/{groupSlug}.md` (`server/agentMarkdown.js`).
  - The home version accepts the `recherche`, `statut` and `categorie` filters.
  - Responses carry YAML front matter, `Link: rel="canonical"` to the HTML page, `Vary: Accept` and `X-Robots-Tag: noindex, follow`.
  - Site titles, URLs and categories are escaped and introduced as data, not instructions.
  - A renamed profile redirects (301) to its new `.md` path.
- Content negotiation: public HTML URLs requested with `Accept: text/markdown` return the Markdown version (Vercel rewrites).
- OpenAPI 3.1 description of the public read-only API and Markdown pages (`/openapi.json`), with an explicit no-authentication `security: []`, an `operationId` and a `429` rate-limit response on every operation.
- RFC 9727 API catalog at `/.well-known/api-catalog`.
- Discovery links on HTML pages:
  - `Link` response headers announce the Markdown version, `llms.txt`, the OpenAPI description and the API catalog.
  - A `<link rel="alternate" type="text/markdown">` element is kept in sync per route by `applySeo`.
  - `rel="service-desc"` and `rel="api-catalog"` are announced only in the HTTP `Link` header: they are not HTML `rel` keywords, and an HTML validator could report them (RGAA 8.2).
  - The `noscript` fallback links to `/index.md`.
- `robots.txt` declares `Content-Signal: search=yes, ai-input=yes`; no training preference is expressed.
- Playwright regression test: every public route announces its Markdown version.

### Changed
- `llms.txt` follows the llmstxt.org format (summary blockquote, link sections, `Optional`). `llms-full.txt` documents the Markdown versions, content negotiation, compliance-level rules and untrusted site data.
- `ai-context.json` discovery lists the OpenAPI description, the API catalog and the Markdown page patterns.
- Accessibility statement contact and recourse details move to `shared/accessibilityStatement.js`; the Markdown statement lists them right after the compliance summary.
- Implementation technologies in the accessibility statement match the deployed stack (TypeScript 6.0.3, Vite 8.4.3, React 19.3.1, Node.js 26.12.1 and others).
- Homepage « Point d’attention : cap RGAA 5 » callout reflects the DINUM article « Ce qui change avec le RGAA 5 » (3 November 2026). It covers the December 2026 release and the 2027 decree, the 18-month validity of earlier statements, the 40 new criteria (WCAG 2.2, EN 301 549 v4.1.1), and the 3 référentiels (web, mobile, bureautique). It also covers the blocking non-conformity rule, the end of the average compliance rate, the statement téléservice and Arcom control.
- Official RGAA resources link to the November 2026 article, the March 2026 DINUM article and numerique.gouv.fr news, and the RGAA 4.1.2 reference site.
- RGAA skill reference (`skill/rgaa-official-recommendations`) consolidated with the RGAA 5 rules as of 2026-12-15.
- Major dev and runtime upgrades: `helmet` 9, ESLint 10 (`@eslint/js` 10), TypeScript 6.0 (TypeScript 7 is not yet supported by `typescript-eslint`), `eslint-plugin-react-hooks` 7.1. Its new `react-hooks/refs` and `react-hooks/set-state-in-effect` errors are lowered to warnings until the affected components are refactored.
- In-range dependency refresh: Vite 8.4, Playwright 1.66, `@vitejs/plugin-react` 6.3, `typescript-eslint` 8.76, `tldts` 7.6, Tailwind CSS 4.3.5, `@upstash/redis` 1.41.1, `express-rate-limit` 8.7.6, `concurrently` 10.1 and others.

### Fixed
- `index.html` declared `rgaa:compliance-status` as `partial` while the statement is « Totalement conforme »; it is `full`.
- `/accessibilite` JSON-LD abstract no longer describes a partial status with known non-conformities.
- `ai-context.json` default repository URL points to `aurelienlewin/rgaa-vitrine`.
- Compliance status inferred from a score alone no longer labels a score below 50 % `Partiellement conforme`. RGAA 4.1.2 and RGAA 5 reserve that mention for at least 50 %, so the status resolves to `Non conforme`. A declared `Partiellement conforme` with a score below 50 is downgraded and flagged for manual moderation.

### Accessibility
- No regression from the agent-discovery work, checked against the previous build. CSS is identical. JavaScript is +529 bytes. `index.html` gains the Markdown `<link>` and the noscript link to `/index.md`, and the compliance meta is corrected. The axe WCAG 2.2 AA and RGAA Playwright suite passes (37 tests).
- RGAA 5 blocking non-conformity rule: a statement that declares RGAA 5 and reports a blocking non-conformity resolves to `Non conforme` whatever its rate. A conflicting declared status is flagged for manual moderation.

### Security
- `cross-spawn` forced to `^7.1.2` (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f, critical, Windows command/argument injection, dev tooling).
- `css-what` forced to `^8.1.0` under `cheerio` (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff, moderate, selector injection and stack exhaustion, runtime).
- `minimatch` override raised to `^11.0.13` (GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4, GHSA-hqmv-qgp3-jx75, high, dev tooling).
- `npm audit` reports 0 vulnerabilities.

## [2026-11-04 / v0.8.1]

### Added
- Optional Google Search Console and Bing Webmaster ownership meta tags, injected at build time from `VITE_GOOGLE_SITE_VERIFICATION` and `VITE_BING_SITE_VERIFICATION`.
- `X-Robots-Tag: noindex` header on `/api/*` and `/ai-context.json`.
- `BreadcrumbList` structured data on domain-group pages.

### Fixed
- Dataset structured data reported by Search Console: the static homepage `Dataset` and `DataCatalog` gain a `description` and a `creator`, and `creator` and `includedInDataCatalog` are described inline (typed `Organization` / `DataCatalog`) instead of by `@id` reference on the homepage and profile pages.

### Changed
- XML sitemap lists only indexable HTML pages: `/api/showcase`, `/api/domain-groups`, `/ai-context.json`, `/llms.txt` and `/llms-full.txt` are removed.
- Sitemap `lastmod` is omitted when unknown instead of using the request time, and the accessibility statement uses its audit date.
- Sitemap responses are cacheable (`s-maxage=3600`, `stale-while-revalidate=86400`) instead of `no-store`.

### Security
- Node.js toolchain pinned to 26.12.1 and `engines` restricted to `^24.22.1 || ^26.12.1`, the releases fixing the Brotli decoder RCE CVE-2026-111497 (Node2Shell / HTTP2Shell).
- `minimatch` pulled by `@typescript-eslint/typescript-estree` overridden to `^11.0.4` (GHSA-g3hv-75wg-m249, DoS via globparts amplification, dev tooling only); in-range dependencies refreshed (`@upstash/redis`, `express-rate-limit`, `tailwindcss`, `@vitejs/plugin-react`, `typescript-eslint` and others). `npm audit` reports 0 vulnerabilities.

### Changed
- Dependencies updated within their semver ranges (React 19.3.1, Vite 8.3.5, Playwright 1.64.1, and others).

## [2026-10-13 / v0.8.0]

### Changed
- Typographic system for the public pages (`docs/design-system.md`):
  - Type scale on an 8px vertical rhythm: `ui-h1` to `ui-h4`, `ui-lead` and `ui-small`, with every heading mapped onto it. The secondary page titles, previously pinned to 1.5rem by the first-paint shell, now match the homepage `h1`.
  - 65-character reading measure, balanced headings and tabular figures.
  - 12-column grid `ui-grid`, with a 75rem container and 1rem / 1.5rem gutters.
  - New shared `SiteHeaderBar`: the brand link and the main navigation sit on one row, so page titles, search, sections and footer share one left edge. Previously the logo pushed the homepage title off the grid.
  - Introductions span 8 columns. The results header puts the sort control in a 4-column column next to it, key figures form a 4 × 3-column typographic row, and the footer uses 3 × 4 columns plus a full-width colophon. The site map lists sit in two 6-column columns.
  - Aligned definition lists (`ui-dl`) on the profile and accessibility statement pages.
  - Directory and domain cards are now `li.ui-card` items of a `ui-card-grid` that share six row tracks through CSS subgrid: media, title, subtitle, compliance, metadata, footer. Cards on the same row line up whatever their title length, and the card footer keeps action links on their own row.
- Public pages (home, site profile, domain page, site map, accessibility statement, shared header, search form and footer) move to the « Sobre » design system (`docs/design-system.md`), replacing the CTA- and dashboard-heavy UI.
  - Navigation and resource lists are underlined text links instead of filled pills or buttons.
  - Directory cards are flat: the title links to the profile, then one compliance line (text badge, score, RGAA version), compact metadata, a row of text links (`Visiter le site`, `Déclaration d’accessibilité`) and the vote button. They replace the four stacked filled buttons, chips and nested boxes.
  - Key figures fit in one line of text instead of four coloured tiles.
  - The search form is a light panel with one primary and one secondary button.
  - Pages use a white background, aligned 72 rem containers and no shadows or gradients.
  - Shared tokens and component classes live in `src/index.css`.
  - Contrast is kept or raised everywhere: text ≥ 8:1 for links and ≥ 10:1 for secondary text, and the focus ring goes from `#c67a00` (3.40:1) to `#b45309` (5.02:1). Every text pair is also checked against APCA (Lc ≥ 75).
  - The first-paint shell (`index.html`) matches the new header and search styles.

### Accessibility
- Full RGAA 4.1.2 re-audit (self-evaluation, 12 October 2026) on the same 5-page sample as the March audit.
  - Scope: 106 criteria evaluated, 63 applicable, 0 non-conformities, 100 % on the sample.
  - The March non-conformities 3.3 (interface component contrast) and 10.13 (additional content on hover or focus) are lifted.
  - The detailed per-criterion report is in `docs/audits/rgaa-2026-10-12.md`.
  - `/accessibilite` (`shared/accessibilityStatement.js`, `rgaa:compliance-score` meta) shows the new state, the lifted non-conformities and the up-to-date technologies, environment and tools.
- Fixes found during the audit:
  - 8.2 / 7.1: invalid `aria-label` removed from the footer version line.
  - 8.7: `lang="en"` on « Web Content Accessibility Guidelines ».
  - 11.10: the add form label reads « URL du site (obligatoire) ».
  - 7.4: choosing a page in the pagination select no longer moves focus.
  - 7.1: the search form only declares `aria-controls` when the results list exists.
- Status messages (RGAA 7.5): search, filter and sort changes now announce the results summary (debounced while typing). They previously updated the list silently.
- Focus continuity (RGAA 12.8): the vote button no longer loses focus to the page body while a vote is pending.
- Skip links (RGAA 12.7):
  - Same order on every page (content, main navigation, search).
  - The search skip link targets the current page's search form instead of navigating to the homepage's.
  - The domain page gains the search skip link.
  - Profile and domain skip links to data-dependent sections only render once those sections exist.
  - The container is a named `<nav>` instead of a `<div>` with an ineffective `aria-label`.
- Label in Name (WCAG 2.5.3):
  - Card, profile and domain links put contextual text after the visible label (`Visiter le site (nouvel onglet) : nom du site`).
  - The copyable backlink snippets no longer carry a divergent `aria-label`, and the badge alternative starts with the badge's visible text.
- Error messages share the `ui-alert` style, distinct from neutral `ui-callout` notes.

### Added
- `docs/design-system.md`: principles, tokens with WCAG 2.x and APCA contrast values, component classes and the site card pattern.
- `e2e/rgaa-audit.spec.ts` (with `@axe-core/playwright`):
  - axe-core WCAG 2.2 AA plus best practices with zero violations on four public pages at 1280 and 320 px.
  - Skip-link order and same-page targets.
  - Results announcement after a search.
  - Vote button focus retention while a vote is pending.

## [2026-10-12 / v0.7.0]

### Added
- The `Échecs de soumission` section of `/moderation` can clear the incident log: each incident has a `Supprimer l’incident SUB-…` button, and `Vider la liste des échecs` empties the whole log. Both use a two-step confirmation with `Annuler`, since deletion is irreversible. The outcome is announced in a `role="status"` message that receives focus, because the deleted item's button disappears with it, and a deleted incident shown in the search result is cleared too. Backed by `POST /api/moderation/submission-failures/delete` (`{ "references": [...] }`, at most 100, or `{ "all": true }`; moderation token required).
- Published sites can be resubmitted to refresh their score. The new analysis is compared with the published entry: when the compliance score or status changed, the pre-analysis returns `update` with a `scoreUpdate` summary (old → new score), and confirming returns `updated`. The entry keeps its votes, category, title, thumbnail and moderator edits, gets the new score, status and statement URL, and its refreshed `updatedAt` ranks it first in the default `Plus récentes d’abord` order. Unchanged scores still return `duplicate`, now stating the current score. Updates failing integrity checks (missing or foreign-domain statement, inconsistent `Totalement conforme`, `Non conforme`) become pending updates, and approving one merges it into the published entry instead of discarding it as a duplicate. The homepage shows `Score actuel de la fiche publiée` / `Nouveau score détecté` in the pre-analysis and a `Fiche mise à jour` confirmation panel. Covered by a new e2e test.
- Added an `Issues GitHub de notification` section to `/moderation` (reachable from the skip links) to clear notifier issues without leaving the console. It lists the open issues created by the notifier (submission failures, moderation required, auto-publications), with a 24×24 px checkbox per issue, `Tout sélectionner`, a closing reason (`Traitée` → `completed`, `Sans suite` → `not_planned`) and a two-step `Fermer la sélection` / `Confirmer la fermeture` action with `Annuler`. The per-issue outcome is announced in a focused `role="status"` message. Issues are closed, not deleted: they stay readable and can be reopened on GitHub, and deletion is restricted to repository admins anyway.
- Added `GET /api/moderation/github-issues` and `POST /api/moderation/github-issues/close` (moderation token required, at most 50 issues per call, closed sequentially). The server only lists or closes issues it created: it identifies them by their `<!-- annuaire-rgaa:… -->` body marker, or by the legacy `[Modération RGAA]` / `[Publication RGAA]` title prefixes. It re-reads every issue before closing it, and refuses pull requests and any other issue. GitHub calls share one `githubRequest` helper with the existing timeout.

### Fixed
- Submission confirmation messages no longer count the submitted site itself: a first listing on a domain said `Le domaine … compte déjà 1 fiche(s) publiée(s)` (or `1 soumission(s) en attente`). The domain context is computed after saving, so the entry itself is now excluded from the "already" counts.

## [2026-10-12 / v0.6.0]

### Accessibility
- WCAG 2.2 `2.5.8` (Target Size, Minimum): moderation checkboxes and radios (session memory, archive import mode, rollback authorization) grow from the native `13×13px` to `24×24px`.
- WCAG 2.2 `3.3.8` (Accessible Authentication, Minimum): the moderation token field switches from `autocomplete="off"` to `current-password` with a fixed `username` companion field so password managers can store and fill the token; help text states that paste and password managers are accepted.
- The token visibility toggle has a stable, explicit name (`Afficher le jeton`) and exposes its state through `aria-pressed` + `aria-controls` instead of the ambiguous `Afficher`/`Masquer` text swap.
- RGAA `13.2` / WCAG technique G201: the 13 remaining `target="_blank"` links (homepage cards and resources, footer, accessibility statement, moderation cards) state `(nouvel onglet)` in their visible text, and matching `aria-label` values keep the visible label in the accessible name (WCAG `2.5.3`). The Ko-fi link drops its divergent `aria-label` and shows `M’offrir un café via Ko-fi (nouvel onglet)`.
- Added `e2e/wcag22-regressions.spec.ts`, an automated WCAG 2.2 filter over the four main routes at `1280px` and `320px` (target size `2.5.8`, focus not obscured `2.4.11`, reflow `1.4.10`, accessible authentication `3.3.8`, new-tab disclosure). Audit evidence: no obscured focus, no horizontal overflow, and consistent help (`3.2.6`) already satisfied by the shared footer.

### Added
- Added GitHub submission-failure alerts (`[ÉCHEC SOUMISSION] host - cause`, labels `submission-failure`/`bug`) raised whenever a user cannot submit a site for an identified reason, with incident reference, stage, cause code, HTTP status, displayed message and submitted URL; alerts are deduplicated per host and cause for 6 hours and skipped for input mistakes, forbidden hosts and moderation-blocked sites.
- Added `POST /api/site-insight/failure-report`, a rate-limited browser relay so failures the API cannot report itself (platform `FUNCTION_INVOCATION_TIMEOUT`, non-JSON gateway pages, network loss) still raise an alert; the relayed URL is recorded, never fetched.
- Submission error responses carry a stable `errorCode` and a `SUB-…` incident `reference`, displayed in the homepage error panel (linked through `aria-describedby`) so users can quote it to the moderation team.
- Sites that refuse or delay automated analysis (WAF/bot protection `401`/`403`/`406`/`429`/`503`, timeouts, connection resets, TLS chain errors) are routed to manual moderation with an `Analyse automatique impossible` reason and the `analysis-fallback` issue label instead of being rejected.
- Added Playwright coverage for the incident reference display and the browser failure relay.

### Changed
- Site analysis runs within a 14 s global budget (fetch timeouts clamped to the remaining budget, optional probes skipped when it runs low) and the Vercel function `maxDuration` is raised from 10 s to 30 s; the previous sequential chain could exceed 30 s and was killed by the platform, which surfaced to users as an unexplained failure.
- Accessibility-statement path probes, AI-context lookup, compliance extraction, sensitive-category checks and thumbnail validation run concurrently.
- Remote fetches retry once with a browser-compatible (still identifiable) user agent on `401`/`403`/`406`/`429`/`503`, send `Accept-Language: fr-FR`, truncate oversized homepages to 1 MB instead of failing, accept HTML served without `Content-Type`, and classify network failures (TLS, refused, reset, timeout, DNS) into explicit French messages.
- Preview results are persisted in Redis (10 min TTL) in addition to memory, so the confirmation step reuses the pre-analysis on another serverless instance instead of re-fetching the site.
- Submission rate limiting is split: 20 previews and 10 confirmations per hour per IP (previously 8 combined requests, i.e. as few as 4 complete submissions).
- Client-side submission requests abort after 35 s with an explicit timeout message.

### Dependencies
- Upgraded in-range releases: `express` 5.3.0, `express-rate-limit` 8.7.1, `tldts` 7.4.18, `vite` 8.3.4, `@vitejs/plugin-react` 6.1.2, `@playwright/test` 1.64.0, `@types/node` 26.6.5, `concurrently` 10.0.6, `globals` 17.13.0, `typescript-eslint` 8.71.1; `npm audit fix` resolved the 7 reported advisories (`proxy-addr`, `shell-quote`, `undici`, `brace-expansion`, `source-map-js`, `ip-address`), leaving 0 vulnerabilities.
- `eslint-plugin-react-hooks` is pinned to `~7.0.1`: 7.1 enables React Compiler rules (`refs during render`, `setState in effect`) that flag 18 existing patterns and require a dedicated refactor. Major upgrades `eslint`/`@eslint/js` 10 and `typescript` 7 are deferred. `depcheck` reports only CSS-imported packages (`@fontsource/*`, `tailwindcss`) as false positives.

- Added a one-click "Supprimer le domaine et ses sous-sites" moderation CTA on published entries that belong to a multi-site domain group, backed by a new `POST /api/moderation/showcase/delete-domain` endpoint that removes every showcase entry sharing the same registrable domain in a single confirmed action.
- The project footer's GitHub avatar is now served from a locally stored image (`public/avatar-aurelien-lewin.png`) instead of being hotlinked from `avatars.githubusercontent.com`.
- Added a Playwright end-to-end regression suite (`e2e/homepage-and-moderation-regressions.spec.ts`) covering URL-backed homepage filters, pagination reset behavior, submission feedback focus management, and moderation session restoration.
- Added Playwright runtime configuration (`playwright.config.mjs`) and dedicated npm scripts for e2e execution (`test:e2e`, `test:e2e:headed`, `test:e2e:ui`, `test:e2e:install`).
- Added moderation card media/action strips in both pending and published lists: thumbnail preview, direct CTA to the submitted site, direct CTA to the domain page when available, and direct CTA to the accessibility statement when available.
- Added richer GitHub notifier issue bodies for moderation/publication events with explicit timestamp blocks and direct links to site, declaration, domain page, profile page (when available), and moderation console.
- Added explicit GitHub notification separation between moderation-required and auto-publication events via distinct issue titles, status banners, and contextual labels (`moderation-required`/`review-needed` vs `auto-publication`/`info-only`).
- Added a free sensitive-domain categorization provider based on Blocklist Project feeds (porn/gambling/drugs), with cached lookups and optional feed URL overrides.
- Added GitHub moderation issue enrichment for sensitive categorization: explicit source flags, extracted categorization snippets, and contextual labels (`sensitive-category`, `source-blocklist-project`).

### Performance
- Moderation storage now indexes pending submissions by normalized URL (`pendingCacheByNormalizedUrl`), mirroring the existing published-showcase URL index, so duplicate-URL checks during submission no longer do a linear scan over the in-memory pending cache.
- Showcase and pending-moderation list reads now hydrate each entry's Redis hash concurrently (`Promise.all`) instead of one sequential round-trip per entry, cutting cold-cache load latency roughly proportional to the number of stored entries; result order and content are unchanged.
- Site-insight logo detection (`findStructuredDataLogoUrl`, `findHtmlLogoUrl`) now stops scanning further JSON-LD blocks or DOM elements as soon as a matching logo is found, instead of continuing to parse/inspect every remaining match; both helpers already only kept the first match, so the result is unchanged.

### Fixed
- The public footer version stayed on `0.5.3`: no release had been cut since March, and the build preferred the latest git tag over `package.json`, so an old tag could pin the displayed version. `package.json` is the source of truth; `VITE_BUILD_VERSION`/`RELEASE_VERSION`/`GITHUB_REF_NAME` overrides apply only when they are semantic versions (a branch name like `main` is ignored), and the git tag is a last resort.
- GitHub submission-failure alerts were failing with `Bad credentials` (expired notifier token); the token was rotated, and end-to-end delivery was verified in production (issue #13, test incident `SUB-DE1E2B0162`).
- Submitting a site whose registrable domain already had a published entry (for example `http://lenord.fr/` while `https://mdph.lenord.fr/` is listed) failed at pre-analysis with `Erreur interne lors de l’analyse.` (`TypeError: Cannot read properties of undefined (reading 'slice')` in `buildCandidateDomainContext`; incident `SUB-53F0E63AB4`). `buildDomainGroups` exposed the raw grouping accumulator through `groupsBySlug` instead of the finalized group, so `children`, `siteCount` and `primaryEntry` were missing; it now indexes the finalized group, which also restores correct published-sibling counts in pending moderation contexts.
- Blocklist Project feeds were unreachable (`HTTP 404` after the upstream move from `master` to `main`) and the adult/gambling lists also exceeded the 2.5 MB cap, so external sensitive categorization was silently inactive; defaults now use the `main` branch domain-only (`-nl`) lists with a 24 MB cap, an 8 s timeout, and warm-up in parallel with the site analysis.
- Homepage KPI cards now display a loading dash with a screen-reader-only `Chargement en cours` label instead of temporary zero values while directory cards load; the results summary also stays in an explicit loading state until data is available.
- Refreshed compatible transitive dependencies through `npm audit fix`, resolving the remaining production audit findings including `vite`, `undici`, `body-parser`, `path-to-regexp`, `postcss`, `nanoid`, `qs`, and `esbuild`.
- Upgraded server-facing runtime dependencies (`@upstash/redis`, `express-rate-limit`, `helmet`, and `tldts`), reducing the npm audit finding count while preserving the existing URL-validation and remote-fetch guardrails.
- Upgraded Tailwind CSS, the Tailwind Vite plugin, and the React Vite plugin to their current compatible minor releases; the production CSS bundle remains slightly smaller after the refresh.
- Upgraded React runtime packages to `19.2.8` with matching React type packages, keeping the Vite production build green.
- Refreshed audited transitive dev dependencies (`@humanfs/node`, `js-yaml`, `qs`) via `npm audit fix`, resolving the last reported `npm audit` findings (0 vulnerabilities remaining).
- Upgraded React runtime packages to `19.3.0` with matching React type packages; upgraded the accessible font packages (`@fontsource/atkinson-hyperlegible`, `@fontsource/lexend`, `@fontsource/opendyslexic`) to `5.3.0` and server-facing runtime dependencies (`@upstash/redis`, `express-rate-limit`, `tldts`) to their latest compatible releases. Verified with a clean production build and a full pass of the Playwright e2e regression suite.
- Upgraded `@vercel/analytics` to `2.0.1` (deferred-loaded `Analytics` React component API is unchanged); verified with a clean build, lint, and the full Playwright e2e suite.
- Upgraded `concurrently` to `10.0.5` (now ESM-only, requires Node >=22); the existing `dev` script's `-k`/kill-others flag behavior is unchanged. Verified `npm run dev` boots both the API and Vite dev server, plus a clean build, lint, and Playwright e2e pass.
- Upgraded Vite to `8.3.0` (now powered by the Rolldown bundler) and `@vitejs/plugin-react` to `6.1.1`. Vite 8 removes `rollup` as a direct dependency in favor of re-exporting Rollup-compatible types from `vite` itself, so `vite.config.ts`'s custom bundle-manipulation plugin now imports `type { Rollup }` from `vite` instead of `rollup` (type-only change, no behavior change). Verified with a clean build, lint, the full Playwright e2e suite, and a manual `vite preview` smoke check confirming the custom critical-CSS/font-preload/route-modulepreload HTML injections are all still emitted correctly; production build time also dropped noticeably (~1.2s to ~0.7s).
- Applied the latest in-range ESLint 9.x patch release (`9.39.5`).
- Dependency lockfile now resolves `undici` to `7.24.6`, `picomatch` to `4.0.4`, and `flatted` to `3.4.2`, addressing the latest reported npm advisories affecting the previous transitive versions.
- Site auto-publication guardrails now send submissions to moderation when the detected accessibility statement points to a different registrable domain than the submitted site.
- Site auto-publication guardrails now send submissions to moderation when a detected thumbnail is invalid, unreachable, oversized, or not an image payload.
- GitHub notifier issue text rendering no longer over-escapes punctuation in standard content, removing most visible backslashes while keeping mention neutralization safety.
- Homepage polite announcements now explicitly distinguish annuaire loading lifecycle (`en cours` vs `terminé`) and pagination boundaries (`première page` vs `dernière page`), improving screen-reader feedback clarity.
- Compliance status integrity now prevents entries with a numeric score below `100` from being exposed as `Totalement conforme` in public payloads and new persistence flows.
- Submissions declaring `Totalement conforme` with a numeric score below `100` are now automatically routed to manual moderation as inconsistent declarations.
- Suspicious submission signals (adult content, gambling, pharmaceutical promotion, and SEO/link-farm patterns) now trigger manual moderation instead of immediate public rejection, including during preview responses.
- Sensitive submission checks now combine local dictionaries with free Blocklist Project category feeds before auto-publication.
- Removed premium third-party categorization integration to keep moderation categorization fully based on free sources.
- Moderation tiles now hide the `Domaine rapproché` panel when a domain has only one published public profile, reducing redundant context on single-site entries.
- Homepage now initializes URL-backed directory filters in state initializers and drives pagination/focus updates directly from user actions, removing several effect-driven UI synchronization paths.
- Canonical host strategy is now aligned on `https://www.annuaire-rgaa.fr` across default SEO metadata, sitemap/discovery assets, and `.org`/apex redirect targets, matching the production host configuration used for indexing.
- Public canonicalization now normalizes first-paint metadata to the canonical production origin and slashless public paths, and Vercel redirects collapse trailing-slash variants to a single crawl URL per page.
- Removed the conflicting app-level `www.annuaire-rgaa.fr -> annuaire-rgaa.fr` redirect rule to prevent host ping-pong loops when platform domain settings already enforce the opposite host direction.
- Moderation session restoration is now resolved through initial state hydration instead of a mount-time effect, preserving the same reviewer message while simplifying client initialization flow.
- Moderation unlock now places keyboard focus on the `Soumissions en attente` section landmark instead of attempting a row-level action button, preventing unstable initial focus jumps and preserving predictable orientation after token authentication.
- `/api/thumbnail-proxy` now follows bounded HTTP(S) redirects with per-hop public-host revalidation and tolerates mislabeled WebP payloads through signature-based content-type fallback, fixing broken logos served through redirecting or non-standard image headers.
- Homepage bootstrap now preloads `/api/showcase` on `/` before `App` mounts and reuses that response on first directory load, reducing the critical request-chain dependency between the route chunk and the annuaire dataset request.
- Public bootstrap now caps the blocking wait for the maintenance probe to a short bounded window before mounting non-moderation routes, reducing LCP render delay when `/api/maintenance` is slow while keeping maintenance-first behavior when the probe resolves quickly.
- Homepage now ships a static critical hero shell in `index.html` (shown only on `/`) so the lead paragraph can render before React route code executes, reducing mobile LCP element render delay tied to JS bootstrap.
- The critical homepage hero shell is now hidden by default and only enabled when bootstrap JS marks `data-home="1"`, avoiding duplicate landmark/content exposure in no-JS fallbacks.

## [2026-03-12 / v0.5.3]

### Added
- Moderation now includes a persisted maintenance-mode control with editable public message, plus `GET /api/moderation/maintenance`, `POST /api/moderation/maintenance`, and public `GET /api/maintenance` endpoints.
- Added `GET /api/thumbnail-proxy?url=...`, a validated server-side image proxy for public showcase thumbnails with explicit timeout/size caps and long-lived cache headers.

### Fixed
- Homepage global live announcements now use persistent visually hidden `aria-live` regions instead of inserting visible status panels above the header, removing a major startup CLS source while preserving spoken French feedback for assistive technologies.
- Public pages now force a stable light-only color scheme at bootstrap and runtime, and the public theme toggle was removed from shared headers to prevent dark-mode contrast regressions while the palette is rebuilt.
- Latest reference-audit NC criteria (`3.3`, `10.5`, `10.12`, `13.5`) were remediated across shared templates: stronger interface control contrast, explicit text/background CSS pairing in critical shell + React components, profile backlink snippet reflow-safe rendering, and descriptive alternatives for previously cryptic URL-only content on `/accessibilite`.
- Shared interactive controls now use explicit filled surfaces (instead of transparent backgrounds) across homepage, secondary header/navigation, global search, site map, domain/profile cards, footer actions, and critical shell CSS, closing the latest RGAA `3.2`/`3.3`/`10.5` contrast and text/background pairing findings from the 2026-03-11 audit scope.
- Hidden `sr-only` live-region announcers were removed from public and moderation templates in favor of visible live feedback panels, addressing the RGAA `10.8` finding on hidden content exposure.
- Profile-page sibling/related link cards now wrap long labels and URLs within constrained card width at high zoom, addressing the RGAA `10.4` overflow finding at 200% text size.
- Accessibility declaration wording now avoids positional cue phrasing, resolving the RGAA `10.9`/`10.10` findings raised on `/accessibilite`.
- Homepage sorting dropdown now relies on the native select chevron again, with an explicit high-contrast field border, avoiding the broken custom-chevron rendering introduced by the previous override.
- Theme toggle CTAs now share the same `app-theme-toggle` primitive and critical-shell styling on homepage and secondary pages, so the visible “Mode clair actif” / “Mode sombre actif” button stays consistent across routes.
- Homepage result sorting now uses an explicitly filled high-contrast select trigger with a decorative chevron, reducing dependence on low-contrast native control chrome for RGAA criterion `3.3`.
- Global text/background pairing now propagates inherited surface colors through common layout wrappers and `bg-transparent` text controls, so audited pages no longer rely on computed transparent backgrounds for RGAA criterion `10.5`.
- Homepage results guidance now references named controls and landmarks instead of positional cues, removing “header / below” wording for RGAA criterion `10.10`.
- Head discovery links no longer expose a native `title` tooltip, removing the remaining uncontrolled additional-content trigger flagged under RGAA criterion `10.13`.
- Latest reference audit (`../audit/out/20260312-095556`) now drives remediation scope, with remaining NC criteria (`3.3`, `10.13`) patched on shared controls and profile discovery metadata.
- Skip-link trays now become visible on pointer hover as well as on keyboard focus, so CSS-only quick-access links are no longer keyboard-exclusive for RGAA criterion `10.14`.
- Profile backlink previews now use text-styled content instead of an informational badge image, while the optional image embed code remains available separately for RGAA criterion `1.8`.
- Profile skip links now wrap within the available width on narrow portrait viewports, preventing the same-domain shortcut label from forcing horizontal overflow under RGAA criterion `13.9`.
- `/plan-du-site` and the shared footer now explain technical route/indexing/build terms in plain French, removing unexplained `slug`, `noindex`, version shorthand, and raw timestamp wording for RGAA criterion `13.5`.
- Persisted vote counters are now repaired upward from active client-vote ownership on startup and after archive imports, and `/api/showcase/vote-state` now verifies current ownership before returning targeted counters, so already-owned votes no longer surface impossible `0 vote(s)` states such as the Access42 mismatch seen in production data.
- `/plan-du-site` now exposes direct skip links to every major link block on the page and labels its discovery resources as landmarks, keeping keyboard navigation aligned with the latest RGAA/WCAG 2.2 review checklist used in the project skills.
- Fragment links now move focus to the targeted landmark/section on route load and `hashchange`, with direct first-control focus for `#moteur-recherche-global` and `#ajout-site`, plus visible focus styling across homepage, site map, accessibility, profile, domain, and moderation pages.
- Dark-mode search/help text now stays contrast-safe from the first SSR paint on public detail pages: the critical secondary-header CSS now styles the keyboard helper and search placeholders in dark mode before hydration, avoiding low-contrast flashes on slow connections.
- Moderation dark-mode colors were fully reworked around explicit high-contrast tokens for surfaces, status panels, badges, form fields, and action buttons, including hover and loading/disabled states, so reviewer text/background pairings no longer rely on inherited utility combinations.
- Moderation CTA hover styles are now gated with `enabled:hover`, preventing disabled `Chargement...` controls from picking hover backgrounds that could drop contrast in dark mode.
- Moderation dark mode no longer carries light-mode gradients into highlighted sections, and context links now use explicit panel-link colors on informational blocks, removing light-on-light combinations from the remaining review paths.
- Site pre-analysis now accepts slightly larger homepage HTML documents while keeping tighter limits on secondary remote documents, which lets some CMS-heavy homepages resolve their accessibility links without widening every fetch.
- Public rate limiting now keys on the extracted client IP headers used on proxied deployments, preventing unrelated Vercel visitors from tripping the shared global quota.
- Homepage vote-state synchronization now resets both pressed and unpressed states from `/api/showcase/vote-state`, so a removed vote no longer stays visually stuck after subsequent directory reloads.
- Moderation archive imports now reload the persisted maintenance state in the UI, so operators do not keep a stale public-status panel after restoring a signed archive.
- Once moderation is unlocked, the authentication form now disappears and initial focus moves to the first useful moderation control (first pending approval button when present), avoiding a focus path back into already-completed authentication UI.
- Homepage result sorting now uses a native high-contrast select with URL persistence, keeps keyboard focus on the control, and updates the visible/live French results summary so sorting changes remain explicit for screen-reader users without breaking SSR-safe hydration behavior.
- Homepage results header now uses a dedicated responsive two-column layout that keeps the title, help copy, and score disclaimer together in the primary content column while reserving a separate desktop column for sorting controls, improving visual alignment without changing keyboard or live-region behavior.
- Homepage vote hydration now reuses a lightweight private `vote-state` payload with targeted counters for voted URLs and defers that reconciliation until page load/idle; the backend now also verifies current ownership and self-heals undercounted persisted totals upward from active client-vote indexes so already-owned votes cannot surface an impossible `0 vote(s)` state.
- Public route bootstrap now starts active-page module loading in parallel with the maintenance probe, and the initial route-data preloader is lazy-loaded only when a detail route needs it, reducing startup dependency chains and initial JavaScript transfer on homepage loads.
- Route-aware module preloads now also cover homepage, site map, accessibility, and moderation entry paths (in addition to profile/domain pages), reducing route-entry JavaScript waterfalls.
- Client vote-state synchronization now runs after a short post-load delay and idle slot, keeping the non-critical private vote request out of the early LCP network chain.
- Atkinson Hyperlegible is now declared through local `@font-face` rules with `font-display: optional`, reducing late text reflow risk during startup font swaps.

### Changed
- Homepage directory cards now use explicit page-based pagination controls (`Page précédente`, `Page suivante`, and direct page select) instead of viewport-end auto-loading, which keeps the mobile path to the submission form shorter and predictable.
- Accessibility statement snapshot data (`shared/accessibilityStatement.js`) now reports the latest 2026-03-12 five-page audit baseline (`96.7%`, `2` tracked non-conformities) and lists each criterion with impacted templates and remediation status.
- Static shell metadata now aligns with the same accessibility snapshot baseline by updating `rgaa:compliance-score` to `96.7`.
- README now documents that `/accessibilite` consumes the shared accessibility-statement snapshot for audit scope, score, and tracked non-conformities.
- README now documents pointer-visible/wrapping skip-link trays and the text-styled backlink preview behavior on profile pages.
- README now documents that public pages run in a single light color scheme to keep contrast and CSS pairing deterministic across templates.
- README accessibility-model wording was normalized to avoid time-relative language and keep the document strictly descriptive (non-changelog style).
- Maintenance state is now included in moderation archive export/import, in rollback freshness checks, and in `GET /api/health` so operators do not lose service posture during restores.
- Public JSON/XML endpoints now return `503` with `Retry-After` during maintenance, while the static Vite shell probes `/api/maintenance` before hydration and swaps public SPA routes to an accessible French maintenance screen without exposing the moderation surface.
- Discovery resources are now synchronized around the current public surface: `llms.txt`, `llms-full.txt`, `robots.txt`, `/sitemap.xml`, and `/ai-context.json` all reference domain-group pages and the public `/api/domain-groups` dataset where relevant.
- README now documents which discovery assets are server-generated (`/sitemap.xml`, `/ai-context.json`) and which remain static versioned files (`public/robots.txt`, `public/llms.txt`, `public/llms-full.txt`).
- README now documents the current remote-analysis size budget strategy and proxied client-IP rate-limit keying.
- README now documents that the homepage combines live filters, sorting, progressive result loading, and aligned live announcements on the public directory.
- README wording was normalized toward timeless product documentation, and local agent instructions now explicitly forbid changelog-style or time-relative phrasing in `README.md`.
- Local agent instructions now require README/CHANGELOG updates plus `git add`, commit, and push as the default close-out workflow unless the user says otherwise.
- The public vote CTA is now a true session-scoped toggle: the same button can remove the current browser’s vote, keeps `aria-pressed` aligned with actual ownership, and `POST /api/showcase/upvote` now accepts `action: remove` alongside the existing add flow.
- README now documents the public vote-state endpoint and the session-owned vote toggle semantics.
- GitHub notifications now also cover auto-approved publications with a dedicated informational issue wording distinct from the manual-moderation flow.
- The moderation workspace now puts pending approvals first in the DOM and skip-link order, keeps archive and maintenance controls together on the final row, and restyles maintenance as a high-contrast danger panel without changing keyboard reachability or live-region behavior.
- Moderation lists now reuse the homepage-style progressive pagination pattern (`24` items per batch plus viewport-end auto loading) for pending reviews, published entries, and both blocklists; the site and vote blocklists also now share a two-column row on larger viewports.
- Published moderation entries now open on the `4` most recently updated sites, and the remaining items are revealed through a centered single-line `Charger ... de plus` CTA instead of viewport-end auto loading.
- README was rewritten to focus on current architecture, operations, accessibility, and discovery behavior, while detailed release-by-release history stays in `CHANGELOG.md`.
- Homepage directory loading now uses a more visible non-interactive status panel with reserved card placeholders, making slow-connection waits clearer without adding extra polite live announcements or extra API calls.

## [2026-03-10 / v0.5.2]

### Changed
- Homepage multi-site cards now keep a simplified, card-consistent layout: sibling site previews were moved back to the dedicated domain detail page and the card now exposes a single explicit CTA to reduce tab stops and link-list ambiguity.
- Added a general score disclaimer on homepage and accessibility contact page so the declarative nature of submitted scores is stated once, without live-region noise, and moderation remains the path for documented re-evaluations.
- Public detail routes now preload their API payload before React mounts and bootstrap only the active page module, reducing direct-entry request chains and JavaScript waste on `/site/*` and `/domaine/*`.
- Public detail routes now reuse any already-settled preloaded API response on first render and add route-aware module preloads from the HTML shell, reducing direct-entry blank states and a remaining extra JS hop on `/site/*` and `/domaine/*`.
- Public detail routes now keep the shared secondary header/search shell stable with inline critical CSS and Atkinson font preloads, while the full stylesheet is deferred out of the blocking render path.
- Route-aware head fallbacks now update title, description, canonical URL, and robots earlier on key public/detail paths so first-paint metadata stays coherent before React hydration.
- Site and domain detail pages now expose clearer new-tab labels, explicit busy states, and non-disruptive copy feedback while keeping loading announcements polite.
- `/plan-du-site` now lists public multi-site domain pages directly, keeping crawlable internal discovery aligned with the generated XML sitemap.
- Homepage directory summaries now explicitly distinguish referenced `fiches` from grouped `cartes`, and reuse the same wording in visible text and polite live announcements.

## [2026-03-10]

### Fixed
- Hotfix `0.5.1`: restored `GET /api/showcase` after the multi-site domain grouping rollout by reading the grouped-domain payload with the correct object shape, so public directory requests no longer fail with `TypeError: groups.filter is not a function`.
- Disabled the noisy `express-rate-limit` forwarded-header validation on the deployed proxy path so production logs no longer emit misleading validation errors while request limiting behavior stays unchanged.

### Added
- Project toolchain is now pinned in `package.json` with `packageManager: npm@11.6.2` and Volta metadata (`node 25.2.1`, `npm 11.6.2`) to keep local installs and audits on an explicit runtime baseline.
- GitHub-native moderation notifications now support optional per-window anti-abuse limits via `GITHUB_NOTIFY_MAX_PER_WINDOW` and `GITHUB_NOTIFY_WINDOW_SECONDS`.
- New public multi-site domain pages (`/domaine/{groupSlug}`) and `GET /api/domain-groups` endpoint now expose grouped domain views when several public entries belong to the same registrable domain.

### Changed
- Homepage directory cards now collapse same-domain entries into one accessible multi-site tile, while keeping each child site as its own public profile with its own metadata and outbound links.
- Submission preview/final confirmation now detect same-domain sibling sites, announce that context through French live feedback, and clarify that the new URL is treated as a distinct sub-site instead of an exact duplicate.
- Moderation pending/published views now surface same-domain context (published siblings, pending siblings, and direct link to the public domain page) so reviewers can process clustered submissions consistently.
- Public showcase payloads now expose `registrableDomain`, `domainGroupSlug`, `domainGroupPath`, and `domainContext`; sitemap/AI context discovery also include the new domain-group pages.
- Dependency refresh: `@upstash/redis` `1.36.4`, `@eslint/js` `9.39.4`, `eslint` `9.39.4`, `@types/node` `25.3.5`, `eslint-plugin-react-refresh` `0.5.2`, and `globals` `17.4.0`.
- Added `tldts` for registrable-domain detection so multi-site grouping does not incorrectly collapse public-suffix based hosts.
- Kept ESLint on the `9.x` line so clean installs remain compatible with `eslint-plugin-react-hooks` `7.0.1`, including Vercel `npm install` runs.
- GitHub moderation issue payloads now neutralize GitHub mentions from submitted site metadata, and notifier issue creation is throttled per time window so public pending submissions cannot fan out into unbounded issue spam while still staying in the moderation queue.
- Accessibility statement technical references now reflect the explicit project toolchain and the currently resolved frontend/runtime stack used for the audited service.
- Homepage logo and footer GitHub avatar now declare intrinsic `width`/`height`, which reserves layout space earlier and reduces CLS without changing semantics, labels, or keyboard flow.
- Homepage bootstrap no longer scans live stylesheets or mutates DOM class/style pairs after first paint; the text/background fallback guard is now CSS-only, reducing startup recalculation pressure while preserving contrast-safe defaults.
- Homepage now preloads the LCP logo, marks the logo with high fetch priority, fetches the directory immediately on mount, and hydrates client-specific vote state through a separate `/api/showcase/vote-state` request so the critical annuaire payload stays cache-friendly.
- Live regions now apply inline visually-hidden styles immediately on render, and homepage stats/results summaries reserve stable numeric/text space, reducing bootstrap CLS without changing announced French messages or focus flow.
- Moderation pending submissions now use a stronger alert-style presentation with a visible action summary, explicit `À traiter` badges, higher-contrast card framing, and more prominent approval/rejection controls so manual reviews are less likely to be missed.
- Showcase thumbnails now render in a framed `contain` layout with an inner adaptive canvas, improving contrast for transparent logos with dark or light strokes in both themes and preventing `cover` cropping on directory cards.
- Submission error feedback on the homepage now prioritizes short French user guidance, moves focus to a dismissable alert panel, and keeps raw technical diagnostics behind an explicit expandable disclosure.
- Site analysis now caches host-validation lookups during a single run, only follows `ai-context` when the target site explicitly advertises it, and reuses short-lived preview results during final confirmation to avoid duplicate remote fetches.
- Pre-analysis thumbnail extraction now falls back to site logos and icons when `og:image` / `twitter:image` are missing, improving preview coverage for brand-first sites.

## [2026-03-09]

### Added
- Shared accessibility-statement snapshot module reused across frontend and server code.
- `ai-context.json` now exposes a machine-readable accessibility-statement snapshot (`complianceStatus`, `complianceScore`, `rgaaBaseline`) for shell-only route discovery.

### Changed
- Accessibility statement data is now centralized in a shared snapshot reused by `/accessibilite`, `/ai-context.json`, and static metadata fallbacks; pre-analysis can fall back to AI context when a SPA route only exposes stale shell metadata.
- Static fallback metadata now aligns the published RGAA compliance score with the current accessibility declaration (`96.8`).

## [2026-03-08]

### Added
- Homepage structured data now exposes a broader entity graph (`WebPage`, `WebApplication`, `DataCatalog`) around the existing `WebSite` and public showcase dataset.
- Public showcase metadata now includes discovery-oriented fields: `siteHost`, `siteOrigin`, and `hasAccessibilityPage`.
- Accessibility declaration structured data now exposes explicit accessibility properties (`accessibilitySummary`, `accessibilityFeature`, `accessibilityControl`, `accessMode`) plus a dedicated declaration entity.
- Redis persistence wiring for showcase entries via Upstash Redis (`@upstash/redis`).
- New `GET /api/showcase` endpoint with optional filters (`search`, `status`, `category`, `limit`).
- `.env.example` for Redis configuration.
- Directory-first UI blocks with showcase KPIs (total / full / partial / none).
- Multi skip-link navigation for keyboard users (French UI labels: `contenu`, `filtres`, `ajout`).
- Dedicated polite live region announcements (`role=\"status\"`, `aria-live=\"polite\"`).
- Official RGAA 5 awareness article added to project references and embedded skill sources.
- Dedicated WCAG 2.2 skill with official W3C references and review checklist.
- New in-app WCAG 2.2 help section with links to W3C FR guidance.
- Vercel-native serverless API entrypoints added under `api/` for production deployments.
- Anti-abuse submission guardrails: honeypot field, stricter submission rate limit, spam/marketing signal checks, and non-publishable submission rejection.
- Adaptive accessibility preferences support for low-vision contexts (`dark mode`, `reduced motion`, `high contrast`, `forced colors`).
- Keyboard shortcuts for filtering UX (`Échap` to clear search, explicit filters reset action).
- Persistent manual moderation queue for non-auto-publishable submissions (`pending` state in memory/Redis).
- Protected moderation API endpoints (`GET /api/moderation/pending`, `POST /api/moderation/approve`, `POST /api/moderation/reject`).
- New `MODERATION_API_TOKEN` environment variable for admin-only validation actions.
- New frontend moderation page (`/moderation`) to authenticate and process pending submissions without curl.
- New Redis-backed read-through cache (TTL in-memory layer) to reduce repeated Upstash queries on identical listing/moderation reads.
- Local self-hosted dyslexia-friendly font assets are now bundled from `@fontsource` packages.
- Optional GitHub-native moderation notifications: new pending submissions can open issues automatically in a target repository.
- Added GitHub Actions-compatible notifier env fallbacks: `RGAA_NOTIFY_REPO` and `RGAA_NOTIFY_TOKEN`.
- Public site map page (`/plan-du-site`) with dedicated skip links and semantic navigation landmarks.
- Automatic sitemap generation endpoint (`/sitemap.xml`) exposed in local API and Vercel serverless routing.
- Reusable frontend SEO manager for per-page metadata updates (title, description, canonical, Open Graph, Twitter, JSON-LD).
- New skip-link target for direct keyboard access to footer content (`Aller au pied de page`).
- AI crawler discovery assets: `llms.txt`, `llms-full.txt`, and public `ai-context.json` summary endpoint.
- New public accessibility declaration page (`/accessibilite`) with audit score, non-conformities list, contact channel, and legal recourse information.
- Audit-driven remediation pass for previously non-conform criteria from production JSON report (`20260306-141236`).
- New protected moderation endpoints for published entries management: `GET /api/moderation/showcase`, `POST /api/moderation/showcase/update`, and `POST /api/moderation/showcase/delete`.
- New accessible upvote system on showcase tiles, with `POST /api/showcase/upvote` and persisted `upvoteCount`.
- Dedicated Vercel serverless handlers for showcase routes: `api/showcase/index.js` and `api/showcase/upvote.js`.
- New moderation rule endpoints for editable site blocklist and vote blocklist, plus `delete-and-block` action on published entries.
- Frontend Vercel Web Analytics integration via `@vercel/analytics`.
- New public backlink badge asset (`/badge-backlink-annuaire-rgaa.svg`) aligned with Annuaire RGAA branding.

### Changed
- Profile pages now model referenced sites as `WebSite` entities instead of `Organization`, link detected accessibility declarations as dedicated `WebPage` nodes, and enrich per-profile datasets with measured variables and reuse metadata.
- Static `index.html` metadata fallback is now aligned with runtime JSON-LD and advertises the public showcase dataset through alternate discovery links.
- AI context schema documentation now lists the new public showcase discovery fields (`siteHost`, `siteOrigin`, `hasAccessibilityPage`) and the service accessibility snapshot used for shell-only route discovery.
- Accessibility declaration (`/accessibilite`) now reflects the latest production audit baseline (`20260308-021904`) with the active non-conformity list (`3.3`, `10.10`) and impacted pages.
- Accessibility statement data is now centralized in a shared snapshot reused by `/accessibilite`, `/ai-context.json`, and static metadata fallbacks; pre-analysis can fall back to AI context when a SPA route only exposes stale shell metadata.
- Shared global search form now carries the full homepage search feature set (query, status, category, submit, reset, `Échap`) across homepage and secondary routes (`#moteur-recherche-global`).
- Homepage duplicate search landmark has been removed; results filtering now follows the single shared header search flow.
- Main navigation landmark is now unified as `#navigation-principale` across all pages, and skip links now expose a consistent target to that landmark.
- Homepage logo contrast has been reinforced (criterion `3.3` remediation) and positional wording has been removed from `/accessibilite` (criterion `10.10` remediation).
- Directory tiles were redesigned for stronger UX readability (hierarchical chips, metadata cards, grouped CTAs, separated vote control) while preserving semantic structure and keyboard/screen-reader behavior.
- Profile backlink section now exposes two copy-ready snippets: a visual badge variant with explicit `alt` + link `aria-label`, and a text-only fallback variant.
- Homepage showcase thumbnails are now decorative (`alt=""`) when equivalent textual information is already available in card content.
- Alternate discovery links in `<head>` no longer rely on native `title` tooltips.
- UI contrast pass: interactive controls now use stronger border-based affordances and high-contrast skip-link styling; same-surface white-on-white controls were removed.
- Utility color pairing hardening now updates both stylesheet rules and live DOM class/style fallbacks to keep text/background declarations coupled.
- `POST /api/site-insight` now persists analyzed entries with category.
- Frontend now loads showcase entries from API persistence instead of in-memory-only state.
- `GET /api/health` now exposes active storage mode (`redis` or `memory`).
- Reframed UX from \"single-site result\" to \"big filterable listing\".
- Registration flow wording now emphasizes adding a site to the directory (not auditing).
- Simplified information architecture to prioritize browsing/filtering over submission.
- Redis config now accepts `KV_REST_API_URL`/`KV_REST_API_TOKEN` aliases in addition to `UPSTASH_*`.
- UI now highlights the March 2, 2026 RGAA 5 official article with explicit transition messaging.
- UI controls now use larger interactive targets and reinforced focus handling for WCAG 2.2 alignment.
- Form error handling now exposes `aria-invalid` and explicit error association (`aria-describedby`).
- French locale wording has been corrected (accents, apostrophes, and typography) across UI, metadata, and API error messages.
- Repeated action links in showcase cards now include specific `aria-label` values for clearer screen-reader context.
- Styling now relies on Tailwind CSS v4 native patterns (`@theme` design tokens and utility-based focus/skip-link behavior) instead of custom component CSS classes.
- User feedback has been split into localized vocal channels: `aria-live=\"polite\"` for status and `aria-live=\"assertive\"` for errors, with dedicated directory/form error rendering.
- Logo has been fully redesigned in SVG with richer visual identity and embedded accessibility semantics (`role=\"img\"`, `title`, `desc`, high-contrast text).
- Backend app setup has been centralized in `server/app.js` and shared by local runtime + serverless handlers.
- URL normalization now canonicalizes listings at domain level (dedupe across `www`/path variants).
- Frontend submission flow now supports `approved`, `duplicate`, and `pending` outcomes with localized feedback.
- Submission flow now gives the same focused feedback style for URLs already pending moderation as for existing duplicates, with immediate panel display and no extra confirmation step.
- Successful site-add feedback is now a focusable success panel that includes an explicit `Rafraîchir la page` action.
- Accessibility declaration page now includes explicit sections for implementation technologies, audit environment, and evaluation tools based on real project/audit data.
- `POST /api/site-insight` now marks already-pending URL collisions with `alreadySubmitted: true` so frontend UX can distinguish “new pending review” from “already under review”.
- Added explicit browser metadata for light/dark color scheme support (`meta color-scheme` + themed `theme-color`).
- French contractions now consistently use typographic apostrophes (`’`) in UI and API user-facing messages.
- Keyboard navigation has been hardened with reliable skip-link focus targets (`main` and landmark sections now receive programmatic focus).
- Dynamic error/status feedback blocks now receive focus when displayed to improve keyboard and screen-reader discoverability.
- Directory filters now expose explicit control relationships (`aria-controls`) and helper guidance for keyboard-only users.
- Directory filters now include an explicit `Rechercher` CTA (search form submit) with focus return to results summary.
- SVG logo baseline clipping has been fixed by adding vertical canvas padding and rebalancing text block positioning.
- App branding has been renamed to `Annuaire RGAA` (including metadata, UI labels, package name, and crawler user-agent).
- Vercel config now removes invalid `functions.runtime` to comply with current platform runtime validation.
- Dark-mode rendering now relies on explicit Tailwind `dark:` variants and tokenized base colors instead of brittle utility overrides, preventing mixed light/dark surfaces.
- Global `:focus-visible` base styles have been reinforced for WCAG 2.2 keyboard focus visibility across all interactive controls.
- Logo SVG viewport now includes extra vertical safe area (`viewBox` + overflow) to prevent baseline clipping in strict renderers.
- `/api/site-insight` now stores non-auto-publishable submissions as `pending` (HTTP `202`) instead of rejecting them directly.
- `/api/health` now exposes whether moderation is enabled.
- Typography accessibility pass: replaced `text-xs` UI content with `text-sm` minimum for better readability.
- Contrast pass: strengthened muted/status dark-theme text colors to improve WCAG 2.2 readability margins.
- Main app footer now links to moderation page for authorized reviewers.
- Pending moderation duplicate lookup now uses a dedicated Redis URL index (no full pending-list scan per submission).
- Default app font stack now prioritizes `Atkinson Hyperlegible`, with `OpenDyslexic` and `Lexend` as accessible fallbacks.
- Vercel rewrites now route SPA paths (including `/moderation`) to `index.html`, fixing direct-access/refresh 404 errors.
- Header logo now spans full available width in the hero area (removed previous max-width cap).
- Tailwind color palette tokens (slate/sky/emerald/amber/rose) are now remapped to a higher-contrast low-vision scheme in light and dark modes.
- Links now expose stronger hover and visited-state distinction to improve orientation for low-vision browsing.
- Compliance badges now include stronger border contrast in addition to color coding.
- Added an explicit light/dark toggle (with persistence) in both main and moderation headers.
- Tailwind `dark:` variant now follows a root `.dark` class to support manual mode switching while keeping system fallback.
- Branding layout now keeps only the icon inside SVG; app title, baseline, and badge are rendered as Tailwind UI to prevent logo text clipping.
- `GET /api/health` now reports whether GitHub issue notifications are enabled.
- Footer now displays a discreet build stamp (`version + UTC timestamp`) to help spot stale cached deployments.
- Moderation view now enforces explicit `noindex,nofollow,noarchive` robots policy through the shared SEO layer.
- Footer UX now uses a responsive Tailwind grid with separated project info, quick navigation, and support actions.
- Sitemap and site map page now expose AI-oriented discovery resources (`ai-context`, `llms` files) for machine consumption.
- Homepage structured data now includes a `Dataset` entity that points to public JSON distributions (`/api/showcase`, `/ai-context.json`).
- Main navigation and site map now expose the accessibility declaration page for consistent user access.
- Sitemap now references `/accessibilite` for public indexing coverage.
- Submission flow now includes a review/confirmation step so data can be modified before final send.
- Duplicate submission feedback is now rendered in a dedicated accessible panel with `aria-live="polite"`, automatic focus, dismiss action, and direct moderation contact links for re-listing requests.
- Skip-link layout has been adjusted to avoid narrow-viewport horizontal overflow.
- Theme toggle now relies on explicit accessible labels without tooltip-only `title` behavior.
- Navigation consistency improved across pages for `Plan du site` and `Accessibilité` discovery.
- Contrast and color-pair styling has been strengthened for interface components and link rendering.
- Skip-link containers are now fully hidden by default and only revealed on keyboard focus (`focus-within`) to prevent premature on-screen display.
- Public canonical domain references have been standardized to `https://annuaire-rgaa.fr` across SEO metadata, sitemap/robots hints, declaration content, and documentation.
- API metadata fetch now exposes a consistent Annuaire RGAA user-agent contact URL (`https://annuaire-rgaa.fr`).
- Accessibility-score extraction now supports broader French wording and decimal percentages (ex: `96,51 %`) from accessibility statements.
- Moderation UI now allows administrators to edit and delete published entries (title, category, status, score, vignette, accessibility URL).
- README now documents moderation update/delete payloads and Vercel handlers for published entries management routes.
- Frontend now lazy-loads non-home routes (`/moderation`, `/plan-du-site`, `/accessibilite`) to reduce initial JS bytes on homepage.
- Secondary font families (`OpenDyslexic`, `Lexend`) are deferred after first paint while keeping `Atkinson Hyperlegible` in critical path.
- Moderation now shows inline per-entry feedback during published-entry edits/deletions (pending changes, processing, success, errors).
- Directory tiles now use progressive pagination (`24` cards per batch) with a `Charger plus` control and automatic lazy loading near viewport end.
- Moderation message focus timing is now deferred to ensure reliable keyboard focus on freshly rendered feedback blocks.
- Frontend bootstrap now guards `window/document` usage for SSR-safe execution paths.
- Submission confirmation flow now moves focus to the \"Vérification avant envoi\" panel on trigger, then to in-progress status feedback during final send.
- Site insight compliance retrieval now consumes metadata hints (`rgaa:compliance-status`, `rgaa:compliance-score`) and stronger SPA-page textual signals to avoid false manual-review downgrades.
- Documentation now clarifies that `rgaa:compliance-*` extraction depends on deploying the latest frontend metadata before submission tests.
- Submission flow now performs a non-persistent pre-analysis (`/api/site-insight?preview=1`) and displays detected score/status before final confirmation.
- Submission CTA flow has been split for accessibility: form submit only runs pre-analysis, while final `Confirmer l’envoi` is inside the verification panel after analysis (with dedicated focus/state handling).
- UI now uses Tailwind v4.1 `wrap-anywhere` for long URL readability and `user-valid` / `user-invalid` variants for progressive URL field feedback.
- Skip-link containers and list offsets now rely on Tailwind v4.2 logical utilities (`start-*`, `ps-*`) instead of left/padding-left direction-specific classes, improving writing-direction robustness.
- Public directory cards now link to dedicated internal profile pages (`/site/{slug}`) to strengthen crawlable internal linking.
- Public showcase API now returns `slug` and `profilePath` per entry, and accepts `slug` as a direct filter for profile-page retrieval.
- Sitemap generation now publishes one URL per referenced site profile (`/site/{slug}`) in addition to core pages and API resources.
- Outbound links to referenced sites now preserve referral visibility (`noopener` without `noreferrer`) to facilitate reciprocal discovery.
- Profile pages now publish richer structured data (`WebPage`, referenced-site `Organization`, and per-profile `Dataset` with direct `DataDownload` link).
- Profile pages now expose stronger crawl paths with related-profile internal links and footer navigation targets.
- `Plan du site` now fetches and renders an explicit extract of `/site/{slug}` links for additional internal discovery and associated `ItemList` structured data.
- `ai-context` and `llms*.txt` now document profile-page patterns and profile-level API access (`/api/showcase?slug={slug}`), including crawl seed URLs.
- Page chrome consistency pass: shared secondary header navigation and shared global footer are now applied across `/plan-du-site`, `/accessibilite`, `/site/{slug}`, and `/moderation`.
- Skip links on secondary/moderation pages now include direct keyboard access to the footer (`Aller au pied de page`).
- Moderation page now masks archive/dashboard/blocklist widgets until a valid moderation token is submitted.
- Footer build version now resolves from release tags first (then package version), preventing stale `0.0.0` display when releases are published.
- `GET /api/showcase` now accepts `clientVoterId` and returns per-entry vote state (`hasUpvoted`) for the current visitor.
- Vote registration now applies layered anti-abuse safeguards (client fingerprint + network fingerprint + hourly limiter) with localized feedback messages.
- Vercel host redirects no longer force `www.annuaire-rgaa.fr -> annuaire-rgaa.fr` in-app config, preventing cyclic apex/www loops that broke `/api/showcase` and pre-analysis requests.
- Frontend API payload parsing now detects HTML fallbacks explicitly and surfaces a clear routing error instead of generic “invalide” messages.
- Vercel rewrite routing now proxies all `/api/*` requests through `/api` with a preserved logical path (`__rgaa_path`), fixing production cases where API subroutes fell back to `index.html`.
- Vercel function glob now targets nested API handlers (`api/**/*.js`) so showcase/moderation subroutes share the same runtime limits.
- Showcase vote-state reads now rely on a client vote index + TTL server cache, reducing Upstash command volume (no per-entry `SISMEMBER` burst on listing loads).
- Redis persistence now writes compact payloads (short hash fields + unix timestamps) and hashed vote fingerprints (`h:*`) to reduce Upstash storage usage.
- Pending-by-URL Redis hash writes have been removed; pending lookup now derives deterministic submission IDs from normalized URLs.
- Focus management has been reworked across home and moderation actions: focus now stays local for in-place actions, moves to contextual summaries on view changes, and redirects to the next logical control when edited/deleted rows disappear.
- Public showcase now exposes moderation vote availability state (`votesBlocked`) and disables voting on blocked URLs.
- Site submissions are now rejected when the normalized URL is in moderation blocklist.
- Moderation UI now includes accessible editors for site blocklist and vote blocklist.
- Showcase and moderation tiles now expose an RGAA baseline indicator (`RGAA 4.1` or `RGAA 5.0 prêt`) with explicit explanatory text and backend detection.
- Category inputs are now split by role: public submission uses a fixed accessible select list, while moderation keeps custom category editing capabilities.
- Moderation update flow now allows explicit per-site override of the RGAA baseline badge (`4.1` or `5.0-ready`).
- Existing showcase entries now resolve to `RGAA 4.1` by default; `RGAA 5.0 prêt` appears only after explicit moderation override.
- Add-site category control now uses a visible select list (including `Coopérative et services`) with no public custom-text override.
- `/api/site-insight` now normalizes public category values to the moderator-approved set and falls back to `Autre` for unknown values.
- Vercel API deployment now uses consolidated handlers (`api/index.js` + `api/[...slug].js`) to stay under Hobby serverless function limits.
- Route lazy-loading fallback now exposes a polite live status for assistive technologies.
- Lazy-loaded content completion is now explicitly announced on `/site/{slug}` and `/plan-du-site` (loaded/empty/error) through dedicated `aria-live="polite"` regions.
- Moderation token authentication now supports session restoration (tab scope by default, optional 12h device persistence) and explicit sign-out that clears stored session data.
- Moderation UI now defaults to non-persistent token storage (session scope only) unless a reviewer explicitly enables 12h device persistence.
- Moderation archive import UI now exposes an explicit rollback override control for destructive `replace` restores.
- Moderation form accessibility pass: token and blocklist URL inputs are explicitly required, editable URL fields are typed as URL, score input includes guidance text, and blocklist row actions expose contextual accessible labels.
- Serverless API adapter now normalizes absolute/relative request URLs before dispatching to Express (`/api/*`, `/sitemap.xml`, `/ai-context.json`).
- Showcase loading now accepts multiple API payload shapes (`{ entries }`, array, and legacy nested entries) to avoid false “Liste d’annuaire invalide”.
- Canonical SEO hardening: Vercel host redirects now consolidate `www.annuaire-rgaa.fr` and legacy `.org` hosts to `https://annuaire-rgaa.fr`.
- Homepage structured data now exposes a `SearchAction`, with URL-synced `?recherche=` support for crawlable search landing URLs.
- `sitemap.xml` now bypasses HTTP caching (`Cache-Control: no-store`) so new published sites appear in sitemap immediately.
- Accessibility declaration content now reflects the latest completed multi-page review scope (home, site map, accessibility page) with refreshed score/criteria counts and impacted-page traceability.
- Contextual links in the accessibility declaration now use persistent visual markers (underline + offset) to avoid color-only distinction.
- `<noscript>` now exposes functional fallback links to core public resources (`/plan-du-site`, `/accessibilite`, `/sitemap.xml`, `/api/showcase`) instead of a message-only fallback.
- Header/form controls and the “Niveau inconnu” badge now use stronger contrast-safe color/border combinations to reduce text and non-text contrast failures.
- CSS utility hardening now adds explicit color/background fallback pairing for `text-*` and `bg-*` classes to reduce criterion `10.5` regressions.
- Secondary pages (`/plan-du-site`, `/accessibilite`) now expose `BreadcrumbList` structured data.
- Open Graph and Twitter metadata now include URL/image-alt/secure image fields for richer sharing previews.
- Sitemap now includes `/api/showcase`, and `robots.txt` explicitly blocks moderation paths from indexing.
- `GET /api/showcase` now returns cache-friendly headers (`Cache-Control`, `Last-Modified`) to improve crawl efficiency.
- Moderation now supports full database archive export (`GET /api/moderation/archive`) and import (`POST /api/moderation/archive/import`) in `merge` or `replace` mode.
- Archive export/import includes published entries, pending queue, blocklists, vote fingerprints, and client vote indexes in a readable JSON envelope.
- Moderation UI now includes an accessible archive section (download + import form with explicit mode selection and focus-safe feedback).
- Accessibility remediation pass (latest `../audit/out/20260307-201423`) is now reflected across all routes, not only audited public pages.
- Secondary header now exposes a consistent annuaire search access pattern (`role="search"` + direct search route link) to keep navigation parity across pages.
- Skip links now remain explicitly link-like (persistent underline) to avoid color-only/context ambiguity.
- Primary/confirmation/disabled action states now use explicit high-contrast color tokens instead of opacity-only disabled rendering.
- Added runtime CSS rule pairing hardening so color/background declarations stay coupled on utility-heavy stylesheets.
- Accessibility declaration page now reports zero known blocking non-conformities for this remediation baseline and tracks ongoing commitments instead of stale NC lists.
- Acronym expansions (RGAA, WCAG, UX) are now exposed in shared editorial surfaces to reduce cryptic wording.
- `<noscript>` fallback now includes direct home/search access in addition to existing public resources.
- Moderation blocklist forms now avoid fixed minimum width values that could trigger narrow viewport reflow issues.

### Security
- Documented secret handling requirements for Upstash credentials.
- Hardened metadata fetch SSRF guardrails by validating every redirect hop before following it.
- Vote anti-abuse fingerprinting now ignores malformed forwarded-IP headers and only accepts valid IP values.
- Moderation API now enforces a minimum `MODERATION_API_TOKEN` length (`32` chars) and rejects weak configuration.
- Added dedicated brute-force throttling for failed `/api/moderation/*` authentication attempts.
- Removed legacy `x-admin-token` moderation header alias (accepted headers are now `x-moderation-token` or `Authorization: Bearer`).
- Moderation archive exports/imports now support HMAC integrity signing (`MODERATION_ARCHIVE_SIGNING_SECRET`) with signature verification on import.
- Destructive archive import (`mode: replace`) now blocks stale rollbacks by default and requires explicit override (`allowRollback=true`) to force older restores.
- GitHub notifier now ignores implicit `GITHUB_TOKEN`, validates custom `GITHUB_API_URL` as public HTTPS, and applies an outbound timeout.

## [2026-03-06]

### Added
- Initial open-source release of Annuaire RGAA.
- French accessible UI with URL analysis and showcase gallery.
- SEO metadata, JSON-LD, robots directives.
- Embedded official RGAA recommendations skill.
