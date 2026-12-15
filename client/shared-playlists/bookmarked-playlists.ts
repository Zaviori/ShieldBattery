import { atom, useAtomValue } from 'jotai'
import { useEffect } from 'react'
import { SharedPlaylistJson } from '../../common/shared-playlists'
import { SbUserId } from '../../common/users/sb-user-id'
import { useSelfUser } from '../auth/auth-utils'
import { jotaiStore } from '../jotai-store'
import logger from '../logging/logger'
import { describeFetchError } from '../network/fetch-errors'
import { useAppDispatch } from '../redux-hooks'
import { listBookmarkedPlaylists } from './action-creators'

interface BookmarkedPlaylistsState {
  userId: SbUserId
  playlists: ReadonlyArray<SharedPlaylistJson>
}

/**
 * The shared playlists a user bookmarked, or `undefined` before they were first loaded. Kept outside
 * of the components that show them so they stay on screen while navigating.
 */
export const bookmarkedPlaylistsAtom = atom<BookmarkedPlaylistsState | undefined>(undefined)

/**
 * Returns the shared playlists the current user bookmarked, or `undefined` if they haven't been
 * loaded. Something on the page needs to call `useLoadBookmarkedPlaylists` for that to happen.
 */
export function useBookmarkedPlaylists(): ReadonlyArray<SharedPlaylistJson> | undefined {
  const selfUserId = useSelfUser()?.id
  const state = useAtomValue(bookmarkedPlaylistsAtom)
  // After switching accounts, the previous user's bookmarks are still there until the new ones load.
  return state && state.userId === selfUserId ? state.playlists : undefined
}

/** Loads what `useBookmarkedPlaylists` returns, refreshing it on every mount. */
export function useLoadBookmarkedPlaylists(): void {
  const dispatch = useAppDispatch()
  const selfUserId = useSelfUser()?.id

  useEffect(() => {
    if (selfUserId === undefined) {
      return undefined
    }

    const controller = new AbortController()
    const stateBefore = jotaiStore.get(bookmarkedPlaylistsAtom)
    dispatch(
      listBookmarkedPlaylists({
        signal: controller.signal,
        onSuccess: ({ playlists }) => {
          // A bookmark that was added or removed in the meantime may be missing from the response.
          if (jotaiStore.get(bookmarkedPlaylistsAtom) === stateBefore) {
            jotaiStore.set(bookmarkedPlaylistsAtom, { userId: selfUserId, playlists })
          }
        },
        onError: err => {
          logger.error(`Error loading bookmarked playlists: ${describeFetchError(err)}`)
        },
      }),
    )
    return () => controller.abort()
  }, [dispatch, selfUserId])
}

/** Reflects a bookmark the current user added in what `useBookmarkedPlaylists` returns. */
export function addBookmarkedPlaylist(userId: SbUserId, playlist: SharedPlaylistJson): void {
  const state = jotaiStore.get(bookmarkedPlaylistsAtom)
  if (state?.userId === userId) {
    jotaiStore.set(bookmarkedPlaylistsAtom, {
      userId,
      playlists: state.playlists.filter(p => p.id !== playlist.id).concat(playlist),
    })
  }
}

/** Reflects that a playlist isn't bookmarked (anymore) in what `useBookmarkedPlaylists` returns. */
export function removeBookmarkedPlaylist(playlistId: string): void {
  const state = jotaiStore.get(bookmarkedPlaylistsAtom)
  if (state?.playlists.some(p => p.id === playlistId)) {
    jotaiStore.set(bookmarkedPlaylistsAtom, {
      userId: state.userId,
      playlists: state.playlists.filter(p => p.id !== playlistId),
    })
  }
}
