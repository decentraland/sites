import { render } from '@testing-library/react'
import { useFormatMessage } from '../../hooks/adapters/useFormatMessage'
import { ReportPage } from './index'

jest.mock('../../components/Report/ReportForm', () => ({ ReportForm: () => null }))
jest.mock('../../hooks/adapters/useFormatMessage')

describe('when viewing the report page', () => {
  beforeEach(() => {
    document.title = 'Previous title'
    jest.mocked(useFormatMessage).mockReturnValue(() => 'Report')
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  it('should set the translated title and restore the previous title on leaving', () => {
    const { unmount } = render(<ReportPage />)

    expect(document.title).toBe('Report')
    unmount()
    expect(document.title).toBe('Previous title')
  })

  it('should update the title when the locale changes and restore the previous title on leaving', () => {
    const { rerender, unmount } = render(<ReportPage />)

    jest.mocked(useFormatMessage).mockReturnValue(() => 'Denunciar')
    rerender(<ReportPage />)
    expect(document.title).toBe('Denunciar')
    unmount()
    expect(document.title).toBe('Previous title')
  })
})
