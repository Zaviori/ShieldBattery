import { getSharedPlaylistPath } from '../../common/shared-playlists'
import { getBrowsePlaylistPath } from '../replays/replay-library-urls'

/**
 * Returns where a shared playlist opens: beside the replay library's rail in the app, and on a page
 * of its own on the web.
 */
export function getSharedPlaylistHref(playlistId: string): string {
  return IS_ELECTRON ? getBrowsePlaylistPath(playlistId) : getSharedPlaylistPath(playlistId)
}

/** The search param of a shared playlist's page that opens the editor, if the viewer can edit it. */
export const EDIT_PAGE_PARAM = 'edit'

/** Returns where the page of a shared playlist is edited. */
export function getEditPlaylistPageHref(playlistId: string): string {
  return `${getSharedPlaylistHref(playlistId)}?${EDIT_PAGE_PARAM}=1`
}
