import { render } from '@testing-library/react'
import { CREDITS_TERMS_TITLE, CreditsTerms } from './CreditsTerms'

jest.mock('../../components/LegalPage', () => ({
  LegalPageLayout: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  BulletList: ({ children }: { children?: React.ReactNode }) => <ol>{children}</ol>,
  Paragraph: ({ children }: { children?: React.ReactNode }) => <p>{children}</p>,
  Section: ({ children }: { children?: React.ReactNode }) => <section>{children}</section>,
  SectionTitle: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>
}))

describe('CreditsTerms', () => {
  beforeEach(() => {
    document.title = 'Decentraland'
  })

  describe('when the page is open', () => {
    beforeEach(() => {
      render(<CreditsTerms />)
    })

    it('should title the browser tab Credits Terms | Decentraland', () => {
      expect(document.title).toBe(CREDITS_TERMS_TITLE)
      expect(CREDITS_TERMS_TITLE).toBe('Credits Terms | Decentraland')
    })
  })

  describe('when the page is left', () => {
    beforeEach(() => {
      render(<CreditsTerms />).unmount()
    })

    it('should restore the previous tab title', () => {
      expect(document.title).toBe('Decentraland')
    })
  })
})
