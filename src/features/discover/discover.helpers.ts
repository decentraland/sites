/* eslint-disable @typescript-eslint/naming-convention -- Segment payload keys are snake_case */
import { isValidEthAddress } from '../../utils/avatar'
import type { DiscoverPlace, GetDiscoverDestinationsArgs, PlaceCreatorSource } from './discover.types'

// Canonical category set used by the EXPLORE tab. Order mirrors what the
// places-api exposes and what users expect from the standalone decentraland.social
// site this `/places` route absorbs. The leading 'social' is a CATEGORY
// value, unrelated to the route rename.
const DISCOVER_CATEGORIES = ['social', 'music', 'art', 'game', 'fashion', 'education', 'shop', 'sports', 'business'] as const

type DiscoverCategory = (typeof DISCOVER_CATEGORIES)[number]

// "Featured" is not a places-api category: it filters on the curated `highlighted` flag
// (`only_highlighted=true`), so it lives beside the real categories only in the UI.
const FEATURED_CATEGORY = 'featured' as const

type DiscoverCategoryFilter = DiscoverCategory | 'all' | typeof FEATURED_CATEGORY

// One list for the desktop dropdown and the mobile drawer. Featured sits right after All.
const DISCOVER_CATEGORY_OPTIONS: readonly DiscoverCategoryFilter[] = ['all', FEATURED_CATEGORY, ...DISCOVER_CATEGORIES]

// `?category=` seed: `featured` or a known category, case and whitespace insensitive. Anything else is All.
function parseCategoryParam(raw: string | null): DiscoverCategoryFilter {
  const value = raw?.trim().toLowerCase()
  return DISCOVER_CATEGORY_OPTIONS.find(option => option === value) ?? 'all'
}

function categoryQueryArgs(filter: DiscoverCategoryFilter): Pick<GetDiscoverDestinationsArgs, 'categories' | 'only_highlighted'> {
  if (filter === 'all') return {}
  if (filter === FEATURED_CATEGORY) return { only_highlighted: true }
  return { categories: [filter] }
}

// Place positions come back as "x,y" strings; the API expects the same shape.
// Negative coordinates are routine (Genesis Plaza is `-3,-2`).
function parsePositionParam(raw: string | undefined): [number, number] | undefined {
  if (!raw) return undefined
  const match = /^(-?\d+),(-?\d+)$/.exec(raw.trim())
  if (!match) return undefined
  return [Number(match[1]), Number(match[2])]
}

// Deep-link target for the jump-in launch: worlds resolve by realm (the
// lowercased world name), Genesis City places by parcel position. The single
// source for the routing decision — `launchDesktopApp` + the download-fallback
// tracking take this structured shape directly (so the "install first" flow
// carries the first-launch destination all the way to the client), and the
// chat-footer landing link below derives its query from it.
function discoverDeepLinkOptions(place: DiscoverPlace): { position?: string; realm?: string } {
  if (place.world && place.world_name) return { realm: place.world_name.toLowerCase() }
  const position = place.base_position ?? place.positions?.[0]
  return position ? { position } : {}
}

// The `/jump/` landing-page link used by the in-world chat footer's "Jump into
// <Scene>" anchor. Unlike the JUMP IN buttons (which go through the shared
// launcher + download modal), a plain text link can't raise the modal, so it
// points at the launcher landing page, which resolves the deep link AND offers
// a download when the client is absent — matching cast's chat footer, instead
// of a bare `decentraland://` that silently no-ops for a client-less visitor.
function buildJumpLandingHref(place: DiscoverPlace): string {
  const { realm, position } = discoverDeepLinkOptions(place)
  if (realm) return `https://decentraland.org/jump/?realm=${encodeURIComponent(realm)}`
  if (position) return `https://decentraland.org/jump/?position=${encodeURIComponent(position)}`
  return 'https://decentraland.org/jump/'
}

// In-app detail route for a place — worlds by name, parcels by base position.
// Single source for the card click-through and the modal's copy-link (which
// must share the canonical detail URL even when the modal opened in place
// over /discover without navigating).
function buildDetailPath(place: DiscoverPlace): string | null {
  if (place.world && place.world_name) {
    return `/places/world/${encodeURIComponent(place.world_name.toLowerCase())}`
  }
  const position = place.base_position ?? place.positions?.[0]
  if (position) return `/places/place/${position}`
  return null
}

// The places-api marks the curated "Featured Places" set with
// `highlighted: true` (the same flag `?only_highlighted=true` filters on) —
// a hand-picked handful, unlike the ~100-strong `poi` category.
function placeIsFeatured(place: DiscoverPlace): boolean {
  return place.highlighted === true
}

// Anybody at all in the scene. Decides whether a card click opens the live viewer (people) or the
// JUMP IN modal (empty). The LIVE section's own cut is `useLiveMinUsers()`, which may be higher.
// NOTE: the fixed 5-user `LIVE_MIN_USERS` cut and its `placeIsLive` predicate were removed on
// 2026-09-03 along with the legacy Live Now path they served; the threshold is now a flag variant.
function placeHasPeople(place: DiscoverPlace): boolean {
  return placePlayers(place) > 0
}

// An event is running at the place right now, per the events API via `with_live_events`. This —
// never presence — is what the red LIVE badge means. `undefined` (the request did
// not ask) reads as false so a card can never go red on a stale or partial row.
function placeHasLiveEvent(place: DiscoverPlace): boolean {
  return place.live === true
}

// Title of the running event, for the LIVE badge's tooltip. Reads through one helper so the field
// name lives in a single place while places-api is still adding it, and so a blank title from the
// join is treated as no title rather than an empty tooltip.
function placeLiveEventName(place: DiscoverPlace): string | undefined {
  if (!placeHasLiveEvent(place)) return undefined
  return place.live_event_name?.trim() || undefined
}

function placePlayers(place: DiscoverPlace): number {
  return place.user_count ?? 0
}

// Human label for the card's location pill: the world name for worlds, the
// base parcel (or first parcel) for Genesis City places.
function placeCoordsLabel(place: DiscoverPlace): string | undefined {
  if (place.world) return place.world_name || undefined
  return place.base_position ?? place.positions?.[0]
}

// The places-api returns a generic Genesis City map tile
// (`api.decentraland.org/v2/map.png`) as `image` for any parcel with no
// deployed scene thumbnail — roads, empty parcels, un-thumbnailed scenes. It's
// not a real screenshot, so we treat it (and an empty string) as "no image".
// Default artwork shipped by the scene templates — the same bytes deploy to
// the same content hash every time, so a hash match means "the creator never
// replaced the placeholder thumbnail". Found empirically: the SDK7 template
// cover appears on 24+ unrelated scenes, the empty-template cover on every
// "Empty" deploy.
const DEFAULT_THUMBNAIL_HASHES = new Set([
  'bafkreidj26s7aenyxfthfdibnqonzqm5ptc4iamml744gmcyuokewkr76y', // SDK7 scene template
  'bafkreiccptidkodtsbcmk7uw3afmuysu6eboocnr57dmwdg7voylyzg5hy' // empty scene template
])

function isMapPlaceholderImage(image?: string): boolean {
  if (!image || image.includes('/v2/map.png')) return true
  const hash = image.split('/').pop() ?? ''
  return DEFAULT_THUMBNAIL_HASHES.has(hash)
}

// sdk-commands writes contact.name "SDK" into every scene it scaffolds, so it
// is a default nobody chose, not an identity. Treated as absent everywhere a
// contact name is read.
function isJunkContactName(name?: string | null): boolean {
  const trimmed = name?.trim().toLowerCase()
  return !trimmed || trimmed === 'sdk'
}

// The address whose catalyst profile a place should be credited to. The
// places-api reports the deploying wallet in `creator_address`, which is the
// author; `owner` only holds the LAND or the world name, so it is the same
// person by coincidence and stops being them the moment a studio deploys from
// a shared wallet. Reading `owner` first is what made the /places cards resolve
// a different profile than the /events cards, which already prefer
// `creator_address` (see enrichPlaceCards). Both columns leak free-text labels
// ("Digital Fashion Week", "Decentraland"), so neither is usable unless it is
// wallet-shaped.
function placeCreatorAddress(place: PlaceCreatorSource | undefined): string | undefined {
  const creator = place?.creator_address?.trim()
  if (isValidEthAddress(creator)) return creator
  const owner = place?.owner?.trim()
  return isValidEthAddress(owner) ? owner : undefined
}

// Real cover image for a card, or undefined when the place only has the
// map-tile placeholder — so the card renders its solid fallback instead of a
// blue Genesis City map square.
function placeCoverImage(place: DiscoverPlace): string | undefined {
  return isMapPlaceholderImage(place.image) ? undefined : place.image
}

// Auto-generated road/crossroad parcels: the places-api titles them
// "Road at x,y ..." AND returns an empty `categories` array. Require both so an
// artistic title like "Road at the Edge" on a real categorized scene isn't
// filtered.
function isRoad(place: DiscoverPlace): boolean {
  if (place.world) return false
  const titleMatches = place.title?.startsWith('Road at ') ?? false
  const noCategories = (place.categories?.length ?? 0) === 0
  return titleMatches && noCategories
}

// Road scenes deployed by district and event teams. They ship a thumbnail and a contact, and some a
// category, so only the title gives them away: the whole title is a road ("Roadway", "Road 1x1"), or
// it ends in "Roads" or "- Road" ("Art Week Roads", "Gamer District - Road"). Any other title ending in
// "Road" ("Long Road") counts only without categories, so a categorized scene like "The Chain Breaker
// Road" stays, as do titles that merely mention a road ("Roadside ArtHaus").
const ROAD_TITLE_PATTERNS = [/^road\s*(side|way)?s?(\s+\d+x\d+)?$/i, /\broads$/i, /\s-\s+road$/i]
const UNCATEGORIZED_ROAD_TITLE = /\broad(\s+\d+)?$/i

function isRoadScene(place: DiscoverPlace): boolean {
  if (place.world) return false
  const title = place.title?.trim() ?? ''
  if (ROAD_TITLE_PATTERNS.some(pattern => pattern.test(title))) return true
  return (place.categories?.length ?? 0) === 0 && UNCATEGORIZED_ROAD_TITLE.test(title)
}

// Road and street plots with nothing but floor tiles in them (checked against their deployed content).
// The estates still carry the template description, so one that gets built and described is listed again.
const EMPTY_STREET_TITLE = /^street(\d+|up(left|right))?$/i

function isEmptyRoadPlot(place: DiscoverPlace): boolean {
  if (place.world) return false
  const title = place.title?.trim() ?? ''
  if (/\broad estat/i.test(title)) return place.description?.trim().toLowerCase() === 'empty scene template'
  return (place.categories?.length ?? 0) === 0 && EMPTY_STREET_TITLE.test(title)
}

// The EMG campus scenes published by Edutech, hidden at product's request. Both fields are required so
// neither another creator's "EMG" title nor a different Edutech scene is caught.
function isEmgScene(place: DiscoverPlace): boolean {
  return !place.world && place.contact_name?.trim().toLowerCase() === 'edutech' && /\bEMG\b/i.test(place.title ?? '')
}

// Junk hidden from every social surface: "interactive-text" test deploys,
// roads, empty road plots, the EMG campus scenes, scenes literally titled "Empty", and anything whose
// cover is missing or still the template default (map tile / SDK7 template
// art / empty-template art) — i.e. nothing worth exploring. The one
// exception: live worlds keep their synthesized fallback card so real people
// in a world without places-api art still surface on the LIVE rail.
function isHiddenPlace(place: DiscoverPlace): boolean {
  if (place.title?.toLowerCase().includes('interactive-text')) return true
  if ((place.title ?? '').trim().toLowerCase() === 'empty') return true
  if (isRoad(place) || isRoadScene(place) || isEmptyRoadPlot(place) || isEmgScene(place)) return true
  if (isMapPlaceholderImage(place.image) && !(place.world && (place.user_count ?? 0) > 0)) return true
  // No creator identity → junk, regardless of description or categories.
  // Identity = an owner address or a real contact name.
  // Identity-less PARCELS are junk even when someone happens to be
  // standing in them; identity-less WORLDS keep the presence exception
  // because the Live Now rail synthesizes exactly this shape when a live
  // world has no places-api metadata.
  const hasIdentity = Boolean(place.owner) || !isJunkContactName(place.contact_name)
  if (hasIdentity) return false
  return place.world ? (place.user_count ?? 0) === 0 : true
}

// Junk filter for the curated Featured views (the rail and the Featured category): a row the team
// highlighted stays visible even when the heuristic would hide it, as places-api does server-side.
function isHiddenFeaturedPlace(place: DiscoverPlace): boolean {
  return isHiddenPlace(place) && !placeIsFeatured(place)
}

// Canonical Segment payload for a SOCIAL_* event about a place. snake_case
// keys per the tracking conventions; optional fields are omitted (not null) so
// warehouse rows stay clean. `place` (the UI-surface key) is intentionally NOT
// set here — callers add it when the same event can fire from several surfaces.
function discoverPlacePayload(place: DiscoverPlace): Record<string, string | number | boolean> {
  const position = place.base_position ?? place.positions?.[0]
  return {
    place_id: place.id,
    place_title: place.title,
    world: Boolean(place.world),
    ...(position ? { position } : {}),
    ...(place.world_name ? { world_name: place.world_name } : {}),
    ...(place.user_count != null ? { user_count: place.user_count } : {})
  }
}

export {
  DISCOVER_CATEGORY_OPTIONS,
  FEATURED_CATEGORY,
  categoryQueryArgs,
  parseCategoryParam,
  buildDetailPath,
  buildJumpLandingHref,
  discoverDeepLinkOptions,
  isJunkContactName,
  discoverPlacePayload,
  isHiddenFeaturedPlace,
  isHiddenPlace,
  isMapPlaceholderImage,
  parsePositionParam,
  placeCoordsLabel,
  placeCoverImage,
  placeCreatorAddress,
  placeIsFeatured,
  placeHasLiveEvent,
  placeLiveEventName,
  placeHasPeople,
  placePlayers
}
export type { DiscoverCategoryFilter }
