import { renderHook } from '@testing-library/react'
import { detectDesktopInstallerOs } from '../modules/downloadConstants'
import { buildModalDownloadUrl } from '../modules/url'
import { OperativeSystem } from '../types/download.types'
import { useModalDownloadCta } from './useModalDownloadCta'

const mockTrackDownloadClick = jest.fn()
const mockTrackEpicClick = jest.fn()
// The Epic handler is the one that opts out of the click_id correlation.
jest.mock('./useDownloadClick', () => ({
  useDownloadClick: (options?: { recordCorrelation?: boolean }) =>
    options?.recordCorrelation === false ? mockTrackEpicClick : mockTrackDownloadClick
}))
jest.mock('../modules/downloadConstants', () => ({ detectDesktopInstallerOs: jest.fn() }))
jest.mock('../modules/url', () => ({ buildModalDownloadUrl: jest.fn() }))

const mockedDetectInstallerOs = detectDesktopInstallerOs as jest.MockedFunction<typeof detectDesktopInstallerOs>
const mockedBuildModalDownloadUrl = buildModalDownloadUrl as jest.MockedFunction<typeof buildModalDownloadUrl>

const DIRECT_URL = 'http://localhost/download_success?os=Windows&place=download-modal'

const clickOn = (
  button: HTMLAnchorElement,
  modifiers: Partial<Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'button'>> = {}
) =>
  ({
    currentTarget: button,
    preventDefault: jest.fn(),
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    button: 0,
    ...modifiers
  }) as unknown as React.MouseEvent<HTMLElement> & { preventDefault: jest.Mock }

describe('useModalDownloadCta', () => {
  let assignSpy: jest.Mock

  beforeEach(() => {
    assignSpy = jest.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign: assignSpy } })
    mockedBuildModalDownloadUrl.mockImplementation((os, base) => (os ? DIRECT_URL : base))
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  describe('when the browser has a desktop installer', () => {
    beforeEach(() => {
      mockedDetectInstallerOs.mockReturnValue(OperativeSystem.WINDOWS)
    })

    it('should build the direct download URL from the detected OS and the params', () => {
      const params = { anon_user_id: 'anon-1' }
      const { result } = renderHook(() => useModalDownloadCta('/download', params))

      expect(mockedBuildModalDownloadUrl).toHaveBeenCalledWith(OperativeSystem.WINDOWS, '/download', params)
      expect(result.current.downloadUrl).toBe(DIRECT_URL)
    })

    it('should track the click as a modal desktop download and navigate in the same tab', () => {
      const { result } = renderHook(() => useModalDownloadCta('/download', {}))
      const button = document.createElement('a')
      const event = clickOn(button)

      result.current.onDownloadClick?.(event)

      expect(button.dataset).toMatchObject({
        event: 'Download',
        place: 'download-modal',
        downloadTarget: 'desktop_installer',
        os: 'Windows'
      })
      expect(mockTrackDownloadClick).toHaveBeenCalledWith(event, undefined)
      expect(event.preventDefault).toHaveBeenCalled()
      expect(assignSpy).toHaveBeenCalledWith(DIRECT_URL)
    })

    it('should pass what raised the modal to the tracked click', () => {
      const source = { source_place: 'jump-in-modal', world_name: 'alice.dcl.eth' }
      const { result } = renderHook(() => useModalDownloadCta('/download', {}, source))
      const event = clickOn(document.createElement('a'))

      result.current.onDownloadClick?.(event)

      expect(mockTrackDownloadClick).toHaveBeenCalledWith(event, source)
    })

    describe.each([
      ['cmd', { metaKey: true }],
      ['ctrl', { ctrlKey: true }],
      ['shift', { shiftKey: true }],
      ['alt', { altKey: true }],
      ['non-primary button', { button: 1 }]
    ])('and the click is a %s click', (_name, modifiers) => {
      it('should count the click and leave the navigation to the browser', () => {
        const { result } = renderHook(() => useModalDownloadCta('/download', {}))
        const event = clickOn(document.createElement('a'), modifiers)

        result.current.onDownloadClick?.(event)

        expect(mockTrackDownloadClick).toHaveBeenCalledWith(event, undefined)
        expect(event.preventDefault).not.toHaveBeenCalled()
        expect(assignSpy).not.toHaveBeenCalled()
      })
    })

    describe('and the click was already handled', () => {
      it('should do nothing', () => {
        const { result } = renderHook(() => useModalDownloadCta('/download', {}))
        const event = clickOn(document.createElement('a'), { defaultPrevented: true })

        result.current.onDownloadClick?.(event)

        expect(mockTrackDownloadClick).not.toHaveBeenCalled()
        expect(assignSpy).not.toHaveBeenCalled()
      })
    })

    it('should do nothing when called without a click event', () => {
      const { result } = renderHook(() => useModalDownloadCta('/download', {}))

      result.current.onDownloadClick?.()

      expect(mockTrackDownloadClick).not.toHaveBeenCalled()
      expect(assignSpy).not.toHaveBeenCalled()
    })
  })

  describe.each([
    ['has', OperativeSystem.WINDOWS],
    ['does not have', null]
  ])('when the Epic button is clicked and the browser %s a desktop installer', (_name, installerOs) => {
    beforeEach(() => {
      mockedDetectInstallerOs.mockReturnValue(installerOs)
    })

    it('should track an Epic click with its source and leave the navigation to the link', () => {
      const source = { source_place: 'jump-in-modal' }
      const { result } = renderHook(() => useModalDownloadCta('/download', {}, source))
      const button = document.createElement('a')
      const event = clickOn(button)

      result.current.onEpicClick(event)

      expect(button.dataset).toMatchObject({ event: 'Download', place: 'download-modal', downloadTarget: 'epic' })
      expect(mockTrackEpicClick).toHaveBeenCalledWith(event, source)
      expect(mockTrackDownloadClick).not.toHaveBeenCalled()
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(assignSpy).not.toHaveBeenCalled()
    })

    it('should do nothing when called without a click event', () => {
      const { result } = renderHook(() => useModalDownloadCta('/download', {}))

      result.current.onEpicClick()

      expect(mockTrackEpicClick).not.toHaveBeenCalled()
    })
  })

  describe('when there is no desktop installer for the browser', () => {
    beforeEach(() => {
      mockedDetectInstallerOs.mockReturnValue(null)
    })

    it('should keep the fallback URL and leave the click to the modal link', () => {
      const { result } = renderHook(() => useModalDownloadCta('/download', {}))

      expect(result.current.downloadUrl).toBe('/download')
      expect(result.current.onDownloadClick).toBeUndefined()
    })
  })
})
