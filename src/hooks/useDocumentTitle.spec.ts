import { StrictMode, createElement } from 'react'
import { renderHook } from '@testing-library/react'
import { useDocumentTitle } from './useDocumentTitle'

describe('when setting a document title', () => {
  beforeEach(() => {
    document.title = 'Previous title'
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  it('should set the title and restore it on unmount', () => {
    const { unmount } = renderHook(() => useDocumentTitle('Page title'))

    expect(document.title).toBe('Page title')
    unmount()
    expect(document.title).toBe('Previous title')
  })

  it('should update the title and restore the original after title changes', () => {
    const { rerender, unmount } = renderHook(({ title }) => useDocumentTitle(title), {
      initialProps: { title: 'First title' }
    })

    rerender({ title: 'Second title' })
    expect(document.title).toBe('Second title')
    rerender({ title: 'Third title' })
    expect(document.title).toBe('Third title')
    unmount()
    expect(document.title).toBe('Previous title')
  })

  it('should restore the original title under StrictMode', () => {
    const { unmount } = renderHook(() => useDocumentTitle('Page title'), {
      wrapper: ({ children }) => createElement(StrictMode, null, children)
    })

    expect(document.title).toBe('Page title')
    unmount()
    expect(document.title).toBe('Previous title')
  })
})
