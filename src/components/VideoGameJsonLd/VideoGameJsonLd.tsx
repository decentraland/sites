import { memo, useEffect } from 'react'

const SCRIPT_ID = 'video-game-json-ld'

/* eslint-disable @typescript-eslint/naming-convention -- schema.org keywords such as @context and @type are fixed by the spec */
const VIDEO_GAME_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'VideoGame',
  name: 'Decentraland',
  url: 'https://decentraland.org/',
  description: 'A free social gaming platform for adults. Play games and hang out with people online. No VR headset needed.',
  applicationCategory: 'Game',
  gamePlatform: ['Windows', 'macOS', 'iOS', 'Android', 'Epic Games Store'],
  operatingSystem: 'Windows, macOS, iOS, Android',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }
}
/* eslint-enable @typescript-eslint/naming-convention */

// Structured data listing the platforms Decentraland runs on. Rendered by the SPA, so it reaches
// crawlers that execute JavaScript; the page itself sets no other head state.
const VideoGameJsonLd = memo(() => {
  useEffect(() => {
    const script = document.createElement('script')
    script.id = SCRIPT_ID
    script.type = 'application/ld+json'
    script.textContent = JSON.stringify(VIDEO_GAME_JSON_LD)
    document.head.appendChild(script)
    return () => {
      script.remove()
    }
  }, [])

  return null
})

VideoGameJsonLd.displayName = 'VideoGameJsonLd'

export { SCRIPT_ID, VIDEO_GAME_JSON_LD, VideoGameJsonLd }
