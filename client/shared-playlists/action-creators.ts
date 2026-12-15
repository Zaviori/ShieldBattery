import { ReadonlyDeep } from 'type-fest'
import { GameRecordJson } from '../../common/games/games'
import { LeagueId } from '../../common/leagues/leagues'
import { encodePrettyId } from '../../common/pretty-id'
import {
  BookmarkLeaguePlaylistResponse,
  ChangeSeriesLengthRequest,
  ChangeSharedPlaylistSettingsRequest,
  CreateSharedPlaylistRequest,
  CreateSharedPlaylistResponse,
  GetLeaguePlaylistResponse,
  GetSharedPlaylistResponse,
  ListBookmarkedPlaylistsResponse,
  ListPublicPlaylistsRequest,
  ListPublicPlaylistsResponse,
  ListSharedPlaylistReportsResponse,
  ReportSharedPlaylistRequest,
  ResolveSharedPlaylistReportRequest,
  UpdateSharedPlaylistRequest,
} from '../../common/shared-playlists'
import { apiUrl } from '../../common/urls'
import { openDialog } from '../dialogs/action-creators'
import { DialogType } from '../dialogs/dialog-type'
import { ThunkAction } from '../dispatch-registry'
import { abortableThunk, RequestHandlingSpec } from '../network/abortable-thunk'
import { fetchJson } from '../network/fetch'
import { SeriesToAdd } from './add-to-playlist-dialog'
import { toRemoteReplayGame } from './remote-replay-game'

/** Shares a playlist, so that anyone with its link can see it. */
export function createSharedPlaylist(
  request: CreateSharedPlaylistRequest,
  spec: RequestHandlingSpec<CreateSharedPlaylistResponse>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    return await fetchJson<CreateSharedPlaylistResponse>(apiUrl`shared-playlists`, {
      method: 'POST',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

/** Fetches a page of the public playlists, putting their creators in the store. */
export function listPublicPlaylists(
  { offset, name, players, leagueId }: ListPublicPlaylistsRequest,
  spec: RequestHandlingSpec<ListPublicPlaylistsResponse>,
): ThunkAction {
  return abortableThunk(spec, async dispatch => {
    const params = new URLSearchParams({ offset: String(offset) })
    if (name) {
      params.set('name', name)
    }
    if (players) {
      params.set('players', players)
    }
    if (leagueId) {
      params.set('leagueId', leagueId)
    }
    const result = await fetchJson<ListPublicPlaylistsResponse>(
      apiUrl`shared-playlists?${params}`,
      { signal: spec.signal },
    )
    dispatch({ type: '@users/loadUsers', payload: result.users })
    return result
  })
}

/** Fetches a shared playlist, putting its games (and their maps, players and replays) in the store. */
export function getSharedPlaylist(
  playlistId: string,
  spec: RequestHandlingSpec<GetSharedPlaylistResponse>,
): ThunkAction {
  return abortableThunk(spec, async dispatch => {
    const result = await fetchJson<GetSharedPlaylistResponse>(
      apiUrl`shared-playlists/${encodePrettyId(playlistId)}`,
      { signal: spec.signal },
    )
    dispatch({ type: '@games/getGames', payload: result.games })
    return result
  })
}

/** Replaces the name and games of a playlist that the current user shared. */
export function updateSharedPlaylist(
  playlistId: string,
  request: UpdateSharedPlaylistRequest,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}`, {
      method: 'PUT',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

/** Fetches the shared playlists that the current user bookmarked. */
export function listBookmarkedPlaylists(
  spec: RequestHandlingSpec<ListBookmarkedPlaylistsResponse>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    return await fetchJson<ListBookmarkedPlaylistsResponse>(apiUrl`shared-playlists/bookmarks`, {
      signal: spec.signal,
    })
  })
}

/** Adds or removes the current user's bookmark of a shared playlist. */
export function setPlaylistBookmarked(
  playlistId: string,
  bookmarked: boolean,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}/bookmark`, {
      method: bookmarked ? 'PUT' : 'DELETE',
      signal: spec.signal,
    })
  })
}

/** Bookmarks the playlist with all games of a league, making the playlist if there isn't one. */
export function bookmarkLeaguePlaylist(
  leagueId: LeagueId,
  spec: RequestHandlingSpec<BookmarkLeaguePlaylistResponse>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    return await fetchJson<BookmarkLeaguePlaylistResponse>(
      apiUrl`shared-playlists/leagues/${leagueId}/bookmark`,
      { method: 'PUT', signal: spec.signal },
    )
  })
}

/** Reports the name of a shared playlist to the staff. */
export function reportSharedPlaylist(
  playlistId: string,
  request: ReportSharedPlaylistRequest,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}/reports`, {
      method: 'POST',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

/** Fetches the unresolved reports of playlist names, putting the users in them in the store. */
export function adminListPlaylistReports(
  spec: RequestHandlingSpec<ListSharedPlaylistReportsResponse>,
): ThunkAction {
  return abortableThunk(spec, async dispatch => {
    const result = await fetchJson<ListSharedPlaylistReportsResponse>(
      apiUrl`shared-playlists/admin/reports`,
      { signal: spec.signal },
    )
    dispatch({ type: '@users/loadUsers', payload: result.users })
    return result
  })
}

export function adminResolvePlaylistReport(
  reportId: string,
  request: ResolveSharedPlaylistReportRequest,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

/** Fetches the playlist that holds all games of a league, if it was published. */
export function adminGetLeaguePlaylist(
  leagueId: LeagueId,
  spec: RequestHandlingSpec<GetLeaguePlaylistResponse>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    return await fetchJson<GetLeaguePlaylistResponse>(
      apiUrl`shared-playlists/leagues/${leagueId}`,
      { signal: spec.signal },
    )
  })
}

/** Changes whether the playlist with all games of a league is listed with the public playlists. */
export function adminSetLeaguePlaylistPublished(
  leagueId: LeagueId,
  published: boolean,
  spec: RequestHandlingSpec<GetLeaguePlaylistResponse>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    return await fetchJson<GetLeaguePlaylistResponse>(
      apiUrl`shared-playlists/leagues/${leagueId}`,
      { method: published ? 'PUT' : 'DELETE', signal: spec.signal },
    )
  })
}

/** Changes settings of a playlist that the current user shared. */
export function changeSharedPlaylistSettings(
  playlistId: string,
  request: ChangeSharedPlaylistSettingsRequest,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

/** Changes how long a series is in a playlist that the current user shared. */
export function changeSeriesLength(
  playlistId: string,
  request: ChangeSeriesLengthRequest,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}/series-length`, {
      method: 'PUT',
      body: JSON.stringify(request),
      signal: spec.signal,
    })
  })
}

export function deleteSharedPlaylist(
  playlistId: string,
  spec: RequestHandlingSpec<void>,
): ThunkAction {
  return abortableThunk(spec, async () => {
    await fetchJson<void>(apiUrl`shared-playlists/${encodePrettyId(playlistId)}`, {
      method: 'DELETE',
      signal: spec.signal,
    })
  })
}

/**
 * Opens a dialog to add games to a local playlist: a single game, or the games of `series` in the
 * order they were played. Only works in the app, which is where local playlists are.
 */
export function openAddToPlaylistDialog(
  games: ReadonlyArray<ReadonlyDeep<GameRecordJson>>,
  { series, spoilerFree }: { series?: SeriesToAdd; spoilerFree?: boolean } = {},
): ThunkAction {
  return (dispatch, getState) => {
    const { games: gamesState, maps, users } = getState()
    dispatch(
      openDialog({
        type: DialogType.AddToPlaylist,
        initData: {
          games: games.map(game =>
            toRemoteReplayGame(
              game,
              maps.byId.get(game.mapId)?.name ?? '',
              id => users.byId.get(id)?.name ?? '',
              gamesState.replayInfoById.get(game.id),
            ),
          ),
          series,
          spoilerFree,
        },
      }),
    )
  }
}
