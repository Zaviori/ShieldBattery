import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LeagueId } from '../../common/leagues/leagues'
import { SharedPlaylistErrorCode, SharedPlaylistJson } from '../../common/shared-playlists'
import { useSelfUser } from '../auth/auth-utils'
import { isFetchError } from '../network/fetch-errors'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { bookmarkLeaguePlaylist, setPlaylistBookmarked } from './action-creators'
import {
  addBookmarkedPlaylist,
  removeBookmarkedPlaylist,
  useBookmarkedPlaylists,
} from './bookmarked-playlists'

/**
 * Returns whether the current user bookmarked a shared playlist, or the playlist with all games of
 * a league, and a function to change that. Returns `undefined` if they can't: while logged out, and
 * until their bookmarks have loaded.
 */
export function useToggleBookmark(
  target: SharedPlaylistJson | { leagueId: LeagueId },
): { bookmarked: boolean; saving: boolean; toggle: () => void } | undefined {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const selfUserId = useSelfUser()?.id
  const bookmarkedPlaylists = useBookmarkedPlaylists()
  const [saving, setSaving] = useState(false)

  if (selfUserId === undefined || !bookmarkedPlaylists) {
    return undefined
  }

  const bookmarkedPlaylist = bookmarkedPlaylists.find(p =>
    'id' in target ? p.id === target.id : p.leagueId === target.leagueId,
  )
  const onError = (err: unknown) => {
    setSaving(false)
    snackbarController.showSnackbar(
      isFetchError(err) && err.code === SharedPlaylistErrorCode.TooManyBookmarks
        ? t(
            'replays.sharedPlaylist.tooManyBookmarks',
            'You have too many bookmarked playlists. Remove one to add another.',
          )
        : t('replays.sharedPlaylist.bookmarkError', 'There was an error changing the bookmark.'),
    )
  }
  const onAdded = (playlist: SharedPlaylistJson) => {
    setSaving(false)
    addBookmarkedPlaylist(selfUserId, playlist)
  }

  const toggle = () => {
    setSaving(true)
    if (bookmarkedPlaylist) {
      dispatch(
        setPlaylistBookmarked(bookmarkedPlaylist.id, false, {
          onSuccess: () => {
            setSaving(false)
            removeBookmarkedPlaylist(bookmarkedPlaylist.id)
          },
          onError,
        }),
      )
    } else if ('id' in target) {
      dispatch(
        setPlaylistBookmarked(target.id, true, { onSuccess: () => onAdded(target), onError }),
      )
    } else {
      dispatch(
        bookmarkLeaguePlaylist(target.leagueId, {
          onSuccess: ({ playlist }) => onAdded(playlist),
          onError,
        }),
      )
    }
  }
  return { bookmarked: !!bookmarkedPlaylist, saving, toggle }
}
