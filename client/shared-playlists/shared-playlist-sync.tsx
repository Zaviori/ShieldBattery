import { useEffect } from 'react'
import { TypedIpcRenderer } from '../../common/ipc'
import { SbUserId } from '../../common/users/sb-user-id'
import { useSelfUser } from '../auth/auth-utils'
import logger from '../logging/logger'
import { useAppDispatch } from '../redux-hooks'
import { deleteSharedPlaylist, updateSharedPlaylist } from './action-creators'
import { syncPlaylistShares } from './sync-playlist-shares'

const ipcRenderer = new TypedIpcRenderer()

/** How long the library has to be unchanged before syncing, so a burst of edits is sent once. */
const SYNC_DELAY_MS = 1000
/** How long to wait before trying again after a failure, e.g. because the server is unreachable. */
const RETRY_DELAY_MS = 60 * 1000

/**
 * Keeps the playlists that the current user has shared up to date on the server as the local ones
 * change. Changes made while logged out or offline are sent once that's possible again.
 */
export function SharedPlaylistSync() {
  const selfUserId = useSelfUser()?.id
  return selfUserId !== undefined ? <UserSharedPlaylistSync userId={selfUserId} /> : null
}

function UserSharedPlaylistSync({ userId }: { userId: SbUserId }) {
  const dispatch = useAppDispatch()

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    let changedWhileRunning = false

    const schedule = (delay: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        run().catch(err => logger.error(`Error syncing shared playlists: ${err?.stack ?? err}`))
      }, delay)
    }

    const run = async () => {
      // Syncs never overlap, so that an older version of a playlist can't overwrite a newer one.
      if (running) {
        changedWhileRunning = true
        return
      }

      running = true
      changedWhileRunning = false
      let shouldRetry = false
      try {
        const shares = (await ipcRenderer.invoke('replayLibraryListPlaylistShares', userId)) ?? []
        shouldRetry = await syncPlaylistShares(
          shares,
          {
            updateOnServer: (sharedId, content) =>
              new Promise((resolve, reject) => {
                dispatch(
                  updateSharedPlaylist(sharedId, content, {
                    signal,
                    onSuccess: resolve,
                    onError: reject,
                    callbackOnAbort: true,
                  }),
                )
              }),
            deleteOnServer: sharedId =>
              new Promise((resolve, reject) => {
                dispatch(
                  deleteSharedPlaylist(sharedId, {
                    signal,
                    onSuccess: resolve,
                    onError: reject,
                    callbackOnAbort: true,
                  }),
                )
              }),
            markSynced: async (sharedId, contentKey) => {
              await ipcRenderer.invoke('replayLibrarySetPlaylistShareSynced', sharedId, contentKey)
            },
            forget: async sharedId => {
              await ipcRenderer.invoke('replayLibraryRemovePlaylistShare', sharedId)
            },
          },
          signal,
        )
      } finally {
        running = false
        if (!signal.aborted) {
          if (changedWhileRunning) {
            schedule(SYNC_DELAY_MS)
          } else if (shouldRetry) {
            schedule(RETRY_DELAY_MS)
          }
        }
      }
    }

    const onChanged = () => schedule(SYNC_DELAY_MS)
    ipcRenderer.on('replayLibraryChanged', onChanged)
    schedule(SYNC_DELAY_MS)

    return () => {
      controller.abort()
      clearTimeout(timer)
      ipcRenderer.removeListener('replayLibraryChanged', onChanged)
    }
  }, [dispatch, userId])

  return null
}
