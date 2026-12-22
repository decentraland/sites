import { getEnv } from '../config/env'
import { DOWNLOAD_URLS, detectDownloadOS } from '../modules/downloadConstants'
import { buildDownloadTrackingParams } from '../modules/downloadTrackingParams'
import { useAnonUserId } from './useAnonUserId'
import { useModalDownloadCta } from './useModalDownloadCta'
import { useTotalDownloads } from './useTotalDownloads'

interface DownloadModalProps {
  os: ReturnType<typeof detectDownloadOS>
  downloadUrl: string
  onDownloadClick?: () => void
  onEpicClick: () => void
  epicUrl: string
  googlePlayUrl: string
  appStoreUrl: string
  i18n: { totalDownloads: string }
}

/**
 * Builds the `DownloadModal` props for the "install first" fallback, shared by
 * every surface that raises it (homepage `useLaunchExplorer`, discover jump-in).
 * The primary CTA starts the download directly on Windows and macOS
 * (`/download_success`) and lands on `/download` everywhere else, carrying the
 * deep-link (first-launch position/realm) plus the tracking params (campaign
 * utm_* + anon_user_id) so attribution and the destination survive the hop and
 * the funnel join stays intact. `deepLinkParams` come from `buildDeepLinkOptions` (default-filtered).
 *
 * `enabled` defers the total-downloads fetch until the modal is actually shown —
 * a caller that mounts the modal permanently but opens it on demand (discover
 * jump-in) passes its open state so the fetch stays off the idle route.
 *
 * `source` is added to the modal's click events (see `useModalDownloadCta`). Pass a
 * stable reference, it is a hook dependency.
 */
function useDownloadModalProps(
  deepLinkParams: { position?: string; realm?: string },
  enabled = true,
  source?: Record<string, unknown>
): DownloadModalProps {
  const anonUserId = useAnonUserId()
  const totalDownloads = useTotalDownloads(enabled)
  const downloadOs = detectDownloadOS()

  const downloadUrlParams = buildDownloadTrackingParams(anonUserId, deepLinkParams)
  // Prefer the env `DOWNLOAD_URL` (relative on dev/zone → resolved against the
  // current origin by `buildTrackedDownloadUrl`, so the download stays on the
  // zone origin and keeps its identity) and fall back to the platform constant.
  const downloadBase = getEnv('DOWNLOAD_URL') ?? (downloadOs === 'apple' ? DOWNLOAD_URLS.apple : DOWNLOAD_URLS.windows)
  const { downloadUrl, onDownloadClick, onEpicClick } = useModalDownloadCta(downloadBase, downloadUrlParams, source)

  return {
    os: downloadOs,
    downloadUrl,
    onDownloadClick,
    onEpicClick,
    epicUrl: DOWNLOAD_URLS.epic,
    googlePlayUrl: DOWNLOAD_URLS.googlePlay,
    appStoreUrl: DOWNLOAD_URLS.appStore,
    i18n: { totalDownloads: `Total Downloads: ${totalDownloads}` }
  }
}

export { useDownloadModalProps }
export type { DownloadModalProps }
