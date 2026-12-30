/**
 * @jest-environment jsdom
 */
import { Fragment } from 'react'
import type { ReactElement } from 'react'
import { INLINES } from '@contentful/rich-text-types'
import type { Inline, Text } from '@contentful/rich-text-types'
import { renderHyperlink } from './RichText.renderers'

jest.mock('../../../config/env', () => ({ getEnv: () => '' }))

// Replace the styled components with plain host tags so the suite never imports decentraland-ui2
// (ESM). The branch under test is inspected through the returned element's type and props, so a
// passthrough tag preserves everything the assertions read.
jest.mock('./RichText.styled', () => ({
  EmbeddedImage: 'img',
  Hyperlink: 'a',
  InstagramEmbed: 'iframe',
  InternalLink: 'a',
  LinkedInEmbed: 'iframe',
  TwitterContainer: 'div',
  YouTubeEmbed: 'iframe'
}))

const textNode = (value: string): Text => ({ nodeType: 'text', value, marks: [], data: {} })

// A rich-text hyperlink node whose visible text is the URL itself (the author-paste-embed pattern
// that triggers the embed branches).
const selfLinkingHyperlink = (uri: string): Inline => ({
  nodeType: INLINES.HYPERLINK,
  data: { uri },
  content: [textNode(uri)]
})

describe('renderHyperlink', () => {
  describe('when a self-linking LinkedIn URL carries a javascript: payload', () => {
    const uri = 'javascript://www.linkedin.com/%0aalert(document.domain)'

    it('should not render an embed iframe for it', () => {
      const element = renderHyperlink(selfLinkingHyperlink(uri)) as ReactElement
      expect(element.type).toBe(Fragment)
      expect((element.props as { children: string }).children).toBe(uri)
    })
  })

  describe('when a self-linking LinkedIn URL uses plain http', () => {
    const uri = 'http://www.linkedin.com/posts/example'

    it('should degrade to a normal link, not an iframe', () => {
      const element = renderHyperlink(selfLinkingHyperlink(uri)) as ReactElement
      const props = element.props as { title?: string; href?: string; target?: string }
      expect(element.type).toBe('a')
      expect(props.title).toBeUndefined()
      expect(props.href).toBe(uri)
      expect(props.target).toBe('_blank')
    })
  })

  describe('when a self-linking LinkedIn URL uses https', () => {
    // Uppercase host so the raw URI differs from the normalized href: this fails if the embed passes
    // the raw `uri` instead of `parsedUri.href`.
    const uri = 'https://WWW.LinkedIn.com/posts/example-activity-123'
    const normalizedHref = new URL(uri).href

    it('should render the embed iframe with the parsed https href', () => {
      const element = renderHyperlink(selfLinkingHyperlink(uri)) as ReactElement
      const props = element.props as { title?: string; src?: string }
      expect(element.type).toBe('iframe')
      expect(props.title).toBe('Embedded Linkedin Post')
      expect(props.src).toBe(normalizedHref)
      expect(props.src).not.toBe(uri)
    })
  })
})
