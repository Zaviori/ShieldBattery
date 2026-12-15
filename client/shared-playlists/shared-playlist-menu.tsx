import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { getErrorStack } from '../../common/errors'
import { getSharedPlaylistPath, SharedPlaylistJson } from '../../common/shared-playlists'
import { useSelfUser } from '../auth/auth-utils'
import { openDialog } from '../dialogs/action-creators'
import { DialogType } from '../dialogs/dialog-type'
import { MaterialIcon } from '../icons/material/material-icon'
import logger from '../logging/logger'
import { Divider } from '../material/menu/divider'
import { MenuItem } from '../material/menu/item'
import { MenuList } from '../material/menu/menu'
import { push } from '../navigation/routing'
import { makeServerUrl } from '../network/server-url'
import { useAppDispatch, useAppSelector } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { navigateToUserProfile } from '../users/action-creators'
import { getSharedPlaylistHref } from './shared-playlist-urls'
import { useToggleBookmark } from './use-toggle-bookmark'

/** The menu of actions for a shared playlist, to be shown in a popover. */
export function SharedPlaylistMenu({
  playlist,
  isOpen = false,
  onDismiss,
}: {
  playlist: SharedPlaylistJson
  /** Whether the playlist is what's being shown already, which leaves out the item to open it. */
  isOpen?: boolean
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const selfUserId = useSelfUser()?.id
  const { createdBy } = playlist
  const creatorName = useAppSelector(s =>
    createdBy !== undefined ? s.users.byId.get(createdBy)?.name : undefined,
  )
  const bookmark = useToggleBookmark(playlist)

  const onCopyLink = () => {
    onDismiss()
    navigator.clipboard
      .writeText(makeServerUrl(getSharedPlaylistPath(playlist.id)))
      .then(() => {
        snackbarController.showSnackbar(
          t('replays.sharedPlaylist.menu.linkCopied', 'Link copied to clipboard'),
        )
      })
      .catch((err: unknown) => {
        logger.error(`Error writing to clipboard: ${getErrorStack(err)}`)
        snackbarController.showSnackbar(
          t('replays.sharedPlaylist.menu.copyError', 'The link couldn’t be copied.'),
        )
      })
  }

  // A flat array because `MenuList` only passes its styling and arrow key navigation on to its
  // direct children.
  const items: React.ReactNode[] = []
  if (!isOpen) {
    items.push(
      <MenuItem
        key='open'
        icon={<MaterialIcon icon='playlist_play' />}
        text={t('replays.sharedPlaylist.menu.open', 'Open playlist')}
        onClick={() => {
          onDismiss()
          push(getSharedPlaylistHref(playlist.id))
        }}
      />,
    )
  }
  items.push(
    <MenuItem
      key='copy-link'
      icon={<MaterialIcon icon='link' />}
      text={t('replays.sharedPlaylist.menu.copyLink', 'Copy link')}
      onClick={onCopyLink}
    />,
  )
  if (bookmark) {
    items.push(
      <MenuItem
        key='bookmark'
        icon={<MaterialIcon icon='bookmark' filled={bookmark.bookmarked} />}
        text={
          bookmark.bookmarked
            ? t('replays.library.removeBookmark', 'Remove bookmark')
            : t('replays.library.bookmark', 'Bookmark')
        }
        disabled={bookmark.saving}
        onClick={() => {
          onDismiss()
          bookmark.toggle()
        }}
      />,
    )
  }
  if (createdBy !== undefined && creatorName !== undefined) {
    items.push(
      <MenuItem
        key='creator'
        icon={<MaterialIcon icon='person' />}
        text={t('replays.sharedPlaylist.menu.viewCreator', {
          defaultValue: 'View {{name}}’s profile',
          name: creatorName,
        })}
        onClick={() => {
          onDismiss()
          navigateToUserProfile(createdBy, creatorName)
        }}
      />,
    )
  }
  // The names of leagues are chosen by the staff already.
  if (selfUserId !== undefined && createdBy !== undefined && selfUserId !== createdBy) {
    items.push(
      <Divider key='report-divider' $dense={true} />,
      <MenuItem
        key='report'
        icon={<MaterialIcon icon='flag' />}
        text={t('replays.sharedPlaylist.menu.report', 'Report name or page')}
        onClick={() => {
          onDismiss()
          dispatch(
            openDialog({
              type: DialogType.ReportPlaylist,
              initData: { playlistId: playlist.id, name: playlist.name },
            }),
          )
        }}
      />,
    )
  }

  return <MenuList dense={true}>{items}</MenuList>
}
