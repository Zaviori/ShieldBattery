import { useTranslation } from 'react-i18next'
import { CommonDialogProps } from '../dialogs/common-dialog-props'
import { TextButton } from '../material/button'
import { Dialog } from '../material/dialog'
import { BodyLarge } from '../styles/typography'

export interface SaveHiddenSeriesDialogProps extends CommonDialogProps {
  onConfirm: () => void
}

/** Warns that saving the replays of a series gives away how long it was. */
export function SaveHiddenSeriesDialog({
  onConfirm,
  onCancel,
  close,
}: SaveHiddenSeriesDialogProps) {
  const { t } = useTranslation()

  return (
    <Dialog
      title={t('replays.series.saveHidden.title', 'Save series to your folder?')}
      onCancel={onCancel}
      buttons={[
        <TextButton key='cancel' label={t('common.actions.cancel', 'Cancel')} onClick={onCancel} />,
        <TextButton
          key='save'
          label={t('replays.series.saveHidden.confirm', 'Save anyway')}
          onClick={() => {
            close()
            onConfirm()
          }}
          testName='save-hidden-series-confirm'
        />,
      ]}>
      <BodyLarge>
        {t(
          'replays.series.saveHidden.body',
          'This gives away how many games were played: there will be one file for each game in your replay folder, and they’ll be listed under All replays. To watch the series without a connection and without spoilers, use “Download series” instead.',
        )}
      </BodyLarge>
    </Dialog>
  )
}
