import { BLOCKS } from '@contentful/rich-text-types'
import { cmsClient, getCmsBaseUrl } from '../../services/cmsClient'
import type { BlogAuthor, BlogCategory, BlogPost, ContentfulAsset, PaginatedBlogPosts } from '../../shared/blog/types/blog.domain'
// NOTE: store is imported here only for getPostFromStore (normalized-cache read optimization).
// Dispatches use onQueryStarted so transformResponse stays a pure data transformer.
import { store } from '../../shells/store'
import { getEntrySlug, resolveAssetLink, resolveAuthorLink, resolveCategoryLink } from './cms.helpers'
import { mapBlogAuthor, mapBlogCategory, mapBlogPost, mapContentfulAsset } from './cms.mappers'
import { postsUpserted } from './cms.slice'
import type {
  GetBlogAuthorBySlugParams,
  GetBlogAuthorParams,
  GetBlogCategoryBySlugParams,
  GetBlogPostBySlugParams,
  GetBlogPostParams,
  GetBlogPostPreviewParams,
  GetBlogPostsParams,
  SlugFields
} from './cms.blog.types'
import type { CMSEntry, CMSListResponse } from './cms.types'

// A Contentful environment id is a single path segment: letters, digits, dot, dash, underscore,
// never starting with a dot. Rejecting separators and leading dots stops a crafted `contentful_env`
// (read from the preview link) from using `../` to redirect the request to another Contentful space.
const CONTENTFUL_ENVIRONMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const isValidContentfulEnvironmentId = (env: string): boolean => CONTENTFUL_ENVIRONMENT_ID_PATTERN.test(env)

// Helper to check if a post is already in the normalized store
const getPostFromStore = (postId: string): BlogPost | undefined => {
  const state = store.getState()
  return state.blog.entities[postId]
}

// Helper to resolve all references (category, author, image) in a CMS entry
const resolveEntryReferences = async (entry: CMSEntry): Promise<CMSEntry> => {
  const resolvedEntry = { ...entry, fields: { ...entry.fields } }

  // Resolve all references in parallel for better performance
  const [category, author, image] = await Promise.all([
    resolvedEntry.fields.category ? resolveCategoryLink(resolvedEntry.fields.category) : undefined,
    resolvedEntry.fields.author ? resolveAuthorLink(resolvedEntry.fields.author) : undefined,
    resolvedEntry.fields.image ? resolveAssetLink(resolvedEntry.fields.image) : undefined
  ])

  if (category) resolvedEntry.fields.category = category
  if (author) resolvedEntry.fields.author = author
  if (image) resolvedEntry.fields.image = image

  return resolvedEntry
}

// Helper to resolve only image references (for categories/authors that don't have nested refs)
const resolveImageOnly = async (entry: CMSEntry): Promise<CMSEntry> => {
  const resolvedEntry = { ...entry, fields: { ...entry.fields } }

  if (resolvedEntry.fields.image) {
    resolvedEntry.fields.image = await resolveAssetLink(resolvedEntry.fields.image)
  }

  return resolvedEntry
}

const normalizeCmsError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'object' && error !== null && 'error' in error) {
    const msg = (error as { error?: unknown }).error
    if (typeof msg === 'string') {
      return msg
    }
  }
  return 'Unknown error'
}

interface DocumentNode {
  nodeType: string
  data?: { target?: { sys?: { id?: string } } }
  content?: DocumentNode[]
}

// Extract all embedded asset IDs from a rich text document
const extractEmbeddedAssetIds = (node: DocumentNode): string[] => {
  const ids: string[] = []

  if (node.nodeType === BLOCKS.EMBEDDED_ASSET && node.data?.target?.sys?.id) {
    ids.push(node.data.target.sys.id)
  }

  if (node.content) {
    for (const child of node.content) {
      ids.push(...extractEmbeddedAssetIds(child))
    }
  }

  return ids
}

// Resolve body assets and return a map of id -> ContentfulAsset
const resolveBodyAssets = async (body: DocumentNode): Promise<Record<string, ContentfulAsset>> => {
  const assetIds = extractEmbeddedAssetIds(body)
  const uniqueIds = [...new Set(assetIds)]

  if (uniqueIds.length === 0) {
    return {}
  }

  const resolvedAssets = await Promise.all(
    uniqueIds.map(async id => {
      const resolved = await resolveAssetLink({ sys: { type: 'Link', linkType: 'Asset', id } })
      const asset = mapContentfulAsset(resolved as CMSEntry)
      return { id, asset }
    })
  )

  const assetsMap: Record<string, ContentfulAsset> = {}
  for (const { id, asset } of resolvedAssets) {
    if (asset) {
      assetsMap[id] = asset
    }
  }

  return assetsMap
}

const blogEndpoints = cmsClient.injectEndpoints({
  endpoints: build => ({
    getBlogPosts: build.query<PaginatedBlogPosts, GetBlogPostsParams>({
      serializeQueryArgs: ({ queryArgs }) => {
        // Cache by category/author only - pagination is handled via merge
        return `posts-${queryArgs.category || 'all'}-${queryArgs.author || 'all'}`
      },
      merge: (currentCache, newItems, { arg }) => {
        // For skip=0, only replace if cache is empty or we're explicitly refreshing
        if (arg.skip === 0) {
          // If we have more posts in cache than what came back, keep the accumulated cache
          if (currentCache.posts.length > newItems.posts.length) {
            return currentCache
          }
          return newItems
        }

        // Merge new posts, avoiding duplicates
        const existingIds = new Set(currentCache.posts.map(p => p.id))
        const newPosts = newItems.posts.filter(p => !existingIds.has(p.id))

        return {
          posts: [...currentCache.posts, ...newPosts],
          total: newItems.total,
          hasMore: newItems.hasMore,
          nextCmsSkip: newItems.nextCmsSkip // Always use the latest CMS skip
        }
      },
      forceRefetch: ({ currentArg, previousArg }) => {
        // Only refetch if skip changed AND we're requesting more data
        if (!previousArg) return true
        return currentArg?.skip !== previousArg?.skip && (currentArg?.skip ?? 0) > (previousArg?.skip ?? 0)
      },
      query: ({ category, author, limit = 20, skip = 0 }) => ({
        url: getCmsBaseUrl() + '/blog/posts',
        params: { category, author, limit, skip }
      }),
      transformResponse: async (listResponse: CMSListResponse, _meta, { skip = 0 }) => {
        try {
          const totalAvailable = listResponse.total

          // Map each entry, using cached posts from normalized store when available
          const batchPosts = await Promise.all(
            listResponse.items.map(async item => {
              const postId = item.sys?.id
              if (postId) {
                // Check if post already exists in normalized store
                const cachedPost = getPostFromStore(postId)
                if (cachedPost) {
                  return cachedPost
                }
              }

              // Post not in store, resolve references and map
              try {
                const resolvedEntry = await resolveEntryReferences(item)
                return mapBlogPost(resolvedEntry)
              } catch {
                return null
              }
            })
          )

          const validPosts = batchPosts.filter((post): post is BlogPost => post !== null)

          // Backend handles category/author filtering — total reflects the filtered set
          const nextCmsSkip = skip + listResponse.items.length
          const hasMore = listResponse.items.length === 0 ? false : nextCmsSkip < totalAvailable

          return {
            posts: validPosts,
            total: totalAvailable,
            hasMore,
            nextCmsSkip
          }
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          // Upsert fetched posts into the normalized entity store
          if (data.posts.length > 0) {
            dispatch(postsUpserted(data.posts))
          }
        } catch {
          // query failed — nothing to upsert
        }
      },
      keepUnusedDataFor: 60,
      providesTags: result =>
        result
          ? [
              ...result.posts.map(({ id }) => ({
                type: 'BlogPosts' as const,
                id
              })),
              { type: 'BlogPosts', id: 'LIST' }
            ]
          : [{ type: 'BlogPosts', id: 'LIST' }]
    }),

    getBlogPost: build.query<BlogPost, GetBlogPostParams>({
      query: ({ id }) => ({ url: getCmsBaseUrl() + `/entries/${id}` }),
      transformResponse: async (response: CMSEntry, _meta, { id }) => {
        try {
          // Check if post already exists in normalized store (with body assets)
          const cachedPost = getPostFromStore(id)
          if (cachedPost && cachedPost.bodyAssets && Object.keys(cachedPost.bodyAssets).length > 0) {
            return cachedPost
          }

          const resolvedEntry = await resolveEntryReferences(response)
          const post = mapBlogPost(resolvedEntry)

          if (!post) {
            throw {
              status: 'CUSTOM_ERROR',
              error: 'Failed to map blog post: missing required fields'
            }
          }

          // Resolve embedded assets in the body
          if (post.body) {
            post.bodyAssets = await resolveBodyAssets(post.body as unknown as DocumentNode)
          }

          return post
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          dispatch(postsUpserted([data]))
        } catch {
          // query failed — nothing to upsert
        }
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'BlogPost', id: arg.id }] : [])
    }),

    getBlogCategories: build.query<BlogCategory[], void>({
      query: () => ({ url: getCmsBaseUrl() + '/blog/categories' }),
      transformResponse: async (listResponse: CMSListResponse) => {
        try {
          // Categories only have image references, resolve them in parallel
          const resolvedEntries = await Promise.all(listResponse.items.map(item => resolveImageOnly(item)))
          return resolvedEntries.map(entry => mapBlogCategory(entry)).filter((cat): cat is BlogCategory => cat !== null)
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      providesTags: ['Categories']
    }),

    getBlogCategoryBySlug: build.query<BlogCategory, GetBlogCategoryBySlugParams>({
      query: () => ({ url: getCmsBaseUrl() + '/blog/categories' }),
      transformResponse: async (listResponse: CMSListResponse, _meta, { slug }) => {
        try {
          const categoryEntry = listResponse.items.find(item => {
            const fields = item.fields as unknown as SlugFields
            return getEntrySlug(fields, item.sys.id) === slug
          })

          if (!categoryEntry) {
            throw {
              status: 'CUSTOM_ERROR',
              error: `Category with slug "${slug}" not found`
            }
          }

          // The API response already includes all fields, just resolve the image
          const resolvedEntry = await resolveImageOnly(categoryEntry)
          const category = mapBlogCategory(resolvedEntry)

          if (!category) {
            throw {
              status: 'CUSTOM_ERROR',
              error: 'Failed to map category: missing required fields'
            }
          }

          return category
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'Categories', id: arg.slug }] : [])
    }),

    getBlogPostBySlug: build.query<BlogPost, GetBlogPostBySlugParams>({
      query: ({ postSlug }) => ({
        url: getCmsBaseUrl() + '/blog/posts',
        params: { slug: postSlug }
      }),
      transformResponse: async (listResponse: CMSListResponse, _meta, { postSlug }) => {
        try {
          // Find the post with matching slug in the response
          const postEntry = listResponse.items.find(item => item.fields.id === postSlug)

          if (!postEntry) {
            throw {
              status: 'CUSTOM_ERROR',
              error: `Post with slug "${postSlug}" not found`
            }
          }

          const postId = postEntry.sys?.id

          // Check if post already exists in normalized store (with body assets)
          if (postId) {
            const cachedPost = getPostFromStore(postId)
            if (cachedPost && cachedPost.bodyAssets && Object.keys(cachedPost.bodyAssets).length > 0) {
              return cachedPost
            }
          }

          // Resolve references and map
          const resolvedEntry = await resolveEntryReferences(postEntry)
          const post = mapBlogPost(resolvedEntry)

          if (!post) {
            throw {
              status: 'CUSTOM_ERROR',
              error: 'Failed to map post: missing required fields'
            }
          }

          // Resolve embedded assets in the body
          if (post.body) {
            post.bodyAssets = await resolveBodyAssets(post.body as unknown as DocumentNode)
          }

          return post
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          dispatch(postsUpserted([data]))
        } catch {
          // query failed — nothing to upsert
        }
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'BlogPost', id: `${arg.categorySlug}/${arg.postSlug}` }] : [])
    }),

    getBlogAuthors: build.query<BlogAuthor[], void>({
      query: () => ({ url: getCmsBaseUrl() + '/blog/authors' }),
      transformResponse: async (listResponse: CMSListResponse) => {
        try {
          // Authors only have image references, resolve them in parallel
          const resolvedEntries = await Promise.all(listResponse.items.map(item => resolveImageOnly(item)))
          return resolvedEntries.map(entry => mapBlogAuthor(entry)).filter((auth): auth is BlogAuthor => auth !== null)
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: error instanceof Error ? error.message : 'Unknown error'
          }
        }
      },
      providesTags: ['Authors']
    }),

    getBlogAuthor: build.query<BlogAuthor, GetBlogAuthorParams>({
      query: ({ id }) => ({ url: getCmsBaseUrl() + `/entries/${id}` }),
      transformResponse: (response: CMSEntry) => {
        const author = mapBlogAuthor(response)

        if (!author) {
          throw {
            status: 'CUSTOM_ERROR',
            error: 'Failed to map author: missing required fields'
          }
        }

        return author
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'Authors', id: arg.id }] : [])
    }),

    getBlogAuthorBySlug: build.query<BlogAuthor, GetBlogAuthorBySlugParams>({
      query: () => ({ url: getCmsBaseUrl() + '/blog/authors' }),
      transformResponse: async (listResponse: CMSListResponse, _meta, { slug }) => {
        try {
          const authorEntry = listResponse.items.find(item => {
            const fields = item.fields as unknown as SlugFields
            return getEntrySlug(fields, item.sys.id) === slug
          })

          if (!authorEntry) {
            throw {
              status: 'CUSTOM_ERROR',
              error: `Author with slug "${slug}" not found`
            }
          }

          // The API response already includes all fields, just resolve the image
          const resolvedEntry = await resolveImageOnly(authorEntry)
          const author = mapBlogAuthor(resolvedEntry)

          if (!author) {
            throw {
              status: 'CUSTOM_ERROR',
              error: 'Failed to map author: missing required fields'
            }
          }

          return author
        } catch (error) {
          throw {
            status: 'CUSTOM_ERROR',
            error: normalizeCmsError(error)
          }
        }
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'Authors', id: arg.slug }] : [])
    }),

    getBlogPostPreview: build.query<BlogPost, GetBlogPostPreviewParams>({
      queryFn: async ({ id, env, token, previewBaseUrl, spaceId }) => {
        try {
          if (!isValidContentfulEnvironmentId(env)) {
            return { error: { status: 'CUSTOM_ERROR', error: 'Invalid preview environment' } as const }
          }

          const query = new URLSearchParams([
            ['content_type', 'blog_post'],
            ['fields.id', id],
            ['access_token', token]
          ])
          const previewUrl = `${previewBaseUrl}/spaces/${spaceId}/environments/${env}/entries?${query}`

          const response = await fetch(previewUrl)
          if (!response.ok) {
            return { error: { status: response.status, data: `Failed to fetch preview: ${response.statusText}` } as const }
          }

          const data = (await response.json()) as CMSListResponse
          if (!data.items || data.items.length === 0) {
            return { error: { status: 'CUSTOM_ERROR', error: `Preview post with id "${id}" not found` } as const }
          }

          const entry = data.items[0]
          const resolvedEntry = await resolveEntryReferences(entry)
          const post = mapBlogPost(resolvedEntry)

          if (!post) {
            return { error: { status: 'CUSTOM_ERROR', error: 'Failed to map preview post: missing required fields' } as const }
          }

          if (post.body) {
            post.bodyAssets = await resolveBodyAssets(post.body as unknown as DocumentNode)
          }

          return { data: post }
        } catch (error) {
          return { error: { status: 'CUSTOM_ERROR', error: normalizeCmsError(error) } as const }
        }
      },
      providesTags: (result, _error, arg) => (result ? [{ type: 'BlogPost', id: `preview-${arg.id}` }] : [])
    })
  }),
  overrideExisting: false
})

const {
  useGetBlogPostsQuery,
  useGetBlogPostQuery,
  useGetBlogCategoriesQuery,
  useGetBlogCategoryBySlugQuery,
  useGetBlogPostBySlugQuery,
  useGetBlogAuthorsQuery,
  useGetBlogAuthorQuery,
  useGetBlogAuthorBySlugQuery,
  useGetBlogPostPreviewQuery
} = blogEndpoints

export {
  blogEndpoints,
  isValidContentfulEnvironmentId,
  useGetBlogAuthorBySlugQuery,
  useGetBlogAuthorQuery,
  useGetBlogAuthorsQuery,
  useGetBlogCategoriesQuery,
  useGetBlogCategoryBySlugQuery,
  useGetBlogPostBySlugQuery,
  useGetBlogPostPreviewQuery,
  useGetBlogPostQuery,
  useGetBlogPostsQuery
}
