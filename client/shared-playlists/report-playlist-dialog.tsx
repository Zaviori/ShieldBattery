import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import {
  MAX_PLAYLIST_REPORT_DETAILS_LENGTH,
  SharedPlaylistErrorCode,
} from '../../common/shared-playlists'
import { CommonDialogProps } from '../dialogs/common-dialog-props'
import { useForm, useFormCallbacks } from '../forms/form-hook'
import { maxLength } from '../forms/validators'
import { TextButton } from '../material/button'
import { Dialog } from '../material/dialog'
import { TextField } from '../material/text-field'
import { isFetchError } from '../network/fetch-errors'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { bodyLarge, titleMedium } from '../styles/typography'
import { reportSharedPlaylist } from './action-creators'

const StyledDialog = styled(Dialog)`
  max-width: 480px;
`

const Layout = styled.div`
  ${bodyLarge};
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const PlaylistName = styled.div`
  ${titleMedium};
  overflow-wrap: anywhere;
`

const ErrorText = styled.div`
  color: var(--theme-error);
`

export interface ReportPlaylistDialogProps extends CommonDialogProps {
  playlistId: string
  name: string
}

/** Reports the name of a shared playlist to the staff. */
export function ReportPlaylistDialog({
  playlistId,
  name,
  onCancel,
  close,
}: ReportPlaylistDialogProps) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string>()

  const { submit, bindInput, form } = useForm<{ details: string }>(
    { details: '' },
    { details: maxLength(MAX_PLAYLIST_REPORT_DETAILS_LENGTH) },
  )

  const getErrorText = (err: Error) => {
    if (isFetchError(err)) {
      if (err.code === SharedPlaylistErrorCode.AlreadyReported) {
        return t(
          'replays.sharedPlaylist.report.alreadyReported',
          'You’ve already reported this playlist.',
        )
      } else if (err.code === SharedPlaylistErrorCode.ReportingRestricted) {
        return t(
          'replays.sharedPlaylist.report.restricted',
          'You are currently restricted from reporting.',
        )
      } else if (err.code === SharedPlaylistErrorCode.NotFound) {
        return t('replays.sharedPlaylist.notFound', 'This playlist doesn’t exist.')
      } else if (err.status === 429) {
        return t(
          'replays.sharedPlaylist.report.rateLimited',
          'You’ve sent too many reports recently. Please try again later.',
        )
      }
    }
    return t(
      'replays.sharedPlaylist.report.error',
      'Something went wrong sending your report. Please try again later.',
    )
  }

  useFormCallbacks(form, {
    onSubmit: ({ details }) => {
      setSubmitting(true)
      setErrorText(undefined)
      dispatch(
        reportSharedPlaylist(
          playlistId,
          { details: details.trim() || undefined },
          {
            onSuccess: () => {
              snackbarController.showSnackbar(
                t('replays.sharedPlaylist.report.submitted', 'Report sent.'),
              )
              close()
            },
            onError: err => {
              setSubmitting(false)
              setErrorText(getErrorText(err))
            },
          },
        ),
      )
    },
  })

  return (
    <StyledDialog
      title={t('replays.sharedPlaylist.report.title', 'Report playlist')}
      onCancel={onCancel}
      buttons={[
        <TextButton
          key='cancel'
          label={t('common.actions.cancel', 'Cancel')}
          onClick={onCancel}
          disabled={submitting}
        />,
        <TextButton
          key='submit'
          label={t('common.actions.submit', 'Submit')}
          onClick={submit}
          disabled={submitting}
          testName='submit-playlist-report-button'
        />,
      ]}>
      <form noValidate={true} onSubmit={submit}>
        <Layout>
          {errorText ? <ErrorText>{errorText}</ErrorText> : null}
          <PlaylistName>{name}</PlaylistName>
          <div>
            {t(
              'replays.sharedPlaylist.report.description',
              'Report this playlist if its name or page is offensive or otherwise breaks the rules. Reports are reviewed by ShieldBattery staff.',
            )}
          </div>
          <TextField
            {...bindInput('details')}
            label={t('replays.sharedPlaylist.report.details', 'Details (optional)')}
            floatingLabel={true}
            multiline={true}
            allowErrors={true}
            rows={3}
            maxRows={6}
            disabled={submitting}
          />
        </Layout>
      </form>
    </StyledDialog>
  )
}
