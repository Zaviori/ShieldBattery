import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { RemoteReplayGame } from '../../common/replays-library'
import { makeSbUserId } from '../../common/users/sb-user-id'
import { ReplayDb } from './replay-db'

// The app only ships the Windows addon. The default entrypoint has the same API, and finds the addon
// for whichever platform the tests run on.
vi.mock('better-sqlite3/win32-x64', async () => await import('better-sqlite3'))

const USER = makeSbUserId(1)
const OTHER_USER = makeSbUserId(2)
const SHARED_ID = '11111111-1111-4111-8111-111111111111'

describe('app/replay-library/replay-db/playlists', () => {
  let db: ReplayDb
  let playlistId: number

  /** Adds a replay to the library and the playlist. */
  function addReplay(name: string, sbGameId?: string, parseError = false): number {
    const id = indexReplay(name, sbGameId, parseError)
    db.addToPlaylist(playlistId, [id])
    return id
  }

  /** Adds a replay to the library only. */
  function indexReplay(name: string, sbGameId?: string, parseError = false): number {
    const path = `C:\\replays\\${name}.rep`
    db.upsertReplay({
      path,
      fileMtime: 1,
      fileSize: 1,
      contentHash: name,
      gameTime: 1000,
      mapName: 'Polypoid',
      gameType: 2,
      durationFrames: 1000,
      sbGameId,
      parseError,
      players: [],
      teamSize: null,
      matchup: null,
    })
    return db.getIdByPath(path)!
  }

  const getPlaylistEntries = () => db.query({ playlistId }).entries

  beforeEach(() => {
    db = new ReplayDb(':memory:')
    playlistId = db.createPlaylist('Best games')
  })

  afterEach(() => {
    db.close()
  })

  describe('games without a replay file', () => {
    const SERIES = { id: 'series', bestOf: 3 as const }

    function remoteGame(gameId: string): RemoteReplayGame {
      return {
        gameId,
        gameTime: 2000,
        mapName: 'Eclipse',
        gameType: 4,
        durationFrames: 24000,
        players: [USER, OTHER_USER].map((sbUserId, slot) => ({
          slot,
          team: slot + 1,
          name: `player-${sbUserId}`,
          race: 'p',
          isComputer: false,
          sbUserId,
        })),
      }
    }

    test('are listed in their playlist only', () => {
      addReplay('a', 'game-a')
      const game = remoteGame('game-b')
      db.addGamesToPlaylist(playlistId, [game])

      const [file, remote] = getPlaylistEntries()
      expect(file).toMatchObject({ sbGameId: 'game-a', isRemote: false, series: undefined })
      expect(remote).toMatchObject({
        sbGameId: 'game-b',
        isRemote: true,
        parseError: false,
        mapName: game.mapName,
        durationFrames: game.durationFrames,
        players: game.players,
      })
      expect(db.listPlaylists()[0].count).toBe(2)

      expect(db.query({}).entries.map(e => e.sbGameId)).toEqual(['game-a'])
      expect(db.getTotalIndexed()).toBe(1)
      expect(db.getAllPaths()).toHaveLength(1)
      // Otherwise the next scan would delete them, since there are no such files.
      expect(db.getExistingReplays().size).toBe(1)
      expect(db.findReplayIdByGameId('game-b')).toBeUndefined()
    })

    test('use the replay file if there is one already', () => {
      const id = indexReplay('a', 'game-a')
      db.addGamesToPlaylist(playlistId, [remoteGame('game-a')], SERIES)
      expect(getPlaylistEntries()).toEqual([
        expect.objectContaining({ id, isRemote: false, series: SERIES }),
      ])
    })

    test('keep their place, series and bookmark once there is a replay file', () => {
      db.addGamesToPlaylist(playlistId, [remoteGame('game-a'), remoteGame('game-b')], SERIES)
      db.setBookmarked([getPlaylistEntries()[0].id], true)
      const id = indexReplay('a', 'game-a')

      expect(getPlaylistEntries()).toEqual([
        expect.objectContaining({ id, sbGameId: 'game-a', isRemote: false, series: SERIES }),
        expect.objectContaining({ sbGameId: 'game-b', isRemote: true, series: SERIES }),
      ])
      expect(db.query({ bookmarked: true }).entries.map(e => e.id)).toEqual([id])
    })

    test('stay as they are if the replay file is broken', () => {
      db.addGamesToPlaylist(playlistId, [remoteGame('game-a')])
      indexReplay('a', 'game-a', true)
      expect(getPlaylistEntries().map(e => e.isRemote)).toEqual([true])
    })

    test('are not added twice, but can be put in a series afterwards', () => {
      const [gameB] = db.addGamesToPlaylist(playlistId, [remoteGame('game-b')])
      const added = db.addGamesToPlaylist(
        playlistId,
        [remoteGame('game-a'), remoteGame('game-b')],
        SERIES,
      )

      const entries = getPlaylistEntries()
      expect(entries.map(e => e.id)).toEqual([gameB, ...added])
      expect(added).toHaveLength(1)
      expect(entries.map(e => e.sbGameId)).toEqual(['game-b', 'game-a'])
      expect(entries.map(e => e.series)).toEqual([SERIES, SERIES])

      // Adding one of them by itself leaves the series as it is.
      expect(db.addGamesToPlaylist(playlistId, [remoteGame('game-a')])).toEqual([])
      expect(getPlaylistEntries()[1].series).toEqual(SERIES)
    })

    test('are forgotten once nothing holds them', () => {
      const other = db.createPlaylist('Other')
      const game = remoteGame('game-a')
      db.addGamesToPlaylist(playlistId, [game])
      db.addGamesToPlaylist(other, [game])
      const [{ id }] = getPlaylistEntries()
      db.setBookmarked([id], true)

      db.removeFromPlaylist(playlistId, [id])
      db.deletePlaylist(other)
      expect(db.query({ bookmarked: true }).total).toBe(1)

      db.setBookmarked([id], false)
      expect(() => db.addToPlaylist(playlistId, [id])).toThrow(/FOREIGN KEY/)
    })

    describe('copied from another playlist', () => {
      const getIds = () => getPlaylistEntries().map(e => e.id)
      const getSeries = (id: number) => db.query({ playlistId: id }).entries.map(e => e.series)
      let other: number

      beforeEach(() => {
        db.addGamesToPlaylist(playlistId, ['a', 'b', 'c'].map(remoteGame), SERIES)
        db.addGamesToPlaylist(playlistId, [remoteGame('single')])
        other = db.createPlaylist('Other')
      })

      test('stay in their series', () => {
        expect(db.addToPlaylist(other, getIds(), playlistId)).toEqual(getIds())
        expect(getSeries(other)).toEqual([SERIES, SERIES, SERIES, undefined])
        expect(getSeries(playlistId)).toEqual([SERIES, SERIES, SERIES, undefined])
      })

      test('are only a series if there is more than one of its games', () => {
        const [a, b, c] = getIds()
        db.addToPlaylist(other, [a], playlistId)
        expect(getSeries(other)).toEqual([undefined])

        db.addToPlaylist(other, [a, b], playlistId)
        expect(getSeries(other)).toEqual([SERIES, SERIES])

        // Joins the games that are there already.
        db.addToPlaylist(other, [c], playlistId)
        expect(getSeries(other)).toEqual([SERIES, SERIES, SERIES])
      })

      test('keep how their series is played', () => {
        const playAll = { id: 'play-all', bestOf: 4, playAll: true as const }
        const open = { id: 'open', bestOf: 2, noSetLength: true as const }
        db.addGamesToPlaylist(playlistId, ['d', 'e'].map(remoteGame), playAll)
        db.addGamesToPlaylist(playlistId, ['f', 'g'].map(remoteGame), open)

        db.addToPlaylist(other, getIds().slice(4), playlistId)
        expect(getSeries(other)).toEqual([playAll, playAll, open, open])
      })

      test('have no series if it is not known where they came from', () => {
        db.addToPlaylist(other, getIds())
        expect(getSeries(other)).toEqual([undefined, undefined, undefined, undefined])
      })
    })

    describe('in a series with hidden results', () => {
      const HIDDEN = { ...SERIES, isHidden: true }
      const getCount = (id: number) => db.listPlaylists().find(p => p.id === id)!.count

      beforeEach(() => {
        db.addGamesToPlaylist(playlistId, [remoteGame('single')])
        db.addGamesToPlaylist(playlistId, ['a', 'b'].map(remoteGame), HIDDEN)
      })

      test('are all returned whatever the query matches', () => {
        const result = db.query({ playlistId, limit: 1 })
        expect(result.entries.map(e => e.sbGameId)).toEqual(['single'])
        expect(result.hiddenEntries!.map(e => [e.sbGameId, e.series])).toEqual([
          ['a', HIDDEN],
          ['b', HIDDEN],
        ])
        expect(result.hiddenEntries![0].players).toHaveLength(2)
        expect(db.query({ bookmarked: true }).hiddenEntries).toBeUndefined()
      })

      test("leave their playlist without a count until they're shown", () => {
        expect(getCount(playlistId)).toBeUndefined()

        db.showSeriesResults(playlistId, SERIES.id)
        expect(getCount(playlistId)).toBe(3)
        expect(db.query({ playlistId }).hiddenEntries).toEqual([])
        expect(getPlaylistEntries().map(e => e.series)).toEqual([undefined, SERIES, SERIES])
      })

      test('stay hidden when they are copied or get a replay file', () => {
        const other = db.createPlaylist('Other')
        db.addToPlaylist(
          other,
          getPlaylistEntries().map(e => e.id),
          playlistId,
        )
        indexReplay('a', 'a')
        expect(db.query({ playlistId: other }).hiddenEntries!.map(e => e.sbGameId)).toEqual([
          'a',
          'b',
        ])

        // Showing them in one playlist leaves the other one as it is.
        db.showSeriesResults(playlistId, SERIES.id)
        expect(getCount(other)).toBeUndefined()
        expect(getCount(playlistId)).toBe(3)

        // The rest of the series doesn't get hidden there again.
        db.addToPlaylist(
          playlistId,
          getPlaylistEntries().map(e => e.id),
          other,
        )
        expect(getCount(playlistId)).toBe(3)
      })
    })

    test('know which replay the server has for them', () => {
      const replay = { id: 'replay-1', hash: 'abc' }
      const getServerReplays = () => getPlaylistEntries().map(e => e.serverReplay)
      db.addGamesToPlaylist(playlistId, [{ ...remoteGame('a'), serverReplay: replay }])
      db.addGamesToPlaylist(playlistId, [remoteGame('b')])
      expect(getServerReplays()).toEqual([replay, undefined])

      const newReplay = { id: 'replay-2', hash: 'def' }
      db.setServerReplay('a', newReplay)
      db.addGamesToPlaylist(playlistId, [remoteGame('a')])
      db.addGamesToPlaylist(playlistId, [{ ...remoteGame('b'), serverReplay: replay }])
      expect(getServerReplays()).toEqual([newReplay, replay])
    })

    test('are shared along with their series', () => {
      addReplay('a', 'game-a')
      db.addGamesToPlaylist(playlistId, [remoteGame('game-b'), remoteGame('game-c')], SERIES)
      db.addPlaylistShare(SHARED_ID, playlistId, USER, '')

      expect(db.listPlaylistShares(USER)[0].playlist).toMatchObject({
        gameIds: ['game-a', 'game-b', 'game-c'],
        series: [{ ...SERIES, gameIds: ['game-b', 'game-c'] }],
      })
    })

    test('are shared with how their series is played', () => {
      const series = { id: 'series', bestOf: 2, playAll: true as const }
      db.addGamesToPlaylist(playlistId, [remoteGame('game-a'), remoteGame('game-b')], series)
      db.addPlaylistShare(SHARED_ID, playlistId, USER, '')

      expect(db.listPlaylistShares(USER)[0].playlist!.series).toEqual([
        { ...series, gameIds: ['game-a', 'game-b'] },
      ])
    })
  })

  test('tell which playlists have every one of some replays', () => {
    const a = addReplay('a')
    const b = addReplay('b')
    const c = indexReplay('c')
    const other = db.createPlaylist('Other')
    db.addToPlaylist(other, [b, c])

    expect(db.getPlaylistsHoldingAll([a, b])).toEqual([playlistId])
    expect(db.getPlaylistsHoldingAll([b, b])).toEqual([playlistId, other])
    expect(db.getPlaylistsHoldingAll([b, c])).toEqual([other])
    expect(db.getPlaylistsHoldingAll([a, c])).toEqual([])
    expect(db.getPlaylistsHoldingAll([])).toEqual([])
  })

  describe('shares', () => {
    test('are listed with what is in the playlist now', () => {
      addReplay('a', 'game-a')
      const b = addReplay('b', 'game-b')
      db.addPlaylistShare(SHARED_ID, playlistId, USER, 'old content')
      db.movePlaylistEntry(playlistId, b, 0)
      db.renamePlaylist(playlistId, 'New name')

      expect(db.listPlaylistShares(USER)).toEqual([
        {
          sharedId: SHARED_ID,
          syncedContent: 'old content',
          playlist: { id: playlistId, name: 'New name', gameIds: ['game-b', 'game-a'], series: [] },
        },
      ])
    })

    test('leave out replays that the server has no copy of', () => {
      addReplay('battle.net')
      addReplay('broken', 'game-broken', true)
      addReplay('a', 'game-a')
      db.addPlaylistShare(SHARED_ID, playlistId, USER, '')

      expect(db.listPlaylistShares(USER)[0].playlist?.gameIds).toEqual(['game-a'])
    })

    test('are kept apart by user', () => {
      db.addPlaylistShare(SHARED_ID, playlistId, USER, '')
      expect(db.listPlaylistShares(OTHER_USER)).toEqual([])

      // Two accounts on one computer can each share the same playlist, but only once.
      db.addPlaylistShare('other-share', playlistId, OTHER_USER, '')
      expect(db.listPlaylistShares(OTHER_USER).map(s => s.sharedId)).toEqual(['other-share'])
      expect(() => db.addPlaylistShare('third-share', playlistId, USER, '')).toThrow(/UNIQUE/)
    })

    test('outlive their playlist, so that the link can still be removed', () => {
      db.addPlaylistShare(SHARED_ID, playlistId, USER, 'content')
      db.deletePlaylist(playlistId)

      expect(db.listPlaylistShares(USER)).toEqual([
        { sharedId: SHARED_ID, syncedContent: 'content', playlist: undefined },
      ])
    })

    test('remember what was sent last, until they are removed', () => {
      db.addPlaylistShare(SHARED_ID, playlistId, USER, 'old')
      db.setPlaylistShareSynced(SHARED_ID, 'new')
      expect(db.listPlaylistShares(USER)[0].syncedContent).toBe('new')

      db.removePlaylistShare(SHARED_ID)
      expect(db.listPlaylistShares(USER)).toEqual([])
      expect(db.listPlaylists().map(p => p.id)).toEqual([playlistId])
    })
  })
})
