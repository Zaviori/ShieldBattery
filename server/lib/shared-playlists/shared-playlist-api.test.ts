import Router from '@koa/router'
import got, { Method } from 'got'
import Koa from 'koa'
import koaBody from 'koa-body'
import { Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { GameSource } from '../../../common/games/configuration'
import { GameRecord } from '../../../common/games/games'
import { makeLeagueId } from '../../../common/leagues/leagues'
import { LobbyVisibility } from '../../../common/lobbies/lobby-visibility'
import { encodePrettyId } from '../../../common/pretty-id'
import {
  MAX_BOOKMARKED_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_PLAYLIST_PAGE_LENGTH,
  MAX_PLAYLIST_PLAYER_FILTERS,
  MAX_PLAYLIST_REPORT_DETAILS_LENGTH,
  MAX_SHARED_PLAYLIST_GAMES,
  SharedPlaylistErrorCode,
  SharedPlaylistReportResolution,
} from '../../../common/shared-playlists'
import { asMockedFunction } from '../../../common/testing/mocks'
import { RestrictionKind } from '../../../common/users/restrictions'
import { makeSbUserId, SbUserId } from '../../../common/users/sb-user-id'
import { AdminReportCountsService } from '../admin/admin-report-counts-service'
import { errorPayloadMiddleware } from '../errors/error-payload-middleware'
import { getGameListSideData } from '../games/game-list-data'
import { getGameRecords } from '../games/game-models'
import { applyApiRoutes } from '../http/http-api'
import { getSavedSeriesOfGames } from '../lobbies/saved-lobby-series-models'
import { getBestReplaysForGames } from '../replays/replay-models'
import { ReplayService } from '../replays/replay-service'
import { RestrictionService } from '../users/restriction-service'
import { findUserById, findUsersById } from '../users/user-model'
import { SharedPlaylistApi, toGameSeriesJson } from './shared-playlist-api'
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

const rateLimitWithWait = vi.hoisted(() => vi.fn())
vi.mock('../throttle/create-throttle', () => ({ default: () => ({ rateLimitWithWait }) }))
vi.mock('../admin/admin-report-counts-service', () => ({ AdminReportCountsService: class {} }))
vi.mock('../games/game-models', () => ({ getGameRecords: vi.fn() }))
vi.mock('../games/game-list-data', () => ({ getGameListSideData: vi.fn() }))
vi.mock('../replays/replay-models', () => ({ getBestReplaysForGames: vi.fn() }))
vi.mock('../users/user-model', () => ({ findUserById: vi.fn(), findUsersById: vi.fn() }))
vi.mock('./shared-playlist-models', () => ({
  addPlaylistBookmark: vi.fn(),
  changeSharedPlaylistSettings: vi.fn(),
  countBookmarkedPlaylists: vi.fn(),
  createSharedPlaylist: vi.fn(),
  deleteSharedPlaylist: vi.fn(),
  ensureLeaguePlaylist: vi.fn(),
  findLeaguePlaylist: vi.fn(),
  findSharedPlaylist: vi.fn(),
  getBookmarkedPlaylists: vi.fn(),
  getPublicPlaylists: vi.fn(),
  getSeriesLengths: vi.fn(),
  getAddedSeries: vi.fn(),
  getSharedPlaylistGameIds: vi.fn(),
  removePlaylistBookmark: vi.fn(),
  setLeaguePlaylistPublic: vi.fn(),
  setSeriesLength: vi.fn(),
  updateSharedPlaylist: vi.fn(),
}))
vi.mock('../lobbies/saved-lobby-series-models', () => ({ getSavedSeriesOfGames: vi.fn() }))
vi.mock('./shared-playlist-report-models', () => ({
  createSharedPlaylistReport: vi.fn(),
  listUnresolvedSharedPlaylistReports: vi.fn(),
  resolveSharedPlaylistReport: vi.fn(),
}))

const OWNER = { id: makeSbUserId(1), name: 'owner', created: 0 }
const VIEWER = { id: makeSbUserId(2), name: 'viewer', created: 0 }
const ALL_USERS = [OWNER, VIEWER]

const LEAGUE_ID = makeLeagueId('22222222-2222-4222-8222-222222222222')
const PLAYLIST_ID = '11111111-1111-4111-8111-111111111111'
const PRETTY_ID = encodePrettyId(PLAYLIST_ID)
const REPORT_ID = '33333333-3333-4333-8333-333333333333'

/** A matchmaking game, whose replay anyone can watch. */
const RANKED_GAME = '00000000-0000-4000-8000-000000000001'
/** A game in an unlisted lobby that only `OWNER` played in. */
const PRIVATE_GAME = '00000000-0000-4000-8000-000000000002'
/** A matchmaking game that nobody uploaded a replay of. */
const GAME_WITHOUT_REPLAY = '00000000-0000-4000-8000-000000000003'
const UNKNOWN_GAME = '00000000-0000-4000-8000-000000000009'

function makeGame(id: string, config: object): GameRecord {
  return {
    id,
    startTime: new Date(1000),
    mapId: 'map',
    config: { ...config, teams: [[{ id: OWNER.id, race: 'p', isComputer: false }]] },
    gameLength: 60000,
    results: null,
  } as unknown as GameRecord
}

const UNLISTED: LobbyVisibility = 'unlisted'
const GAMES = [
  makeGame(RANKED_GAME, { gameSource: GameSource.Matchmaking }),
  makeGame(PRIVATE_GAME, {
    gameSource: GameSource.Lobby,
    gameSourceExtra: { visibility: UNLISTED },
  }),
  makeGame(GAME_WITHOUT_REPLAY, { gameSource: GameSource.Matchmaking }),
]

const PLAYLIST: SharedPlaylist = {
  id: PLAYLIST_ID,
  name: 'PvT examples',
  createdBy: OWNER.id,
  createdAt: new Date(1000),
  updatedAt: new Date(2000),
  isPublic: false,
  hideResults: false,
  hasSeries: false,
}
const LEAGUE_PLAYLIST: SharedPlaylist = {
  ...PLAYLIST,
  name: 'Sample Cup',
  createdBy: undefined,
  leagueId: LEAGUE_ID,
  isPublic: true,
  hideResults: true,
}

const isRestricted = vi.fn()
const refreshReportCounts = vi.fn()

let server: Server
let baseUrl: string

beforeAll(async () => {
  const app = new Koa()
  const router = new Router()
  applyApiRoutes(
    router,
    new SharedPlaylistApi(
      {} as ReplayService,
      { isRestricted } as unknown as RestrictionService,
      { refresh: refreshReportCounts } as unknown as AdminReportCountsService,
    ),
  )
  app.use(errorPayloadMiddleware())
  app.use(koaBody())
  app.use(async (ctx, next) => {
    const userId = ctx.get('x-test-user')
    if (userId) {
      const permission = ctx.get('x-test-permission')
      ctx.session = {
        user: { id: Number(userId) },
        permissions: permission ? { [permission]: true } : {},
      } as any
    }
    await next()
  })
  app.use(router.routes()).use(router.allowedMethods())
  server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/1/shared-playlists`
})

afterAll(
  () => new Promise<void>((resolve, reject) => server.close(e => (e ? reject(e) : resolve()))),
)

beforeEach(() => {
  vi.resetAllMocks()
  rateLimitWithWait.mockResolvedValue({ limited: false, waitMs: 0 })
  isRestricted.mockResolvedValue(false)
  asMockedFunction(findUserById).mockImplementation(async id => ALL_USERS.find(u => u.id === id))
  asMockedFunction(findUsersById).mockImplementation(async ids =>
    ALL_USERS.filter(u => ids.includes(u.id)),
  )
  asMockedFunction(getSavedSeriesOfGames).mockResolvedValue([])
  asMockedFunction(getGameRecords).mockImplementation(async ids =>
    ids.map(id => GAMES.find(g => g.id === id)).filter(g => g !== undefined),
  )
  asMockedFunction(getBestReplaysForGames).mockImplementation(
    async ids => new Map(ids.filter(id => id !== GAME_WITHOUT_REPLAY).map(id => [id, {} as any])),
  )
  asMockedFunction(getGameListSideData).mockResolvedValue({ users: [], maps: [], replays: [] })
  asMockedFunction(findSharedPlaylist).mockImplementation(async id =>
    id === PLAYLIST_ID ? PLAYLIST : undefined,
  )
})

interface RequestOptions {
  /** The user to make the request as, or `null` for someone that's logged out. */
  as?: SbUserId | null
  permission?: string
  json?: unknown
}

async function request(
  method: Method,
  path: string,
  { as = OWNER.id, permission = '', json }: RequestOptions = {},
): Promise<{ status: number; body: any }> {
  const response = await got(`${baseUrl}${path}`, {
    method,
    headers: as !== null ? { 'x-test-user': String(as), 'x-test-permission': permission } : {},
    json: json as any,
    throwHttpErrors: false,
    retry: { limit: 0 },
  })
  const isJson = response.headers['content-type']?.includes('json')
  return {
    status: response.statusCode,
    body: isJson ? JSON.parse(response.body) : response.body,
  }
}

describe('shared-playlists/shared-playlist-api', () => {
  describe('authorization', () => {
    test.each<[Method, string]>([
      ['POST', ''],
      ['GET', '/bookmarks'],
      ['PUT', `/${PRETTY_ID}`],
      ['PATCH', `/${PRETTY_ID}/settings`],
      ['PUT', `/${PRETTY_ID}/series-length`],
      ['PUT', `/${PRETTY_ID}/bookmark`],
      ['DELETE', `/${PRETTY_ID}/bookmark`],
      ['POST', `/${PRETTY_ID}/reports`],
      ['DELETE', `/${PRETTY_ID}`],
      ['GET', `/leagues/${LEAGUE_ID}`],
      ['PUT', `/leagues/${LEAGUE_ID}`],
      ['DELETE', `/leagues/${LEAGUE_ID}`],
      ['PUT', `/leagues/${LEAGUE_ID}/bookmark`],
      ['GET', '/admin/reports'],
      ['POST', `/admin/reports/${REPORT_ID}/resolve`],
    ])('%s %s requires a session', async (method, path) => {
      expect((await request(method, path, { as: null })).status).toBe(401)
    })

    test.each<[Method, string, string]>([
      ['GET', `/leagues/${LEAGUE_ID}`, 'manageGameReports'],
      ['PUT', `/leagues/${LEAGUE_ID}`, 'manageGameReports'],
      ['DELETE', `/leagues/${LEAGUE_ID}`, 'manageGameReports'],
      ['GET', '/admin/reports', 'manageLeagues'],
      ['POST', `/admin/reports/${REPORT_ID}/resolve`, 'manageLeagues'],
    ])('%s %s refuses staff with only %s', async (method, path, permission) => {
      expect((await request(method, path)).status).toBe(403)
      expect((await request(method, path, { permission })).status).toBe(403)

      expect(setLeaguePlaylistPublic).not.toHaveBeenCalled()
      expect(resolveSharedPlaylistReport).not.toHaveBeenCalled()
    })
  })

  test.each<[Method, string, unknown]>([
    ['GET', '', undefined],
    ['GET', `/${PRETTY_ID}`, undefined],
    ['GET', `/${PRETTY_ID}/summary`, undefined],
    ['POST', '', {}],
    ['PUT', `/${PRETTY_ID}`, {}],
    ['PATCH', `/${PRETTY_ID}/settings`, {}],
    ['PUT', `/${PRETTY_ID}/bookmark`, undefined],
    ['POST', `/${PRETTY_ID}/reports`, {}],
    ['DELETE', `/${PRETTY_ID}`, undefined],
  ])('%s %s is throttled', async (method, path, json) => {
    rateLimitWithWait.mockResolvedValue({ limited: true, waitMs: 1000 })
    expect((await request(method, path, { json })).status).toBe(429)
  })

  describe('POST /', () => {
    const REQUEST = {
      name: 'PvT examples',
      gameIds: [RANKED_GAME],
      series: [],
      isPublic: true,
      hideResults: true,
      hasSeries: false,
    }

    beforeEach(() => {
      asMockedFunction(createSharedPlaylist).mockResolvedValue(PLAYLIST)
    })

    test('creates a playlist for the current user', async () => {
      const { status, body } = await request('POST', '', {
        json: { ...REQUEST, name: '  PvT examples ' },
      })

      expect(status).toBe(200)
      expect(body).toMatchObject({ playlist: { id: PLAYLIST_ID, updatedAt: 2000 }, gameCount: 1 })
      expect(createSharedPlaylist).toHaveBeenCalledWith({ ...REQUEST, createdBy: OWNER.id })
    })

    test("leaves out games that don't exist or that the user can't access", async () => {
      const gameIds = [PRIVATE_GAME, UNKNOWN_GAME, RANKED_GAME]
      await request('POST', '', { as: VIEWER.id, json: { ...REQUEST, gameIds } })
      expect(createSharedPlaylist).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameIds: [RANKED_GAME] }),
      )

      await request('POST', '', { json: { ...REQUEST, gameIds } })
      expect(createSharedPlaylist).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameIds: [PRIVATE_GAME, RANKED_GAME] }),
      )
    })

    test("leaves those games out of their series, and series that don't have any others", async () => {
      const mixed = { id: PLAYLIST_ID, bestOf: 3, gameIds: [PRIVATE_GAME, RANKED_GAME] }
      const hidden = { id: UNKNOWN_GAME, bestOf: 3, gameIds: [PRIVATE_GAME] }
      const json = {
        ...REQUEST,
        gameIds: [PRIVATE_GAME, RANKED_GAME],
        series: [mixed, hidden],
      }
      await request('POST', '', { as: VIEWER.id, json })
      expect(createSharedPlaylist).toHaveBeenLastCalledWith(
        expect.objectContaining({ series: [{ ...mixed, gameIds: [RANKED_GAME] }] }),
      )
    })

    test.each([
      ['no length', { id: PLAYLIST_ID, bestOf: 0, gameIds: [RANKED_GAME] }],
      ['a length past the longest', { id: PLAYLIST_ID, bestOf: 100, gameIds: [RANKED_GAME] }],
      ['an unknown format', { id: PLAYLIST_ID, bestOf: 3, playAll: false, gameIds: [RANKED_GAME] }],
      ['no games', { id: PLAYLIST_ID, bestOf: 3, gameIds: [] }],
      ['an invalid id', { id: 'series', bestOf: 3, gameIds: [RANKED_GAME] }],
    ])('refuses series with %s', async (_, series) => {
      const { status } = await request('POST', '', { json: { ...REQUEST, series: [series] } })
      expect(status).toBe(400)
      expect(createSharedPlaylist).not.toHaveBeenCalled()
    })

    test('keeps games whose replay may still be uploading, without counting them', async () => {
      const gameIds = [RANKED_GAME, GAME_WITHOUT_REPLAY]
      const { body } = await request('POST', '', { json: { ...REQUEST, gameIds } })

      expect(body.gameCount).toBe(1)
      expect(createSharedPlaylist).toHaveBeenCalledWith(expect.objectContaining({ gameIds }))
    })

    test('refuses games if none of them have a replay', async () => {
      const { status, body } = await request('POST', '', {
        json: { ...REQUEST, gameIds: [GAME_WITHOUT_REPLAY, UNKNOWN_GAME] },
      })

      expect(status).toBe(400)
      expect(body.code).toBe(SharedPlaylistErrorCode.NoShareableGames)
      expect(createSharedPlaylist).not.toHaveBeenCalled()
    })

    test('creates a playlist without games', async () => {
      const { status, body } = await request('POST', '', { json: { ...REQUEST, gameIds: [] } })

      expect(status).toBe(200)
      expect(body.gameCount).toBe(0)
      expect(createSharedPlaylist).toHaveBeenCalledWith(expect.objectContaining({ gameIds: [] }))
    })

    test.each([
      ['an empty name', { name: '  ' }],
      ['a name that is too long', { name: 'a'.repeat(MAX_PLAYLIST_NAME_LENGTH + 1) }],
      ['the same game twice', { gameIds: [RANKED_GAME, RANKED_GAME] }],
      ['an invalid game id', { gameIds: ['1'] }],
      [
        'too many games',
        {
          gameIds: Array.from(
            { length: MAX_SHARED_PLAYLIST_GAMES + 1 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          ),
        },
      ],
    ])('refuses %s', async (_, invalid) => {
      expect((await request('POST', '', { json: { ...REQUEST, ...invalid } })).status).toBe(400)
      expect(createSharedPlaylist).not.toHaveBeenCalled()
    })
  })

  describe('GET /', () => {
    const publicPlaylist = (
      overrides: Partial<SharedPlaylist & { embedsSeries: boolean }> = {},
    ) => ({
      ...PLAYLIST,
      isPublic: true,
      replayCount: 5,
      embedsSeries: false,
      ...overrides,
    })

    test('lists public playlists with their creators, also while logged out', async () => {
      asMockedFunction(getPublicPlaylists).mockResolvedValue([
        publicPlaylist(),
        { ...LEAGUE_PLAYLIST, replayCount: 8, embedsSeries: false },
      ])
      const { status, body } = await request('GET', '', { as: null })

      expect(status).toBe(200)
      expect(body.playlists.map((p: any) => [p.name, p.replayCount])).toEqual([
        ['PvT examples', 5],
        ['Sample Cup', 8],
      ])
      expect(body.users).toEqual([OWNER])
      expect(body.hasMore).toBe(false)
    })

    test("doesn't give away the length of series with hidden results", async () => {
      asMockedFunction(getPublicPlaylists).mockResolvedValue([
        publicPlaylist({ hideResults: true, hasSeries: true }),
        publicPlaylist({ hideResults: true, embedsSeries: true }),
        publicPlaylist({ hideResults: true }),
        publicPlaylist({ hideResults: false, hasSeries: true, embedsSeries: true }),
      ])
      const { body } = await request('GET', '')

      expect(body.playlists.map((p: any) => p.replayCount)).toEqual([undefined, undefined, 5, 5])
    })

    test('splits the player names', async () => {
      asMockedFunction(getPublicPlaylists).mockResolvedValue([])
      await request('GET', `?name=cup&players=${encodeURIComponent(' alice, ,bob,')}`)
      expect(getPublicPlaylists).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'cup', playerNames: ['alice', 'bob'], offset: 0 }),
      )

      const names = Array.from({ length: MAX_PLAYLIST_PLAYER_FILTERS + 3 }, (_, i) => `p${i}`)
      await request('GET', `?players=${names.join(',')}`)
      expect(getPublicPlaylists).toHaveBeenLastCalledWith(
        expect.objectContaining({ playerNames: names.slice(0, MAX_PLAYLIST_PLAYER_FILTERS) }),
      )
    })

    test('says whether there are more, without returning the extra one', async () => {
      asMockedFunction(getPublicPlaylists).mockImplementation(async ({ limit }) =>
        Array.from({ length: limit }, () => publicPlaylist()),
      )
      const { body } = await request('GET', '')

      const { limit } = asMockedFunction(getPublicPlaylists).mock.calls[0][0]
      expect(body.playlists).toHaveLength(limit - 1)
      expect(body.hasMore).toBe(true)
    })

    test.each(['offset=-1', 'offset=1.5', 'offset=10001', 'leagueId=cup'])(
      'refuses %s',
      async query => {
        expect((await request('GET', `?${query}`)).status).toBe(400)
        expect(getPublicPlaylists).not.toHaveBeenCalled()
      },
    )
  })

  describe('GET /:playlistId', () => {
    beforeEach(() => {
      asMockedFunction(getSharedPlaylistGameIds).mockResolvedValue([
        PRIVATE_GAME,
        RANKED_GAME,
        GAME_WITHOUT_REPLAY,
      ])
      asMockedFunction(getAddedSeries).mockResolvedValue([])
    })

    test("doesn't reveal games in added series that the user can't access", async () => {
      asMockedFunction(getAddedSeries).mockResolvedValue([
        { id: 'mixed', bestOf: 3, gameIds: [PRIVATE_GAME, RANKED_GAME] },
        { id: 'hidden', bestOf: 5, gameIds: [PRIVATE_GAME, GAME_WITHOUT_REPLAY] },
      ])
      const { body } = await request('GET', `/${PRETTY_ID}`, { as: VIEWER.id })
      expect(body.addedSeries).toEqual([{ id: 'mixed', bestOf: 3, gameIds: [RANKED_GAME] }])
    })

    test.each([
      ['a player of a private game', OWNER.id, [PRIVATE_GAME, RANKED_GAME], 0],
      ['someone else', VIEWER.id, [RANKED_GAME], 1],
      ['someone who is logged out', null, [RANKED_GAME], 1],
    ])('only returns the games that %s can access', async (_, as, gameIds, hiddenCount) => {
      const { body } = await request('GET', `/${PRETTY_ID}`, { as })

      expect(body.games.games.map((g: any) => g.id)).toEqual(gameIds)
      expect(body.hiddenCount).toBe(hiddenCount)
      // The players and replays of the others must not be in the response either.
      const sideDataGames = asMockedFunction(getGameListSideData).mock.calls[0][0].games
      expect(sideDataGames.map(g => g.id)).toEqual(gameIds)
    })

    test.each([true, false])('returns the page and the series (hasSeries: %s)', async hasSeries => {
      asMockedFunction(findSharedPlaylist).mockResolvedValue({
        ...PLAYLIST,
        hasSeries,
        page: '# Guide',
      })
      asMockedFunction(getSeriesLengths).mockResolvedValue([[RANKED_GAME, 5]])
      asMockedFunction(getSavedSeriesOfGames).mockResolvedValue([
        {
          id: 'series',
          title: 'Final',
          length: 4,
          playAll: true,
          sides: [[OWNER.id], [VIEWER.id]],
          sideNames: ['Top', null],
          games: [
            { gameId: RANKED_GAME, players: [[OWNER.id], [VIEWER.id]], status: 'won', winner: 0 },
            { resultId: 'forfeit', status: 'won', winner: 1 },
            { gameId: UNKNOWN_GAME, players: [[OWNER.id], [VIEWER.id]], status: 'noWinner' },
          ],
          startedAt: 1000,
        },
      ])
      const { body } = await request('GET', `/${PRETTY_ID}`)

      expect(body.page).toBe('# Guide')
      expect(body.seriesLengths).toEqual([[RANKED_GAME, 5]])
      // The series' games that aren't in the playlist are left out.
      expect(body.savedSeries).toEqual([
        {
          id: 'series',
          bestOf: 4,
          playAll: true,
          gameIds: [RANKED_GAME],
          title: 'Final',
          sides: [[OWNER.id], [VIEWER.id]],
          sideNames: ['Top', null],
        },
      ])
      // Asking about the games that were left out would reveal that they exist.
      expect(asMockedFunction(getSavedSeriesOfGames).mock.lastCall![0]).toEqual(
        body.games.games.map((game: { id: string }) => game.id),
      )
      expect(body.creator).toEqual(OWNER)
    })

    test.each(['', '/summary'])(
      "returns 404 for a playlist that doesn't exist (GET /:playlistId%s)",
      async suffix => {
        for (const id of [encodePrettyId(UNKNOWN_GAME), PLAYLIST_ID, 'nonsense']) {
          const { status, body } = await request('GET', `/${id}${suffix}`)
          expect(status).toBe(404)
          expect(body.code).toBe(SharedPlaylistErrorCode.NotFound)
        }
        // Ids in any other form than the one in links never make it to the database.
        expect(findSharedPlaylist).toHaveBeenCalledTimes(1)
      },
    )

    test('returns only the playlist itself in its summary', async () => {
      asMockedFunction(findSharedPlaylist).mockResolvedValue({ ...PLAYLIST, page: '# Guide' })
      const { status, body } = await request('GET', `/${PRETTY_ID}/summary`, { as: null })

      expect(status).toBe(200)
      expect(body).toEqual({ playlist: { ...PLAYLIST, createdAt: 1000, updatedAt: 2000 } })
    })
  })

  describe('changing a playlist', () => {
    const CONTENT = { name: 'New name', gameIds: [PRIVATE_GAME, RANKED_GAME] }

    beforeEach(() => {
      const isOwner = async ({ createdBy }: { createdBy: SbUserId }) => createdBy === OWNER.id
      asMockedFunction(updateSharedPlaylist).mockImplementation(isOwner)
      asMockedFunction(changeSharedPlaylistSettings).mockImplementation(isOwner)
      asMockedFunction(setSeriesLength).mockImplementation(isOwner)
      asMockedFunction(deleteSharedPlaylist).mockImplementation(isOwner)
    })

    test.each<[Method, string, unknown]>([
      ['PUT', '', CONTENT],
      ['PATCH', '/settings', { isPublic: true }],
      ['PUT', '/series-length', { gameId: RANKED_GAME, bestOf: 5 }],
      ['DELETE', '', undefined],
    ])('only works for its creator (%s /:playlistId%s)', async (method, suffix, json) => {
      const path = `/${PRETTY_ID}${suffix}`
      expect((await request(method, path, { json })).status).toBe(204)

      const refused = await request(method, path, { as: VIEWER.id, json })
      expect(refused.status).toBe(404)
      expect(refused.body.code).toBe(SharedPlaylistErrorCode.NotFound)
    })

    test("leaves out games that the user can't access", async () => {
      await request('PUT', `/${PRETTY_ID}`, { json: CONTENT })
      expect(updateSharedPlaylist).toHaveBeenLastCalledWith({
        ...CONTENT,
        series: [],
        id: PLAYLIST_ID,
        createdBy: OWNER.id,
      })

      await request('PUT', `/${PRETTY_ID}`, { as: VIEWER.id, json: CONTENT })
      expect(updateSharedPlaylist).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameIds: [RANKED_GAME] }),
      )
    })

    test('changes only the given settings', async () => {
      await request('PATCH', `/${PRETTY_ID}/settings`, { json: { page: ' # Guide ' } })
      expect(changeSharedPlaylistSettings).toHaveBeenLastCalledWith({
        id: PLAYLIST_ID,
        createdBy: OWNER.id,
        isPublic: undefined,
        hideResults: undefined,
        hasSeries: undefined,
        page: '# Guide',
      })
    })

    test('accepts an empty page, which removes it', async () => {
      const response = await request('PATCH', `/${PRETTY_ID}/settings`, { json: { page: '' } })
      expect(response.status).toBe(204)
      expect(changeSharedPlaylistSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: '' }),
      )
    })

    test('accepts null as the length of a series, which resets it', async () => {
      const { status } = await request('PUT', `/${PRETTY_ID}/series-length`, {
        json: { gameId: RANKED_GAME, bestOf: null },
      })
      expect(status).toBe(204)
      expect(setSeriesLength).toHaveBeenCalledWith(expect.objectContaining({ bestOf: null }))
    })

    test.each<[string, Method, string, unknown]>([
      ['no settings', 'PATCH', '/settings', {}],
      ["a setting that doesn't exist", 'PATCH', '/settings', { leagueId: LEAGUE_ID }],
      [
        'a page that is too long',
        'PATCH',
        '/settings',
        { page: 'a'.repeat(MAX_PLAYLIST_PAGE_LENGTH + 1) },
      ],
      ['an even series length', 'PUT', '/series-length', { gameId: RANKED_GAME, bestOf: 4 }],
      ['a series that is too long', 'PUT', '/series-length', { gameId: RANKED_GAME, bestOf: 11 }],
    ])('refuses %s', async (_, method, suffix, json) => {
      expect((await request(method, `/${PRETTY_ID}${suffix}`, { json })).status).toBe(400)
      expect(changeSharedPlaylistSettings).not.toHaveBeenCalled()
      expect(setSeriesLength).not.toHaveBeenCalled()
    })
  })

  describe('bookmarks', () => {
    beforeEach(() => {
      asMockedFunction(countBookmarkedPlaylists).mockResolvedValue(0)
    })

    test("lists the current user's bookmarks", async () => {
      asMockedFunction(getBookmarkedPlaylists).mockResolvedValue([LEAGUE_PLAYLIST])
      const { body } = await request('GET', '/bookmarks', { as: VIEWER.id })

      expect(getBookmarkedPlaylists).toHaveBeenCalledWith(VIEWER.id)
      expect(body.playlists).toEqual([
        expect.objectContaining({ name: 'Sample Cup', leagueId: LEAGUE_ID }),
      ])
    })

    test.each([
      ["someone else's", VIEWER.id],
      ["one's own", OWNER.id],
    ])('can be made of %s playlist', async (_, as) => {
      expect((await request('PUT', `/${PRETTY_ID}/bookmark`, { as })).status).toBe(204)
      expect(addPlaylistBookmark).toHaveBeenCalledWith({ userId: as, playlistId: PLAYLIST_ID })
    })

    test("can't be made of a playlist that doesn't exist", async () => {
      const path = `/${encodePrettyId(UNKNOWN_GAME)}/bookmark`
      expect((await request('PUT', path)).status).toBe(404)
      expect(addPlaylistBookmark).not.toHaveBeenCalled()
    })

    test('are limited in number', async () => {
      asMockedFunction(countBookmarkedPlaylists).mockResolvedValue(MAX_BOOKMARKED_PLAYLISTS)
      const { status, body } = await request('PUT', `/${PRETTY_ID}/bookmark`)

      expect(status).toBe(409)
      expect(body.code).toBe(SharedPlaylistErrorCode.TooManyBookmarks)
      expect(addPlaylistBookmark).not.toHaveBeenCalled()
    })

    test('can be removed', async () => {
      const response = await request('DELETE', `/${PRETTY_ID}/bookmark`, { as: VIEWER.id })
      expect(response.status).toBe(204)
      expect(removePlaylistBookmark).toHaveBeenCalledWith({
        userId: VIEWER.id,
        playlistId: PLAYLIST_ID,
      })
    })
  })

  describe('reports', () => {
    const PATH = `/${PRETTY_ID}/reports`

    beforeEach(() => {
      asMockedFunction(createSharedPlaylistReport).mockResolvedValue(true)
    })

    test('are stored, and update the counts that admins see', async () => {
      const json = { details: ' rude ' }
      expect((await request('POST', PATH, { as: VIEWER.id, json })).status).toBe(204)

      expect(createSharedPlaylistReport).toHaveBeenCalledWith({
        playlistId: PLAYLIST_ID,
        reporterId: VIEWER.id,
        details: 'rude',
      })
      expect(refreshReportCounts).toHaveBeenCalledWith('playlistReports')
    })

    test.each([
      ["one's own playlist", PLAYLIST, OWNER.id],
      ["a league's playlist", LEAGUE_PLAYLIST, VIEWER.id],
    ])('are refused for %s', async (_, playlist, as) => {
      asMockedFunction(findSharedPlaylist).mockResolvedValue(playlist)
      const { status, body } = await request('POST', PATH, { as, json: {} })

      expect(status).toBe(400)
      expect(body.code).toBe(SharedPlaylistErrorCode.CannotReport)
      expect(createSharedPlaylistReport).not.toHaveBeenCalled()
    })

    test('are refused from users that are restricted from reporting', async () => {
      isRestricted.mockImplementation(
        async (userId, kind) => userId === VIEWER.id && kind === RestrictionKind.Reporting,
      )
      const { status, body } = await request('POST', PATH, { as: VIEWER.id, json: {} })

      expect(status).toBe(403)
      expect(body.code).toBe(SharedPlaylistErrorCode.ReportingRestricted)
      expect(createSharedPlaylistReport).not.toHaveBeenCalled()
    })

    test("are refused while the user's last one is unresolved", async () => {
      asMockedFunction(createSharedPlaylistReport).mockResolvedValue(false)
      const { status, body } = await request('POST', PATH, { as: VIEWER.id, json: {} })

      expect(status).toBe(409)
      expect(body.code).toBe(SharedPlaylistErrorCode.AlreadyReported)
      expect(refreshReportCounts).not.toHaveBeenCalled()
    })

    test("can't have details that are too long", async () => {
      const json = { details: 'a'.repeat(MAX_PLAYLIST_REPORT_DETAILS_LENGTH + 1) }
      expect((await request('POST', PATH, { as: VIEWER.id, json })).status).toBe(400)
    })

    test('are listed with the users involved', async () => {
      asMockedFunction(listUnresolvedSharedPlaylistReports).mockResolvedValue([
        {
          id: REPORT_ID,
          playlistId: PLAYLIST_ID,
          currentName: 'PvT examples',
          reportedName: 'Old name',
          reportedUserId: OWNER.id,
          reporterId: VIEWER.id,
          createdAt: new Date(3000),
        },
      ])
      const { body } = await request('GET', '/admin/reports', { permission: 'manageGameReports' })

      expect(body.reports).toEqual([
        expect.objectContaining({ reportedName: 'Old name', createdAt: 3000 }),
      ])
      expect(body.users).toEqual([OWNER, VIEWER])
    })

    test('can be resolved once', async () => {
      const resolve = () =>
        request('POST', `/admin/reports/${REPORT_ID}/resolve`, {
          permission: 'manageGameReports',
          json: { resolution: SharedPlaylistReportResolution.Removed },
        })
      asMockedFunction(resolveSharedPlaylistReport)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)

      expect((await resolve()).status).toBe(204)
      expect(resolveSharedPlaylistReport).toHaveBeenCalledWith({
        reportId: REPORT_ID,
        resolverId: OWNER.id,
        resolution: SharedPlaylistReportResolution.Removed,
      })

      const second = await resolve()
      expect(second.status).toBe(404)
      expect(second.body.code).toBe(SharedPlaylistErrorCode.ReportNotFound)
      expect(refreshReportCounts).toHaveBeenCalledTimes(1)
    })
  })

  describe('league playlists', () => {
    const PATH = `/leagues/${LEAGUE_ID}`
    const permission = 'manageLeagues'

    test('can be published', async () => {
      asMockedFunction(findLeaguePlaylist).mockResolvedValue(LEAGUE_PLAYLIST)
      const { status, body } = await request('PUT', PATH, { permission })

      expect(status).toBe(200)
      expect(setLeaguePlaylistPublic).toHaveBeenCalledWith(LEAGUE_ID, true)
      expect(body.playlist).toMatchObject({ leagueId: LEAGUE_ID, name: 'Sample Cup' })
    })

    test("can't be published for a league that doesn't exist", async () => {
      asMockedFunction(findLeaguePlaylist).mockResolvedValue(undefined)
      expect((await request('PUT', PATH, { permission })).status).toBe(404)
    })

    test("are left out of the response until they're published or bookmarked", async () => {
      asMockedFunction(findLeaguePlaylist).mockResolvedValue(undefined)
      expect(await request('GET', PATH, { permission })).toEqual({ status: 200, body: {} })
    })

    test('can be unpublished, which keeps them for the people who bookmarked them', async () => {
      asMockedFunction(findLeaguePlaylist).mockResolvedValue({
        ...LEAGUE_PLAYLIST,
        isPublic: false,
      })
      const { status, body } = await request('DELETE', PATH, { permission })

      expect(status).toBe(200)
      expect(setLeaguePlaylistPublic).toHaveBeenCalledWith(LEAGUE_ID, false)
      expect(body.playlist).toMatchObject({ leagueId: LEAGUE_ID, isPublic: false })
    })

    describe('bookmarks', () => {
      const BOOKMARK_PATH = `${PATH}/bookmark`

      beforeEach(() => {
        asMockedFunction(countBookmarkedPlaylists).mockResolvedValue(0)
      })

      test('can be made by anyone, which makes the playlist if needed', async () => {
        asMockedFunction(findLeaguePlaylist).mockResolvedValue(LEAGUE_PLAYLIST)
        const { status, body } = await request('PUT', BOOKMARK_PATH, { as: VIEWER.id })

        expect(status).toBe(200)
        expect(ensureLeaguePlaylist).toHaveBeenCalledWith(LEAGUE_ID)
        expect(addPlaylistBookmark).toHaveBeenCalledWith({
          userId: VIEWER.id,
          playlistId: PLAYLIST_ID,
        })
        expect(body.playlist).toMatchObject({ leagueId: LEAGUE_ID, name: 'Sample Cup' })
        expect(setLeaguePlaylistPublic).not.toHaveBeenCalled()
      })

      test("can't be made for a league that doesn't exist", async () => {
        asMockedFunction(findLeaguePlaylist).mockResolvedValue(undefined)
        expect((await request('PUT', BOOKMARK_PATH)).status).toBe(404)
        expect(addPlaylistBookmark).not.toHaveBeenCalled()
      })

      test('are limited in number', async () => {
        asMockedFunction(countBookmarkedPlaylists).mockResolvedValue(MAX_BOOKMARKED_PLAYLISTS)
        const { status, body } = await request('PUT', BOOKMARK_PATH)

        expect(status).toBe(409)
        expect(body.code).toBe(SharedPlaylistErrorCode.TooManyBookmarks)
        expect(ensureLeaguePlaylist).not.toHaveBeenCalled()
        expect(addPlaylistBookmark).not.toHaveBeenCalled()
      })
    })
  })
})

describe('shared-playlists/toGameSeriesJson', () => {
  test('makes a series with no set length as long as the games played in it', () => {
    expect(
      toGameSeriesJson({
        id: 'series',
        sides: [[OWNER.id], [VIEWER.id]],
        games: [
          { gameId: 'game-1', players: [[OWNER.id], [VIEWER.id]], status: 'won', winner: 0 },
          { resultId: 'head-start', status: 'won', winner: 1 },
          { gameId: 'game-2', players: [[OWNER.id], [VIEWER.id]], status: 'notCounted' },
        ],
        outcome: { kind: 'drawn' },
        startedAt: 1000,
      }),
    ).toEqual({
      id: 'series',
      bestOf: 2,
      noSetLength: true,
      gameIds: ['game-1', 'game-2'],
      sides: [[OWNER.id], [VIEWER.id]],
    })
  })
})
