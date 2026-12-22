import { act, renderHook } from '@testing-library/react'
import { isAnalyticsOffForVisitor } from '../modules/analyticsSessionGate'
import { markDownloadCtaClicked } from '../modules/downloadPageExit'
import { attachMacArchHint } from '../modules/macArchHint'
import { SegmentEvent } from '../modules/segment'
import { generateUuid } from '../modules/segmentAnonymousId.helpers'
import { postSegmentEvent } from '../modules/segmentBeacon'
import { useDownloadClick } from './useDownloadClick'

let mockTrack: jest.Mock
let mockIsInitialized: boolean

jest.mock('@dcl/hooks', () => ({
  useAnalytics: () => ({ isInitialized: mockIsInitialized, track: mockTrack })
}))

jest.mock('../modules/segmentAnonymousId.helpers', () => ({
  generateUuid: jest.fn(() => '11111111-1111-4111-8111-111111111111')
}))

jest.mock('../modules/segmentBeacon', () => ({
  postSegmentEvent: jest.fn()
}))

jest.mock('../modules/analyticsSessionGate', () => ({
  isAnalyticsOffForVisitor: jest.fn()
}))

jest.mock('../modules/downloadPageExit', () => ({
  markDownloadCtaClicked: jest.fn()
}))

jest.mock('../modules/macArchHint', () => ({
  attachMacArchHint: jest.fn()
}))

const buildClickEvent = (attrs: Record<string, string>): React.MouseEvent<HTMLElement> => {
  const element = document.createElement('a')
  Object.entries(attrs).forEach(([name, value]) => {
    element.setAttribute(name, value)
  })
  return { currentTarget: element } as unknown as React.MouseEvent<HTMLElement>
}

describe('when tracking a download click', () => {
  beforeEach(() => {
    mockTrack = jest.fn()
    mockIsInitialized = true
    // `jest.resetAllMocks()` in the outer `afterEach` wipes the implementation
    // set at mock-creation time above, so `generateUuid` (consumed by
    // `recordDownloadClickCorrelation`) needs to be re-armed here too.
    ;(generateUuid as jest.Mock).mockReturnValue('11111111-1111-4111-8111-111111111111')
  })

  afterEach(() => {
    // Every handler invocation with the default options mints a correlation
    // entry; clear it so ordering between describes can't leak state.
    sessionStorage.removeItem('downloadFunnel:lastClick')
    jest.resetAllMocks()
  })

  describe('and Segment is initialized', () => {
    beforeEach(() => {
      mockIsInitialized = true
    })

    it('should track a Click event through analytics-next', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })

      expect(mockTrack).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ event: SegmentEvent.DOWNLOAD, place: 'Landing Hero', track_deferred: false })
      )
    })

    it('should not post a beacon', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })

      expect(postSegmentEvent).not.toHaveBeenCalled()
    })
  })

  describe('and Segment is cold', () => {
    beforeEach(() => {
      mockIsInitialized = false
    })

    it('should post an unload-safe Click beacon', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })

      expect(postSegmentEvent).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({
          event: SegmentEvent.DOWNLOAD,
          place: 'Landing Hero',
          track_deferred: true,
          track_called_at: expect.any(Number),
          track_delivered_at: expect.any(Number)
        })
      )
    })

    describe('and analytics stays off for the visitor, as on the exempt /download page', () => {
      beforeEach(() => {
        ;(isAnalyticsOffForVisitor as jest.Mock).mockReturnValue(true)
      })

      it('should still post the beacon, since a download click is a conversion', () => {
        const { result } = renderHook(() => useDownloadClick())

        act(() => {
          result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'download-page' }))
        })

        expect(postSegmentEvent).toHaveBeenCalledTimes(1)
      })
    })

    it('should not enqueue a normal analytics track call', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })

      expect(mockTrack).not.toHaveBeenCalled()
    })
  })

  describe('and the URL carries partner campaign params', () => {
    beforeEach(() => {
      mockIsInitialized = false
      window.history.pushState({}, '', '/download?utm_org=dcl&utm_source=shefi&utm_campaign=partner-launch')
    })

    afterEach(() => {
      window.history.pushState({}, '', '/')
    })

    it('should merge the campaign params into the beacon payload for partner attribution', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'download-page' }))
      })

      expect(postSegmentEvent).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ utm_org: 'dcl', utm_source: 'shefi', utm_campaign: 'partner-launch', place: 'download-page' })
      )
    })

    it('should merge the campaign params through the initialized analytics-next path too', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'download-page' }))
      })

      expect(mockTrack).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ utm_org: 'dcl', utm_source: 'shefi', utm_campaign: 'partner-launch' })
      )
    })

    it('should keep a camelCased data-* attribute distinct from the URL campaign param', () => {
      // `readDataAttributes` camelCases dashed names (`data-utm-source` →
      // `utmSource`), so a data-* UTM attribute never clobbers the snake_case
      // `utm_source` collected from the URL — both keys coexist in the payload.
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-utm-source': 'component-value' }))
      })

      expect((postSegmentEvent as jest.Mock).mock.calls[0][1]).toMatchObject({ utmSource: 'component-value', utm_source: 'shefi' })
    })
  })

  describe('and the CTA declares a download target', () => {
    beforeEach(() => {
      mockIsInitialized = false
    })

    it('should rename the camelCased downloadTarget to the snake_case download_target dimension (beacon path)', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-download-target': 'app_store', 'data-os': 'iOS' }))
      })

      const payload = (postSegmentEvent as jest.Mock).mock.calls[0][1]
      expect(payload).toMatchObject({ download_target: 'app_store', os: 'iOS' })
      expect(payload).not.toHaveProperty('downloadTarget')
    })

    it('should carry download_target through the initialized analytics-next path too', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-download-target': 'desktop_installer' }))
      })

      expect(mockTrack).toHaveBeenCalledWith(SegmentEvent.CLICK, expect.objectContaining({ download_target: 'desktop_installer' }))
    })
  })

  describe('and data-event repeats the Segment event name', () => {
    beforeEach(() => {
      mockIsInitialized = false
    })

    it('should strip the redundant payload key', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.CLICK, 'data-place': 'Landing Hero' }))
      })

      expect(postSegmentEvent).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({
          place: 'Landing Hero',
          track_deferred: true
        })
      )
      expect((postSegmentEvent as jest.Mock).mock.calls[0][1]).not.toHaveProperty('event')
    })
  })

  describe('and the download page exit diagnostic is fed', () => {
    it('should mark the CTA as clicked on a warm click', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick())
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })
      expect(markDownloadCtaClicked).toHaveBeenCalledTimes(1)
    })

    it('should mark the CTA as clicked on a cold click', () => {
      mockIsInitialized = false
      const { result } = renderHook(() => useDownloadClick())
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })
      expect(markDownloadCtaClicked).toHaveBeenCalledTimes(1)
    })
  })

  describe('and the click correlation is recorded', () => {
    afterEach(() => {
      sessionStorage.removeItem('downloadFunnel:lastClick')
    })

    it('should include click_id and clicked_at in the warm payload', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick())
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Landing Hero' }))
      })
      expect(mockTrack).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ click_id: expect.any(String), clicked_at: expect.any(Number) })
      )
    })

    it('should include click_id and clicked_at in the cold beacon payload', () => {
      mockIsInitialized = false
      const { result } = renderHook(() => useDownloadClick())
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD }))
      })
      expect(postSegmentEvent).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ click_id: expect.any(String), clicked_at: expect.any(Number) })
      )
    })

    it('should persist the same click_id it sent so /download_success can join it', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick())
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD }))
      })
      const sentPayload = mockTrack.mock.calls[0][1] as Record<string, unknown>
      const stored = JSON.parse(sessionStorage.getItem('downloadFunnel:lastClick')!)
      expect(stored.click_id).toBe(sentPayload.click_id)
    })
  })

  describe('and the CTA carries a download_target on a macOS visitor', () => {
    beforeEach(() => {
      mockIsInitialized = true
      ;(attachMacArchHint as jest.Mock).mockImplementation((payload: Record<string, unknown>) => {
        payload.mac_arch = 'apple_silicon'
      })
    })

    it('should attach mac_arch to the payload', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-download-target': 'desktop_installer', 'data-place': 'Landing Hero' }))
      })

      expect(mockTrack).toHaveBeenCalledWith(
        SegmentEvent.CLICK,
        expect.objectContaining({ download_target: 'desktop_installer', mac_arch: 'apple_silicon' })
      )
    })
  })

  describe('and the visitor is not on macOS', () => {
    beforeEach(() => {
      mockIsInitialized = true
      ;(attachMacArchHint as jest.Mock).mockImplementation(() => {})
    })

    it('should not include a mac_arch key in the payload', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-download-target': 'desktop_installer', 'data-place': 'Landing Hero' }))
      })

      expect(mockTrack.mock.calls[0][1]).not.toHaveProperty('mac_arch')
    })
  })

  describe('and the CTA has no download_target', () => {
    beforeEach(() => {
      mockIsInitialized = true
      ;(attachMacArchHint as jest.Mock).mockImplementation(() => {})
    })

    it('should not call attachMacArchHint at all', () => {
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-place': 'Landing Footer Link' }))
      })

      expect(attachMacArchHint).not.toHaveBeenCalled()
    })
  })

  describe('and the caller adds extra fields', () => {
    it.each([
      ['warm', true],
      ['cold', false]
    ])('should send them on a %s click without overriding the element attributes', (_name, isInitialized) => {
      mockIsInitialized = isInitialized
      const { result } = renderHook(() => useDownloadClick())

      act(() => {
        result.current(buildClickEvent({ 'data-place': 'download-modal' }), { source_place: 'jump-in-modal', place: 'ignored' })
      })

      const transport = isInitialized ? mockTrack : (postSegmentEvent as jest.Mock)
      expect(transport.mock.calls[0][1]).toMatchObject({ place: 'download-modal', source_place: 'jump-in-modal' })
    })
  })

  describe('and the caller opts out of click correlation', () => {
    afterEach(() => {
      sessionStorage.removeItem('downloadFunnel:lastClick')
    })

    it('should not mint a click_id nor persist correlation state', () => {
      mockIsInitialized = true
      const { result } = renderHook(() => useDownloadClick({ recordCorrelation: false }))
      act(() => {
        result.current(buildClickEvent({ 'data-event': SegmentEvent.DOWNLOAD, 'data-place': 'Creators Hero' }))
      })

      const payload = mockTrack.mock.calls[0][1] as Record<string, unknown>
      expect(payload).not.toHaveProperty('click_id')
      expect(payload).not.toHaveProperty('clicked_at')
      expect(sessionStorage.getItem('downloadFunnel:lastClick')).toBeNull()
    })
  })
})
