import { useCallback } from 'react'
import { detectDesktopInstallerOs } from '../modules/downloadConstants'
import { DownloadPlace, DownloadTarget, SegmentEvent } from '../modules/segment'
import { buildModalDownloadUrl } from '../modules/url'
import { useDownloadClick } from './useDownloadClick'

/** Sets the attributes the click payload reads, because ui2's DownloadModal does not forward `data-*` props to its buttons. */
function tagModalButton(button: HTMLElement, target: DownloadTarget): void {
  button.dataset.event = SegmentEvent.DOWNLOAD
  button.dataset.place = DownloadPlace.DOWNLOAD_MODAL
  button.dataset.downloadTarget = target
}

/**
 * Primary CTA of the "install first" DownloadModal. With a desktop installer for
 * this browser it starts the download directly: the click is tracked like any
 * hero download (Click with place + download_target + click_id correlation) and
 * the page navigates in the same tab, because ui2 opens the button with
 * `noopener` and a noopener tab starts with an empty sessionStorage, which would
 * drop the click_id `/download_success` joins on. Without an installer the CTA
 * keeps opening `fallbackBase` (the `/download` chooser, which tracks its own click).
 *
 * The Epic button only needs its click counted: it opens the store in a new tab and never
 * reaches `/download_success`, so it records no click_id correlation.
 *
 * `source` says what raised the modal (the CTA and the place it was for). `place` cannot: it is
 * always `download-modal` here.
 */
function useModalDownloadCta(fallbackBase: string, params: Record<string, string | undefined | null>, source?: Record<string, unknown>) {
  const trackDownloadClick = useDownloadClick()
  const trackEpicClick = useDownloadClick({ recordCorrelation: false })
  const installerOs = detectDesktopInstallerOs()
  const downloadUrl = buildModalDownloadUrl(installerOs, fallbackBase, params)

  const handleDirectDownloadClick = useCallback(
    // Optional only because ui2 types the prop as `() => void`; it wires it
    // straight to the button's onClick, so the click event is always passed.
    (event?: React.MouseEvent<HTMLElement>) => {
      if (!installerOs || !event || event.defaultPrevented) return
      tagModalButton(event.currentTarget, DownloadTarget.DESKTOP_INSTALLER)
      event.currentTarget.dataset.os = installerOs
      trackDownloadClick(event, source)
      // New-tab, new-window and download-link (Alt) clicks stay with the browser instead of
      // replacing the current page. They are still counted as a Click, but the tab they open
      // is noopener and starts without the click_id, so its download_* events do not join it.
      // Middle clicks fire auxclick, never this handler, so they are not counted at all.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
      event.preventDefault()
      window.location.assign(downloadUrl)
    },
    [installerOs, downloadUrl, trackDownloadClick, source]
  )

  const onEpicClick = useCallback(
    // Optional for the same reason as above.
    (event?: React.MouseEvent<HTMLElement>) => {
      if (!event) return
      tagModalButton(event.currentTarget, DownloadTarget.EPIC)
      trackEpicClick(event, source)
    },
    [trackEpicClick, source]
  )

  return { downloadUrl, onDownloadClick: installerOs ? handleDirectDownloadClick : undefined, onEpicClick }
}

export { useModalDownloadCta }
