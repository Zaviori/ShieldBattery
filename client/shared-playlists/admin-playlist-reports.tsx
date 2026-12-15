import { useEffect, useState } from 'react'
import styled from 'styled-components'
import { Link } from 'wouter'
import {
  SharedPlaylistErrorCode,
  SharedPlaylistReportJson,
  SharedPlaylistReportResolution,
} from '../../common/shared-playlists'
import { RelativeTime } from '../i18n/date-formats'
import { OutlinedButton, TextButton } from '../material/button'
import { describeFetchError, isFetchError } from '../network/fetch-errors'
import { LoadingDotsArea } from '../progress/dots'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { ContainerLevel, containerStyles } from '../styles/colors'
import { bodyLarge, bodyMedium, titleLarge, titleMedium } from '../styles/typography'
import { ConnectedUsername } from '../users/connected-username'
import { adminListPlaylistReports, adminResolvePlaylistReport } from './action-creators'
import { getSharedPlaylistHref } from './shared-playlist-urls'

const Content = styled.div`
  max-width: 960px;
  margin: 0 16px;
  padding: 16px 0;

  display: flex;
  flex-direction: column;
  gap: 16px;
`

const HeadlineRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
`

const Headline = styled.div`
  ${titleLarge};
`

const Message = styled.div`
  ${bodyLarge};
  color: var(--theme-on-surface-variant);
`

const ErrorText = styled.div`
  ${bodyLarge};
  color: var(--theme-error);
`

const ReportCard = styled.div`
  ${containerStyles(ContainerLevel.Low)};
  padding: 16px;
  border-radius: 8px;

  display: flex;
  align-items: center;
  gap: 16px;
`

const ReportText = styled.div`
  ${bodyMedium};
  flex-grow: 1;
  min-width: 0;
  overflow-wrap: anywhere;
`

const ReportedName = styled.div`
  ${titleMedium};
`

const Secondary = styled.div`
  color: var(--theme-on-surface-variant);
`

const Details = styled.div`
  margin-top: 8px;
  white-space: pre-wrap;
`

/** Lists the shared playlists whose names were reported, to remove them or dismiss the report. */
export function AdminPlaylistReports() {
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const [reports, setReports] = useState<SharedPlaylistReportJson[]>()
  const [error, setError] = useState<Error>()
  const [resolvingId, setResolvingId] = useState<string>()
  // Changed to load the reports again.
  const [refreshToken, setRefreshToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    dispatch(
      adminListPlaylistReports({
        signal: controller.signal,
        onSuccess: result => {
          setReports(result.reports)
          setError(undefined)
        },
        onError: setError,
      }),
    )
    return () => controller.abort()
  }, [dispatch, refreshToken])

  const onResolve = (reportId: string, resolution: SharedPlaylistReportResolution) => {
    setResolvingId(reportId)
    dispatch(
      adminResolvePlaylistReport(
        reportId,
        { resolution },
        {
          onSuccess: () => {
            setResolvingId(undefined)
            setRefreshToken(v => v + 1)
          },
          onError: err => {
            setResolvingId(undefined)
            if (isFetchError(err) && err.code === SharedPlaylistErrorCode.ReportNotFound) {
              snackbarController.showSnackbar('This report was already resolved.')
              setRefreshToken(v => v + 1)
            } else {
              snackbarController.showSnackbar(`Error resolving report: ${describeFetchError(err)}`)
            }
          },
        },
      ),
    )
  }

  return (
    <Content>
      <HeadlineRow>
        <Headline>Playlist reports</Headline>
        <TextButton label='Refresh' onClick={() => setRefreshToken(v => v + 1)} />
      </HeadlineRow>
      {error ? <ErrorText>Error loading reports: {describeFetchError(error)}</ErrorText> : null}
      {!reports && !error ? <LoadingDotsArea /> : null}
      {reports && !reports.length ? <Message>There are no unresolved reports.</Message> : null}
      {reports?.map(r => (
        <ReportEntry
          key={r.id}
          report={r}
          disabled={resolvingId !== undefined}
          onResolve={resolution => onResolve(r.id, resolution)}
        />
      ))}
    </Content>
  )
}

function ReportEntry({
  report,
  disabled,
  onResolve,
}: {
  report: SharedPlaylistReportJson
  disabled: boolean
  onResolve: (resolution: SharedPlaylistReportResolution) => void
}) {
  const { playlistId, currentName, reportedName } = report

  return (
    <ReportCard data-testid='playlist-report'>
      <ReportText>
        <ReportedName>
          {playlistId ? (
            <Link href={getSharedPlaylistHref(playlistId)}>{reportedName}</Link>
          ) : (
            reportedName
          )}
        </ReportedName>
        {currentName === undefined ? <Secondary>No longer shared</Secondary> : null}
        {currentName !== undefined && currentName !== reportedName ? (
          <Secondary>Now called “{currentName}”</Secondary>
        ) : null}
        <Secondary>
          Created by <ConnectedUsername userId={report.reportedUserId} />, reported by{' '}
          <ConnectedUsername userId={report.reporterId} />{' '}
          <RelativeTime timestampMs={report.createdAt} />
        </Secondary>
        {report.details ? <Details>{report.details}</Details> : null}
      </ReportText>
      <TextButton
        label='Dismiss'
        disabled={disabled}
        onClick={() => onResolve(SharedPlaylistReportResolution.Dismissed)}
      />
      {playlistId ? (
        <OutlinedButton
          label='Remove playlist'
          disabled={disabled}
          onClick={() => onResolve(SharedPlaylistReportResolution.Removed)}
        />
      ) : null}
    </ReportCard>
  )
}
