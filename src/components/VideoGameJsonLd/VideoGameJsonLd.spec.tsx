import { render } from '@testing-library/react'
import { SCRIPT_ID, VIDEO_GAME_JSON_LD, VideoGameJsonLd } from './VideoGameJsonLd'

describe('VideoGameJsonLd', () => {
  describe('when it is mounted', () => {
    beforeEach(() => {
      render(<VideoGameJsonLd />)
    })

    it('should add one JSON-LD script listing the supported platforms', () => {
      const scripts = document.head.querySelectorAll(`script#${SCRIPT_ID}[type="application/ld+json"]`)
      expect(scripts).toHaveLength(1)
      expect(JSON.parse(scripts[0].textContent ?? '')).toEqual(VIDEO_GAME_JSON_LD)
      expect(VIDEO_GAME_JSON_LD.gamePlatform).toEqual(['Windows', 'macOS', 'iOS', 'Android', 'Epic Games Store'])
    })
  })

  describe('when it is unmounted', () => {
    beforeEach(() => {
      render(<VideoGameJsonLd />).unmount()
    })

    it('should remove the script', () => {
      expect(document.getElementById(SCRIPT_ID)).toBeNull()
    })
  })
})
