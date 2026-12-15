import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import swallowNonBuiltins from '../../common/async/swallow-non-builtins'
import { decodePrettyId, encodePrettyId, isPrettyId } from '../../common/pretty-id'
import { GetSharedPlaylistSummaryResponse, SharedPlaylistJson } from '../../common/shared-playlists'
import { apiUrl } from '../../common/urls'
import { ChipIcon, ChipLink } from '../messaging/link-chip'
import { shieldBatteryPathFromLink } from '../navigation/external-link'
import { push } from '../navigation/routing'
import { fetchJson } from '../network/fetch'
import { FetchBudget } from '../network/fetch-budget'
import { isFetchError } from '../network/fetch-errors'
import { getSharedPlaylistHref } from './shared-playlist-urls'

/** Matches the playlist's own page, and the one that shows it beside the app's replay library. */
const PLAYLIST_PATH_PATTERN = /^\/(?:playlists|replays\/browse)\/([^/]+)\/?$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Returns the id of the shared playlist a chat message link points at, or undefined if the link
 * isn't a ShieldBattery playlist link.
 */
export function playlistIdFromMessageLink(href: string): string | undefined {
  const routeId = shieldBatteryPathFromLink(href)?.match(PLAYLIST_PATH_PATTERN)?.[1]
  // Checked before decoding, which throws on a segment of the wrong length.
  if (routeId === undefined || !isPrettyId(routeId)) {
    return undefined
  }
  const playlistId = decodePrettyId(routeId)
  // Several pretty ids decode to the same UUID, but only one of them is what the app produces.
  return UUID_PATTERN.test(playlistId) && encodePrettyId(playlistId) === routeId
    ? playlistId
    : undefined
}

type LinkedPlaylist = SharedPlaylistJson | 'notFound' | 'error'

/**
 * The playlists that links were rendered for, including ones that are still being fetched and ones
 * that don't exist. They're kept for the session, so a playlist that's renamed or deleted meanwhile
 * keeps the name it had.
 */
const linkedPlaylists = new Map<string, Promise<LinkedPlaylist>>()

/**
 * How many playlist fetches rendered links may start per window. Message text is sender-controlled,
 * so messages full of playlist links must not be able to start a request for each of them.
 */
const playlistFetchBudget = new FetchBudget(10, 30 * 1000)

export function resetLinkedPlaylistsForTesting() {
  linkedPlaylists.clear()
  playlistFetchBudget.reset()
}

/**
 * Loads a playlist for a link. Every link to the same playlist shares one fetch. Failures other than
 * the playlist not existing aren't kept, so that links rendered later try again.
 */
function loadLinkedPlaylist(playlistId: string): Promise<LinkedPlaylist> {
  const existing = linkedPlaylists.get(playlistId)
  if (existing) {
    return existing
  }
  if (!playlistFetchBudget.take()) {
    return Promise.resolve('error')
  }

  const promise = fetchJson<GetSharedPlaylistSummaryResponse>(
    apiUrl`shared-playlists/${encodePrettyId(playlistId)}/summary`,
  ).then(
    (response): LinkedPlaylist => response.playlist,
    (err): LinkedPlaylist => {
      if (isFetchError(err) && err.status === 404) {
        return 'notFound'
      }
      linkedPlaylists.delete(playlistId)
      return 'error'
    },
  )
  linkedPlaylists.set(playlistId, promise)
  return promise
}

// The only shrinkable child, so that a long name ellipsizes instead of overflowing the line.
const Name = styled.span`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

/**
 * Renders a link to a shared playlist in a chat message as an icon and the playlist's name, rather
 * than the raw URL. Until the name is known, or if it can't be loaded, it's just called a playlist.
 */
export function PlaylistLinkChip({ href, playlistId }: { href: string; playlistId: string }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState<{ playlistId: string; result: LinkedPlaylist }>()

  useEffect(() => {
    // The fetch is shared with other links to the playlist, so it isn't aborted when this one goes
    // away.
    let canceled = false
    loadLinkedPlaylist(playlistId)
      .then(result => {
        if (!canceled) {
          setLoaded({ playlistId, result })
        }
      })
      .catch(swallowNonBuiltins)
    return () => {
      canceled = true
    }
  }, [playlistId])

  const result = loaded?.playlistId === playlistId ? loaded.result : undefined
  let name = t('replays.sharedPlaylist.link.playlist', 'Playlist')
  let icon = 'queue_music'
  if (result === 'notFound') {
    name = t('replays.sharedPlaylist.link.unavailable', 'Unavailable playlist')
  } else if (typeof result === 'object') {
    name = result.name
    icon = result.leagueId !== undefined ? 'trophy' : 'queue_music'
  }

  return (
    <ChipLink href={href} navigate={() => push(getSharedPlaylistHref(playlistId))}>
      <ChipIcon icon={icon} size={16} />
      <Name data-testid='playlist-link-name'>{name}</Name>
    </ChipLink>
  )
}
