import { ReportForm } from '../../components/Report/ReportForm'
import { useFormatMessage } from '../../hooks/adapters/useFormatMessage'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'

function ReportPage() {
  const formatMessage = useFormatMessage()

  useDocumentTitle(formatMessage('page.report.title'))

  return <ReportForm />
}

export { ReportPage }
