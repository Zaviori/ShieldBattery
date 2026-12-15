import { ReplayPlaylistShare } from '../../common/replays-library'
import { SharedPlaylistErrorCode, UpdateSharedPlaylistRequest } from '../../common/shared-playlists'
import logger from '../logging/logger'
import { describeFetchError, isFetchError } from '../network/fetch-errors'
import { toSharedContent, toSharedContentKey } from './shareable-games'

export interface PlaylistShareSyncActions {
  updateOnServer: (sharedId: string, content: UpdateSharedPlaylistRequest) => Promise<void>
  deleteOnServer: (sharedId: string) => Promise<void>
  /** Records locally what the server now holds. */
  markSynced: (sharedId: string, contentKey: string) => Promise<void>
  /** Drops the local record of a share that no longer exists on the server. */
  forget: (sharedId: string) => Promise<void>
}

/**
 * Brings the server's copies of shared playlists in line with the local playlists: sends the ones
 * that changed, and removes the ones whose local playlist was deleted. Stops early once `signal` is
 * aborted.
 *
 * Returns whether something failed in a way that may work if it's tried again later.
 */
export async function syncPlaylistShares(
  shares: ReadonlyArray<ReplayPlaylistShare>,
  { updateOnServer, deleteOnServer, markSynced, forget }: PlaylistShareSyncActions,
  signal: AbortSignal,
): Promise<boolean> {
  let shouldRetry = false

  for (const { sharedId, syncedContent, playlist } of shares) {
    if (signal.aborted) {
      return false
    }

    try {
      if (!playlist) {
        await deleteOnServer(sharedId)
        await forget(sharedId)
        continue
      }

      const content = toSharedContent(playlist.name, playlist.gameIds, playlist.series)
      const contentKey = toSharedContentKey(content)
      if (contentKey !== syncedContent) {
        await updateOnServer(sharedId, content)
        await markSynced(sharedId, contentKey)
      }
    } catch (err) {
      // An aborted sync says nothing about the share: e.g. the user may have logged out, and the
      // server reports other users' playlists as not found.
      if (signal.aborted) {
        return false
      }
      if (isSharedPlaylistNotFound(err)) {
        // Sharing was stopped from somewhere else, such as the playlist's page in a browser.
        await forget(sharedId)
        continue
      }

      logger.error(`Error syncing shared playlist ${sharedId}: ${describeFetchError(err)}`)
      // The server rejecting the request itself would only happen again.
      const isRejection =
        isFetchError(err) && err.status >= 400 && err.status < 500 && err.status !== 429
      shouldRetry ||= !isRejection
    }
  }

  return shouldRetry
}

/** Returns whether a request failed because the shared playlist doesn't exist (anymore). */
export function isSharedPlaylistNotFound(err: unknown): boolean {
  return isFetchError(err) && err.code === SharedPlaylistErrorCode.NotFound
}
