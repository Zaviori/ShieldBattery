import { RouterContext } from '@koa/router'
import Joi from 'joi'
import { assertUnreachable } from '../../../common/assert-unreachable'
import { ALL_BEST_OF, GameSeriesJson, MAX_SERIES_LENGTH } from '../../../common/games/best-of'
import { toGameRecordJson } from '../../../common/games/games'
import { LeagueId } from '../../../common/leagues/leagues'
import {
  getSavedSeriesGameIds,
  SavedLobbySeriesJson,
} from '../../../common/lobbies/saved-lobby-series'
import { toMapInfoJson } from '../../../common/maps'
import { decodePrettyId, isPrettyId } from '../../../common/pretty-id'
import {
  BookmarkLeaguePlaylistResponse,
  ChangeSeriesLengthRequest,
  ChangeSharedPlaylistSettingsRequest,
  CreateSharedPlaylistRequest,
  CreateSharedPlaylistResponse,
  GetLeaguePlaylistResponse,
  GetSharedPlaylistResponse,
  GetSharedPlaylistSummaryResponse,
  ListBookmarkedPlaylistsResponse,
  ListPublicPlaylistsRequest,
  ListPublicPlaylistsResponse,
  ListSharedPlaylistReportsResponse,
  MAX_BOOKMARKED_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_PLAYLIST_PAGE_LENGTH,
  MAX_PLAYLIST_PLAYER_FILTERS,
  MAX_PLAYLIST_REPORT_DETAILS_LENGTH,
  MAX_SHARED_PLAYLIST_GAMES,
  ReportSharedPlaylistRequest,
  ResolveSharedPlaylistReportRequest,
  SharedPlaylistErrorCode,
  SharedPlaylistJson,
  SharedPlaylistReportResolution,
  UpdateSharedPlaylistRequest,
} from '../../../common/shared-playlists'
import { RestrictionKind } from '../../../common/users/restrictions'
import { SbUserId } from '../../../common/users/sb-user-id'
import { AdminReportCountsService } from '../admin/admin-report-counts-service'
import { CodedError, makeErrorConverterMiddleware } from '../errors/coded-error'
import { asHttpError } from '../errors/error-with-payload'
import { getGameListSideData } from '../games/game-list-data'
import { getGameRecords } from '../games/game-models'
import { httpApi, httpBeforeAll } from '../http/http-api'
import {
  httpBefore,
  httpDelete,
  httpGet,
  httpPatch,
  httpPost,
  httpPut,
} from '../http/route-decorators'
import { getSavedSeriesOfGames } from '../lobbies/saved-lobby-series-models'
import { checkAllPermissions } from '../permissions/check-permissions'
import { canUserAccessReplay } from '../replays/replay-access'
import { getBestReplaysForGames } from '../replays/replay-models'
import { ReplayService } from '../replays/replay-service'
import ensureLoggedIn from '../session/ensure-logged-in'
import createThrottle from '../throttle/create-throttle'
import throttleMiddleware, { throttleByUser, throttleByUserOrIp } from '../throttle/middleware'
import { RestrictionService } from '../users/restriction-service'
import { findUserById, findUsersById } from '../users/user-model'
import { validateRequest } from '../validation/joi-validator'
import {
  addPlaylistBookmark,
  changeSharedPlaylistSettings,
  countBookmarkedPlaylists,
  createSharedPlaylist,
  deleteSharedPlaylist,
  ensureLeaguePlaylist,
  findLeaguePlaylist,
  findSharedPlaylist,
  getAddedSeries,
  getBookmarkedPlaylists,
  getPublicPlaylists,
  getSeriesLengths,
  getSharedPlaylistGameIds,
  removePlaylistBookmark,
  setLeaguePlaylistPublic,
  setSeriesLength,
  SharedPlaylist,
  updateSharedPlaylist,
} from './shared-playlist-models'
import {
  createSharedPlaylistReport,
  listUnresolvedSharedPlaylistReports,
  resolveSharedPlaylistReport,
} from './shared-playlist-report-models'

const PUBLIC_PLAYLISTS_LIMIT = 40
const MAX_PUBLIC_PLAYLISTS_OFFSET = 10000
/** The most unresolved reports listed at once. Older ones show up as newer ones get resolved. */
const REPORTS_LIMIT = 100

const listPlaylistsThrottle = createThrottle('sharedPlaylistList', {
  rate: 30,
  burst: 60,
  window: 60000,
})

const listBookmarksThrottle = createThrottle('sharedPlaylistBookmarkList', {
  rate: 60,
  burst: 120,
  window: 60000,
})

const bookmarkThrottle = createThrottle('sharedPlaylistBookmark', {
  rate: 30,
  burst: 60,
  window: 60000,
})

const createPlaylistThrottle = createThrottle('sharedPlaylistCreate', {
  rate: 10,
  burst: 20,
  window: 60 * 60 * 1000,
})

const getPlaylistThrottle = createThrottle('sharedPlaylistGet', {
  rate: 20,
  burst: 40,
  window: 60000,
})

const getPlaylistSummaryThrottle = createThrottle('sharedPlaylistSummary', {
  rate: 40,
  burst: 80,
  window: 60000,
})

const updatePlaylistThrottle = createThrottle('sharedPlaylistUpdate', {
  rate: 30,
  burst: 60,
  window: 60000,
})

const deletePlaylistThrottle = createThrottle('sharedPlaylistDelete', {
  rate: 20,
  burst: 40,
  window: 60000,
})

const reportPlaylistThrottle = createThrottle('sharedPlaylistReport', {
  rate: 10,
  burst: 20,
  window: 60 * 60 * 1000,
})

class SharedPlaylistError extends CodedError<SharedPlaylistErrorCode> {}

const convertSharedPlaylistErrors = makeErrorConverterMiddleware(err => {
  if (!(err instanceof SharedPlaylistError)) {
    throw err
  }

  switch (err.code) {
    case SharedPlaylistErrorCode.NotFound:
    case SharedPlaylistErrorCode.ReportNotFound:
      throw asHttpError(404, err)
    case SharedPlaylistErrorCode.NoShareableGames:
    case SharedPlaylistErrorCode.CannotReport:
      throw asHttpError(400, err)
    case SharedPlaylistErrorCode.ReportingRestricted:
      throw asHttpError(403, err)
    case SharedPlaylistErrorCode.TooManyBookmarks:
    case SharedPlaylistErrorCode.AlreadyReported:
      throw asHttpError(409, err)
    default:
      assertUnreachable(err.code)
  }
})

function toSharedPlaylistJson(playlist: SharedPlaylist): SharedPlaylistJson {
  return {
    id: playlist.id,
    name: playlist.name,
    createdBy: playlist.createdBy,
    leagueId: playlist.leagueId,
    createdAt: Number(playlist.createdAt),
    updatedAt: Number(playlist.updatedAt),
    isPublic: playlist.isPublic,
    hideResults: playlist.hideResults,
    hasSeries: playlist.hasSeries,
  }
}

/** Validates the series that games are added to a playlist as. */
function addedSeriesSchema() {
  return Joi.array()
    .items(
      Joi.object<GameSeriesJson>({
        id: Joi.string().uuid().required(),
        bestOf: Joi.number().integer().min(1).max(MAX_SERIES_LENGTH).required(),
        playAll: Joi.valid(true),
        noSetLength: Joi.valid(true),
        gameIds: Joi.array()
          .items(Joi.string().uuid())
          .min(1)
          .max(MAX_SHARED_PLAYLIST_GAMES)
          .required(),
      }),
    )
    .max(MAX_SHARED_PLAYLIST_GAMES)
    .unique('id')
    .default([])
}

/**
 * Returns a series that a lobby saved as playlists show it. One with no set length is as long as the
 * number of games that were played in it.
 */
export function toGameSeriesJson(saved: SavedLobbySeriesJson): GameSeriesJson {
  const gameIds = getSavedSeriesGameIds(saved)
  return {
    id: saved.id,
    bestOf: saved.length ?? gameIds.length,
    ...(saved.playAll ? { playAll: true } : {}),
    ...(saved.length === undefined ? { noSetLength: true } : {}),
    gameIds,
    ...(saved.title !== undefined ? { title: saved.title } : {}),
    sides: saved.sides.map(side => side.slice()),
    ...(saved.sideNames ? { sideNames: saved.sideNames } : {}),
  }
}

/**
 * Leaves out the games that aren't in `gameIds`, which the user may not be allowed to know about,
 * and the series that have no other games.
 */
function limitSeriesToGames(
  series: ReadonlyArray<GameSeriesJson> = [],
  gameIds: ReadonlyArray<string>,
): GameSeriesJson[] {
  return series
    .map(s => ({ ...s, gameIds: s.gameIds.filter(id => gameIds.includes(id)) }))
    .filter(s => s.gameIds.length)
}

function getLeagueId(ctx: RouterContext): LeagueId {
  const { params } = validateRequest(ctx, {
    params: Joi.object<{ leagueId: LeagueId }>({ leagueId: Joi.string().uuid().required() }),
  })
  return params.leagueId
}

/** Reads the playlist id out of the route, which holds it in its "pretty" form. */
function getPlaylistId(ctx: RouterContext): string {
  const {
    params: { playlistId },
  } = validateRequest(ctx, {
    params: Joi.object<{ playlistId: string }>({ playlistId: Joi.string().required() }),
  })

  if (!isPrettyId(playlistId)) {
    throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
  }
  return decodePrettyId(playlistId)
}

@httpApi('/shared-playlists')
@httpBeforeAll(convertSharedPlaylistErrors)
export class SharedPlaylistApi {
  constructor(
    private replayService: ReplayService,
    private restrictionService: RestrictionService,
    private adminReportCountsService: AdminReportCountsService,
  ) {}

  @httpPost('/')
  @httpBefore(ensureLoggedIn, throttleMiddleware(createPlaylistThrottle, throttleByUser))
  async createPlaylist(ctx: RouterContext): Promise<CreateSharedPlaylistResponse> {
    const {
      body: { name, gameIds, series, isPublic, hideResults, hasSeries },
    } = validateRequest(ctx, {
      body: Joi.object<CreateSharedPlaylistRequest>({
        name: Joi.string().trim().max(MAX_PLAYLIST_NAME_LENGTH).required(),
        gameIds: Joi.array()
          .items(Joi.string().uuid())
          .max(MAX_SHARED_PLAYLIST_GAMES)
          .unique()
          .required(),
        series: addedSeriesSchema(),
        isPublic: Joi.boolean().required(),
        hideResults: Joi.boolean().required(),
        hasSeries: Joi.boolean().required(),
      }),
    })

    const userId = ctx.session!.user.id
    const games = (await getGameRecords(gameIds)).filter(g => canUserAccessReplay(g, userId))
    const replays = await getBestReplaysForGames(games.map(g => g.id))
    if (gameIds.length && !replays.size) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.NoShareableGames,
        'none of the games have a replay that can be shared',
      )
    }

    const playlist = await createSharedPlaylist({
      name,
      createdBy: userId,
      // Games without a replay are kept (and left out when viewing), since the replay of a game that
      // just ended may still be uploading.
      gameIds: games.map(g => g.id),
      series: limitSeriesToGames(
        series,
        games.map(g => g.id),
      ),
      isPublic,
      hideResults,
      hasSeries,
    })

    return { playlist: toSharedPlaylistJson(playlist), gameCount: replays.size }
  }

  @httpGet('/')
  @httpBefore(throttleMiddleware(listPlaylistsThrottle, throttleByUserOrIp))
  async listPublicPlaylists(ctx: RouterContext): Promise<ListPublicPlaylistsResponse> {
    const {
      query: { offset, name, players, leagueId },
    } = validateRequest(ctx, {
      query: Joi.object<ListPublicPlaylistsRequest>({
        offset: Joi.number().integer().min(0).max(MAX_PUBLIC_PLAYLISTS_OFFSET).default(0),
        name: Joi.string().trim().allow('').max(MAX_PLAYLIST_NAME_LENGTH),
        players: Joi.string().trim().allow('').max(200),
        leagueId: Joi.string().uuid(),
      }),
    })

    const playerNames = (players ?? '')
      .split(',')
      .map(n => n.trim())
      .filter(n => n)
      .slice(0, MAX_PLAYLIST_PLAYER_FILTERS)
    const found = await getPublicPlaylists({
      limit: PUBLIC_PLAYLISTS_LIMIT + 1,
      offset,
      name,
      playerNames,
      leagueId,
    })
    const playlists = found.slice(0, PUBLIC_PLAYLISTS_LIMIT)
    const creatorIds = playlists
      .map(p => p.createdBy)
      .filter((id): id is SbUserId => id !== undefined)
    const users = await findUsersById(Array.from(new Set(creatorIds)))

    return {
      playlists: playlists.map(p => ({
        ...toSharedPlaylistJson(p),
        // With the number of replays, it's possible to work out which series ended early.
        replayCount: p.hideResults && (p.hasSeries || p.embedsSeries) ? undefined : p.replayCount,
      })),
      users,
      hasMore:
        found.length > PUBLIC_PLAYLISTS_LIMIT &&
        offset + PUBLIC_PLAYLISTS_LIMIT <= MAX_PUBLIC_PLAYLISTS_OFFSET,
    }
  }

  @httpGet('/bookmarks')
  @httpBefore(ensureLoggedIn, throttleMiddleware(listBookmarksThrottle, throttleByUser))
  async listBookmarkedPlaylists(ctx: RouterContext): Promise<ListBookmarkedPlaylistsResponse> {
    const playlists = await getBookmarkedPlaylists(ctx.session!.user.id)
    return { playlists: playlists.map(p => toSharedPlaylistJson(p)) }
  }

  @httpGet('/:playlistId')
  @httpBefore(throttleMiddleware(getPlaylistThrottle, throttleByUserOrIp))
  async getPlaylist(ctx: RouterContext): Promise<GetSharedPlaylistResponse> {
    const playlist = await findSharedPlaylist(getPlaylistId(ctx))
    const creator =
      playlist?.createdBy !== undefined ? await findUserById(playlist.createdBy) : undefined
    if (!playlist || (playlist.createdBy !== undefined && !creator)) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }

    const currentUserId = ctx.session?.user?.id
    const gameIds = await getSharedPlaylistGameIds(playlist.id)
    // Having the link doesn't grant access to replays the viewer couldn't otherwise get, e.g. those
    // of private lobby games they weren't in.
    const accessibleGames = (await getGameRecords(gameIds)).filter(g =>
      canUserAccessReplay(g, currentUserId),
    )
    const uploadedReplays = await getBestReplaysForGames(accessibleGames.map(g => g.id))
    const games = accessibleGames.filter(g => uploadedReplays.has(g.id))
    const { users, maps, replays } = await getGameListSideData({
      games,
      currentUserId,
      replayService: this.replayService,
      logger: ctx.log,
    })

    return {
      playlist: toSharedPlaylistJson(playlist),
      creator,
      games: {
        games: games.map(g => toGameRecordJson(g)),
        maps: maps.map(m => toMapInfoJson(m)),
        users,
        replays,
        hasMoreGames: false,
      },
      hiddenCount: gameIds.length - accessibleGames.length,
      addedSeries: limitSeriesToGames(
        await getAddedSeries(playlist.id),
        games.map(g => g.id),
      ),
      savedSeries: limitSeriesToGames(
        (await getSavedSeriesOfGames(games.map(g => g.id))).map(toGameSeriesJson),
        games.map(g => g.id),
      ),
      seriesLengths: await getSeriesLengths(playlist.id),
      page: playlist.page,
    }
  }

  @httpGet('/:playlistId/summary')
  @httpBefore(throttleMiddleware(getPlaylistSummaryThrottle, throttleByUserOrIp))
  async getPlaylistSummary(ctx: RouterContext): Promise<GetSharedPlaylistSummaryResponse> {
    const playlist = await findSharedPlaylist(getPlaylistId(ctx))
    if (!playlist) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    return { playlist: toSharedPlaylistJson(playlist) }
  }

  @httpPut('/:playlistId')
  @httpBefore(ensureLoggedIn, throttleMiddleware(updatePlaylistThrottle, throttleByUser))
  async updatePlaylist(ctx: RouterContext): Promise<void> {
    const id = getPlaylistId(ctx)
    const {
      body: { name, gameIds, series },
    } = validateRequest(ctx, {
      body: Joi.object<UpdateSharedPlaylistRequest>({
        name: Joi.string().trim().max(MAX_PLAYLIST_NAME_LENGTH).required(),
        gameIds: Joi.array()
          .items(Joi.string().uuid())
          .max(MAX_SHARED_PLAYLIST_GAMES)
          .unique()
          .required(),
        series: addedSeriesSchema(),
      }),
    })

    const userId = ctx.session!.user.id
    const games = (await getGameRecords(gameIds)).filter(g => canUserAccessReplay(g, userId))
    const updated = await updateSharedPlaylist({
      id,
      name,
      createdBy: userId,
      gameIds: games.map(g => g.id),
      series: limitSeriesToGames(
        series,
        games.map(g => g.id),
      ),
    })
    if (!updated) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    ctx.status = 204
  }

  @httpPatch('/:playlistId/settings')
  @httpBefore(ensureLoggedIn, throttleMiddleware(updatePlaylistThrottle, throttleByUser))
  async changeSettings(ctx: RouterContext): Promise<void> {
    const id = getPlaylistId(ctx)
    const {
      body: { isPublic, hideResults, hasSeries, page },
    } = validateRequest(ctx, {
      body: Joi.object<ChangeSharedPlaylistSettingsRequest>({
        isPublic: Joi.boolean(),
        hideResults: Joi.boolean(),
        hasSeries: Joi.boolean(),
        page: Joi.string().trim().allow('').max(MAX_PLAYLIST_PAGE_LENGTH),
      }).min(1),
    })

    const updated = await changeSharedPlaylistSettings({
      id,
      createdBy: ctx.session!.user.id,
      isPublic,
      hideResults,
      hasSeries,
      page,
    })
    if (!updated) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    ctx.status = 204
  }

  @httpPut('/:playlistId/series-length')
  @httpBefore(ensureLoggedIn, throttleMiddleware(updatePlaylistThrottle, throttleByUser))
  async changeSeriesLength(ctx: RouterContext): Promise<void> {
    const playlistId = getPlaylistId(ctx)
    const {
      body: { gameId, bestOf },
    } = validateRequest(ctx, {
      body: Joi.object<ChangeSeriesLengthRequest>({
        gameId: Joi.string().uuid().required(),
        bestOf: Joi.valid(...ALL_BEST_OF, null).required(),
      }),
    })

    const updated = await setSeriesLength({
      playlistId,
      createdBy: ctx.session!.user.id,
      gameId,
      bestOf,
    })
    if (!updated) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist or game not found')
    }
    ctx.status = 204
  }

  @httpPut('/:playlistId/bookmark')
  @httpBefore(ensureLoggedIn, throttleMiddleware(bookmarkThrottle, throttleByUser))
  async addBookmark(ctx: RouterContext): Promise<void> {
    const playlistId = getPlaylistId(ctx)
    const userId = ctx.session!.user.id
    if (!(await findSharedPlaylist(playlistId))) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    if ((await countBookmarkedPlaylists(userId)) >= MAX_BOOKMARKED_PLAYLISTS) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.TooManyBookmarks,
        'too many bookmarked playlists',
      )
    }

    await addPlaylistBookmark({ userId, playlistId })
    ctx.status = 204
  }

  @httpDelete('/:playlistId/bookmark')
  @httpBefore(ensureLoggedIn, throttleMiddleware(bookmarkThrottle, throttleByUser))
  async removeBookmark(ctx: RouterContext): Promise<void> {
    await removePlaylistBookmark({
      userId: ctx.session!.user.id,
      playlistId: getPlaylistId(ctx),
    })
    ctx.status = 204
  }

  @httpPost('/:playlistId/reports')
  @httpBefore(ensureLoggedIn, throttleMiddleware(reportPlaylistThrottle, throttleByUser))
  async reportPlaylist(ctx: RouterContext): Promise<void> {
    const playlistId = getPlaylistId(ctx)
    const {
      body: { details },
    } = validateRequest(ctx, {
      body: Joi.object<ReportSharedPlaylistRequest>({
        details: Joi.string().trim().allow('').max(MAX_PLAYLIST_REPORT_DETAILS_LENGTH),
      }),
    })

    const userId = ctx.session!.user.id
    if (await this.restrictionService.isRestricted(userId, RestrictionKind.Reporting)) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.ReportingRestricted,
        'restricted from reporting',
      )
    }
    const playlist = await findSharedPlaylist(playlistId)
    if (!playlist) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    if (playlist.createdBy === undefined || playlist.createdBy === userId) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.CannotReport,
        'cannot report own or league playlist',
      )
    }

    const created = await createSharedPlaylistReport({
      playlistId,
      reporterId: userId,
      details: details || undefined,
    })
    if (!created) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.AlreadyReported,
        'playlist already reported',
      )
    }
    this.adminReportCountsService.refresh('playlistReports')
    ctx.status = 204
  }

  @httpGet('/leagues/:leagueId')
  @httpBefore(ensureLoggedIn, checkAllPermissions('manageLeagues'))
  async getLeaguePlaylist(ctx: RouterContext): Promise<GetLeaguePlaylistResponse> {
    const playlist = await findLeaguePlaylist(getLeagueId(ctx))
    return { playlist: playlist ? toSharedPlaylistJson(playlist) : undefined }
  }

  @httpPut('/leagues/:leagueId')
  @httpBefore(ensureLoggedIn, checkAllPermissions('manageLeagues'))
  async publishLeaguePlaylist(ctx: RouterContext): Promise<GetLeaguePlaylistResponse> {
    return await this.changeLeaguePlaylistPublic(getLeagueId(ctx), true)
  }

  @httpDelete('/leagues/:leagueId')
  @httpBefore(ensureLoggedIn, checkAllPermissions('manageLeagues'))
  async unpublishLeaguePlaylist(ctx: RouterContext): Promise<GetLeaguePlaylistResponse> {
    return await this.changeLeaguePlaylistPublic(getLeagueId(ctx), false)
  }

  private async changeLeaguePlaylistPublic(
    leagueId: LeagueId,
    isPublic: boolean,
  ): Promise<GetLeaguePlaylistResponse> {
    await setLeaguePlaylistPublic(leagueId, isPublic)
    const playlist = await findLeaguePlaylist(leagueId)
    if (!playlist) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'league not found')
    }
    return { playlist: toSharedPlaylistJson(playlist) }
  }

  @httpPut('/leagues/:leagueId/bookmark')
  @httpBefore(ensureLoggedIn, throttleMiddleware(bookmarkThrottle, throttleByUser))
  async bookmarkLeaguePlaylist(ctx: RouterContext): Promise<BookmarkLeaguePlaylistResponse> {
    const leagueId = getLeagueId(ctx)
    const userId = ctx.session!.user.id
    if ((await countBookmarkedPlaylists(userId)) >= MAX_BOOKMARKED_PLAYLISTS) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.TooManyBookmarks,
        'too many bookmarked playlists',
      )
    }

    await ensureLeaguePlaylist(leagueId)
    const playlist = await findLeaguePlaylist(leagueId)
    if (!playlist) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'league not found')
    }
    await addPlaylistBookmark({ userId, playlistId: playlist.id })
    return { playlist: toSharedPlaylistJson(playlist) }
  }

  @httpGet('/admin/reports')
  @httpBefore(ensureLoggedIn, checkAllPermissions('manageGameReports'))
  async listReports(ctx: RouterContext): Promise<ListSharedPlaylistReportsResponse> {
    const reports = await listUnresolvedSharedPlaylistReports({ limit: REPORTS_LIMIT })
    const users = await findUsersById(
      Array.from(new Set(reports.flatMap(r => [r.reportedUserId, r.reporterId]))),
    )
    return { reports: reports.map(r => ({ ...r, createdAt: Number(r.createdAt) })), users }
  }

  @httpPost('/admin/reports/:reportId/resolve')
  @httpBefore(ensureLoggedIn, checkAllPermissions('manageGameReports'))
  async resolveReport(ctx: RouterContext): Promise<void> {
    const {
      params: { reportId },
      body: { resolution },
    } = validateRequest(ctx, {
      params: Joi.object<{ reportId: string }>({ reportId: Joi.string().uuid().required() }),
      body: Joi.object<ResolveSharedPlaylistReportRequest>({
        resolution: Joi.valid(...Object.values(SharedPlaylistReportResolution)).required(),
      }),
    })

    const resolved = await resolveSharedPlaylistReport({
      reportId,
      resolverId: ctx.session!.user.id,
      resolution,
    })
    if (!resolved) {
      throw new SharedPlaylistError(
        SharedPlaylistErrorCode.ReportNotFound,
        'no unresolved report found',
      )
    }
    this.adminReportCountsService.refresh('playlistReports')
    ctx.status = 204
  }

  @httpDelete('/:playlistId')
  @httpBefore(ensureLoggedIn, throttleMiddleware(deletePlaylistThrottle, throttleByUser))
  async deletePlaylist(ctx: RouterContext): Promise<void> {
    const deleted = await deleteSharedPlaylist({
      id: getPlaylistId(ctx),
      createdBy: ctx.session!.user.id,
    })
    if (!deleted) {
      throw new SharedPlaylistError(SharedPlaylistErrorCode.NotFound, 'playlist not found')
    }
    ctx.status = 204
  }
}
