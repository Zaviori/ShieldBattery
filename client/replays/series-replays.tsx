import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getErrorStack } from '../../common/errors'
import { openDialog } from '../dialogs/action-creators'
import { DialogType } from '../dialogs/dialog-type'
import { downloadGameReplays, saveGameReplays } from '../games/action-creators'
import { MaterialIcon } from '../icons/material/material-icon'
import logger from '../logging/logger'
import { IconButton } from '../material/button'
import { MenuItem } from '../material/menu/item'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'

/**
 * Returns functions that get all replays of a best-of series at once. None of the messages that they
 * show give away how many replays there are, since that's how long the series was.
 */
export function useSeriesReplays() {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const [isDownloading, setIsDownloading] = useState(false)

  /**
   * Downloads the replays to where the app keeps the ones it plays, so that they can be watched
   * without a connection.
   */
  const downloadSeries = (gameIds: ReadonlyArray<string>) => {
    setIsDownloading(true)
    dispatch(
      downloadGameReplays(gameIds, {
        onSuccess: () => {
          setIsDownloading(false)
          snackbarController.showSnackbar(t('replays.series.downloaded', 'Series downloaded'))
        },
        onError: err => {
          setIsDownloading(false)
          logger.error(`Error downloading a series: ${getErrorStack(err)}`)
          snackbarController.showSnackbar(
            t(
              'replays.series.downloadError',
              'The series couldn’t be downloaded completely. Please try again later.',
            ),
          )
        },
      }),
    )
  }

  const saveToFolders = (gameIds: ReadonlyArray<string>) => {
    dispatch(
      saveGameReplays(gameIds, {
        onSuccess: () => {
          snackbarController.showSnackbar(
            t('replays.series.saved', 'Series saved to your replay folder'),
          )
        },
        onError: err => {
          logger.error(`Error saving a series: ${getErrorStack(err)}`)
          snackbarController.showSnackbar(
            t(
              'replays.series.saveError',
              'The series couldn’t be saved completely. Please try again later.',
            ),
          )
        },
      }),
    )
  }

  /**
   * Saves the replays to the user's replay folder, after a warning if the series' results are still
   * hidden: the files that show up there give away how long it was.
   */
  const saveSeries = (gameIds: ReadonlyArray<string>, isHidden: boolean) => {
    if (isHidden) {
      dispatch(
        openDialog({
          type: DialogType.SaveHiddenSeries,
          initData: { onConfirm: () => saveToFolders(gameIds) },
        }),
      )
    } else {
      saveToFolders(gameIds)
    }
  }

  return { downloadSeries, saveSeries, isDownloading }
}

/**
 * A button that downloads all replays of a best-of series. While it's doing that, it only shows that
 * it's busy: progress would give away how many replays there are.
 */
export function DownloadSeriesButton({
  isDownloading,
  onClick,
}: {
  isDownloading: boolean
  onClick: () => void
}) {
  const { t } = useTranslation()
  return (
    <IconButton
      icon={<MaterialIcon icon={isDownloading ? 'downloading' : 'download'} />}
      title={
        isDownloading
          ? t('replays.series.downloading', 'Downloading series…')
          : t('replays.series.download', 'Download series')
      }
      disabled={isDownloading}
      onClick={onClick}
      testName='download-series'
    />
  )
}

/**
 * Builds the menu items for getting all replays of a best-of series.
 *
 * Returns a flat array of keyed `MenuItem` elements so each one stays a direct child of `MenuList`
 * (see `getReplayActionMenuItems`).
 */
export function getSeriesReplayMenuItems({
  closeMenu,
  isDownloading,
  onDownload,
  onSave,
  t,
}: {
  closeMenu: () => void
  isDownloading: boolean
  onDownload: () => void
  onSave: () => void
  t: TFunction
}): React.ReactNode[] {
  return [
    <MenuItem
      key='download-series'
      icon={<MaterialIcon icon='download' />}
      text={t('replays.series.download', 'Download series')}
      disabled={isDownloading}
      onClick={() => {
        closeMenu()
        onDownload()
      }}
    />,
    <MenuItem
      key='save-series'
      icon={<MaterialIcon icon='save' />}
      text={t('replays.series.save', 'Save series to my folder…')}
      onClick={() => {
        closeMenu()
        onSave()
      }}
    />,
  ]
}
