import { decodePrettyId, isPrettyId } from '../../../common/pretty-id'
import { getSharedPlaylistPath } from '../../../common/shared-playlists'
import { defaultPageImage, PageMetadataResolver } from '../page-metadata/types'
import { findUserById } from '../users/user-model'
import { findSharedPlaylist } from './shared-playlist-models'

/**
 * Resolves the Open Graph/Twitter Card metadata for a shared replay playlist's page (registered for
 * the `/playlists/:id` route in `page-metadata.ts`).
 *
 * `params.id` is expected to be the playlist's pretty (base64url-encoded) id; anything else returns
 * `undefined` without querying the database, as does a playlist that doesn't exist. Either case
 * falls back to the default site-wide metadata.
 *
 * A playlist that isn't public is `noindex`, since only people who were given its link should find
 * it. Neither the page that the creator wrote nor the number of replays is mentioned, as both can
 * give away results that the playlist hides.
 */
export const sharedPlaylistPageMetadata: PageMetadataResolver = async (params, context) => {
  const routeId = params.id
  if (!routeId || !isPrettyId(routeId)) {
    return undefined
  }

  const playlist = await findSharedPlaylist(decodePrettyId(routeId))
  if (!playlist) {
    return undefined
  }

  const creator =
    playlist.createdBy !== undefined ? await findUserById(playlist.createdBy) : undefined
  let description = 'A playlist of StarCraft: Brood War replays on ShieldBattery.'
  if (playlist.leagueId !== undefined) {
    description = 'The StarCraft: Brood War replays of this ShieldBattery league.'
  } else if (creator) {
    description = `A playlist of StarCraft: Brood War replays, shared by ${creator.name}.`
  }

  return {
    url: context.canonicalHost + getSharedPlaylistPath(playlist.id),
    type: 'website',
    title: playlist.name,
    description,
    image: defaultPageImage(context),
    ...(!playlist.isPublic ? { noindex: true } : {}),
  }
}
