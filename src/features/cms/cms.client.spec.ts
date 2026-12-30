/**
 * @jest-environment node
 */
import { configureStore } from '@reduxjs/toolkit'
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import { cmsClient } from '../../services/cmsClient'
import { blogEndpoints, isValidContentfulEnvironmentId } from './cms.client'

// `services/cmsClient.ts` uses `import.meta.env.DEV`, which ts-jest can't parse in CJS mode.
// Swap it for a minimal stand-in so the spec exercises the real injectEndpoints flow.
jest.mock('../../services/cmsClient', () => {
  const mockCmsClient = createApi({
    reducerPath: 'cmsClient',
    baseQuery: fetchBaseQuery({ baseUrl: '' }),
    tagTypes: ['BlogPosts', 'BlogPost', 'Categories', 'Authors', 'SearchResults'],
    endpoints: () => ({})
  })
  return {
    cmsClient: mockCmsClient,
    cmsBaseUrl: 'https://cms.test',
    getCmsBaseUrl: () => 'https://cms.test'
  }
})

// The client reads the normalized store at module scope; it is never dispatched to in the preview flow.
jest.mock('../../shells/store', () => ({
  store: { getState: () => ({ blog: { entities: {} } }) }
}))

function createTestStore() {
  return configureStore({
    reducer: { [cmsClient.reducerPath]: cmsClient.reducer },
    middleware: getDefaultMiddleware => getDefaultMiddleware().concat(cmsClient.middleware)
  })
}

const PREVIEW_BASE_URL = 'https://preview.contentful.com'
const OUR_SPACE_ID = 'ea2ybdmmn1kv'

const previewArgs = (env: string) => ({
  id: 'draft-post',
  env,
  token: 'preview-token',
  previewBaseUrl: PREVIEW_BASE_URL,
  spaceId: OUR_SPACE_ID
})

describe('isValidContentfulEnvironmentId', () => {
  describe('when the id is a plain environment segment', () => {
    it.each(['master', 'staging-2', 'dev_env', 'master.staging', `a${'b'.repeat(63)}`])('should accept %s', env => {
      expect(isValidContentfulEnvironmentId(env)).toBe(true)
    })
  })

  describe('when the id exceeds the 64 character segment limit', () => {
    it('should reject it', () => {
      expect(isValidContentfulEnvironmentId(`a${'b'.repeat(64)}`)).toBe(false)
    })
  })

  describe('when the id could climb out of the space', () => {
    it.each([
      '../../../spaces/mhzb9ku6c5qb/environments/master',
      '..',
      '.',
      'master/../other',
      'a\\b',
      '%2e%2e/%2e%2e',
      '.\t./.\t.',
      '.%0a.',
      '',
      ' master',
      '.master'
    ])('should reject %j', env => {
      expect(isValidContentfulEnvironmentId(env)).toBe(false)
    })
  })
})

describe('getBlogPostPreview', () => {
  const mockFetch = jest.fn()
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = mockFetch as typeof global.fetch
  })

  afterEach(() => {
    jest.resetAllMocks()
    global.fetch = originalFetch
  })

  const jsonResponse = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

  describe('when contentful_env would redirect the request to another space', () => {
    it.each(['../../../spaces/mhzb9ku6c5qb/environments/master', '..', 'a\\b', '%2e%2e/%2e%2e', '.\t./.\t.'])(
      'should reject %j without any network request',
      async env => {
        const store = createTestStore()
        const result = await store.dispatch(blogEndpoints.endpoints.getBlogPostPreview.initiate(previewArgs(env)))

        expect(result.error).toBeDefined()
        expect(mockFetch).not.toHaveBeenCalled()
      }
    )
  })

  describe('when contentful_env is a plain environment id', () => {
    beforeEach(() => {
      mockFetch.mockResolvedValue(jsonResponse({ items: [] }))
    })

    it('should fetch the entry from our own space and environment', async () => {
      const store = createTestStore()
      await store.dispatch(blogEndpoints.endpoints.getBlogPostPreview.initiate(previewArgs('master')))

      expect(mockFetch).toHaveBeenCalledTimes(1)
      const fetched = mockFetch.mock.calls[0][0] as string
      const url = new URL(fetched)
      expect(url.origin + url.pathname).toBe(`${PREVIEW_BASE_URL}/spaces/${OUR_SPACE_ID}/environments/master/entries`)
      expect(url.searchParams.get('content_type')).toBe('blog_post')
      expect(url.searchParams.get('fields.id')).toBe('draft-post')
      expect(url.searchParams.get('access_token')).toBe('preview-token')
    })

    it('should encode an id that carries extra query characters instead of injecting params', async () => {
      const store = createTestStore()
      await store.dispatch(blogEndpoints.endpoints.getBlogPostPreview.initiate({ ...previewArgs('master'), id: 'x&access_token=evil' }))

      const url = new URL(mockFetch.mock.calls[0][0] as string)
      expect(url.searchParams.get('fields.id')).toBe('x&access_token=evil')
      expect(url.searchParams.getAll('fields.id')).toEqual(['x&access_token=evil'])
      expect(url.searchParams.getAll('access_token')).toEqual(['preview-token'])
    })

    it('should keep a token with reserved characters as a single query value', async () => {
      const token = 'a&b=c#d token'
      const store = createTestStore()
      await store.dispatch(blogEndpoints.endpoints.getBlogPostPreview.initiate({ ...previewArgs('master'), token }))

      const url = new URL(mockFetch.mock.calls[0][0] as string)
      expect(url.searchParams.getAll('access_token')).toEqual([token])
      expect(url.searchParams.getAll('content_type')).toEqual(['blog_post'])
    })
  })
})
