import { beforeEach, describe, expect, test, vi } from 'vitest'
import { makeLeagueId } from '../../../common/leagues/leagues'
import { SharedPlaylistReportResolution } from '../../../common/shared-playlists'
import { asMockedFunction } from '../../../common/testing/mocks'
import { makeSbUserId } from '../../../common/users/sb-user-id'
import db from '../db'
import {
  changeSharedPlaylistSettings,
  createSharedPlaylist,
  deleteSharedPlaylist,
  deleteSharedPlaylistsOfDeletedAccounts,
  findSharedPlaylist,
  getAddedSeries,
  getPublicPlaylists,
  setSeriesLength,
  updateSharedPlaylist,
} from './shared-playlist-models'
import {
  createSharedPlaylistReport,
  resolveSharedPlaylistReport,
} from './shared-playlist-report-models'

vi.mock('../db', () => ({ default: vi.fn() }))

const PLAYLIST_ID = '11111111-1111-4111-8111-111111111111'
const REPORT_ID = '33333333-3333-4333-8333-333333333333'
const LEAGUE_ID = makeLeagueId('22222222-2222-4222-8222-222222222222')
const OWNER_ID = makeSbUserId(1)

/* eslint-disable eslint-core/camelcase */
const PLAYLIST_ROW = {
  id: PLAYLIST_ID,
  name: 'PvT examples',
  created_by: OWNER_ID,
  league_id: null,
  created_at: new Date(1000),
  updated_at: new Date(2000),
  is_public: true,
  hide_results: false,
  has_series: false,
  page: null,
}
/* eslint-enable eslint-core/camelcase */

const query = vi.fn()
const done = vi.fn()

/** Makes the queries that aren't part of the transaction handling return the given rows in order. */
function mockResults(...results: Array<Array<Record<string, unknown>>>) {
  query.mockImplementation(async (template: unknown) => {
    const rows = typeof template === 'string' ? [] : (results.shift() ?? [])
    return { rows, rowCount: rows.length }
  })
}

/** Returns the queries that were sent, as their text (with whitespace collapsed) and values. */
function getQueries(): Array<{ text: string; values: unknown[] }> {
  return query.mock.calls.map(([template]) =>
    typeof template === 'string'
      ? { text: template, values: [] }
      : { text: template.text.replace(/\s+/g, ' ').trim(), values: template.values },
  )
}

beforeEach(() => {
  query.mockReset()
  done.mockReset()
  asMockedFunction(db).mockResolvedValue({ client: { query } as any, done })
})

describe('shared-playlists/shared-playlist-models', () => {
  test('finds a playlist, leaving out what it does not have', async () => {
    mockResults([PLAYLIST_ROW])
    expect(await findSharedPlaylist(PLAYLIST_ID)).toEqual({
      id: PLAYLIST_ID,
      name: 'PvT examples',
      createdBy: OWNER_ID,
      leagueId: undefined,
      createdAt: new Date(1000),
      updatedAt: new Date(2000),
      isPublic: true,
      hideResults: false,
      hasSeries: false,
      page: undefined,
    })

    mockResults([])
    expect(await findSharedPlaylist(PLAYLIST_ID)).toBeUndefined()
    expect(done).toHaveBeenCalledTimes(2)
  })

  test('creates a playlist and its games in one transaction', async () => {
    mockResults([PLAYLIST_ROW])
    await createSharedPlaylist({
      name: 'PvT examples',
      createdBy: OWNER_ID,
      gameIds: ['b', 'a', 'c'],
      series: [{ id: 's', bestOf: 5, gameIds: ['a', 'c'] }],
      isPublic: true,
      hideResults: false,
      hasSeries: false,
    })

    const queries = getQueries()
    expect(queries.map(q => q.text.split(' ').slice(0, 3).join(' '))).toEqual([
      'BEGIN',
      'INSERT INTO shared_replay_playlists',
      'INSERT INTO shared_replay_playlist_games',
      'COMMIT',
    ])
    expect(queries[2].values).toEqual([
      PLAYLIST_ID,
      ['b', 'a', 'c'],
      [null, 's', 's'],
      [null, 5, 5],
      [false, false, false],
      [false, false, false],
    ])
  })

  test('returns the series that games were added as', async () => {
    mockResults([
      // eslint-disable-next-line eslint-core/camelcase
      { id: 's', best_of: 5, play_all: false, no_set_length: false, game_ids: ['a', 'c'] },
      // eslint-disable-next-line eslint-core/camelcase
      { id: 't', best_of: 4, play_all: true, no_set_length: false, game_ids: ['b'] },
    ])
    expect(await getAddedSeries(PLAYLIST_ID)).toEqual([
      { id: 's', bestOf: 5, gameIds: ['a', 'c'] },
      { id: 't', bestOf: 4, playAll: true, gameIds: ['b'] },
    ])
    expect(getQueries()[0].values).toEqual([PLAYLIST_ID])
  })

  describe('updateSharedPlaylist', () => {
    const UPDATE = {
      id: PLAYLIST_ID,
      name: 'New',
      createdBy: OWNER_ID,
      gameIds: ['a', 'b'],
      series: [],
    }

    test('replaces the games of a playlist, keeping the rows of those that stay', async () => {
      mockResults([PLAYLIST_ROW])
      expect(await updateSharedPlaylist(UPDATE)).toBe(true)

      const [, update, remove, put] = getQueries()
      expect(update.text).toMatch(/WHERE id = \$\d+ AND created_by = \$\d+$/)
      expect(remove.text).toMatch(/^DELETE .* AND NOT \(game_id = ANY\(\$\d+::uuid\[\]\)\)$/)
      expect(put.text).toContain('DO UPDATE SET position = EXCLUDED.position, series_id =')
    })

    test("doesn't touch the games of someone else's playlist", async () => {
      mockResults([])
      expect(await updateSharedPlaylist(UPDATE)).toBe(false)
      expect(getQueries().map(q => q.text.split(' ')[0])).toEqual(['BEGIN', 'UPDATE', 'COMMIT'])
    })
  })

  test('changes only the given settings', async () => {
    mockResults([PLAYLIST_ROW], [PLAYLIST_ROW])
    const ids = { id: PLAYLIST_ID, createdBy: OWNER_ID }
    expect(await changeSharedPlaylistSettings({ ...ids, isPublic: false })).toBe(true)
    expect(await changeSharedPlaylistSettings({ ...ids, hideResults: true, page: '' })).toBe(true)

    const [first, second] = getQueries()
    expect(first.text).toMatch(/SET is_public = \$1 WHERE id = \$2 AND created_by = \$3$/)
    expect(first.values).toEqual([false, PLAYLIST_ID, OWNER_ID])
    expect(second.text).toMatch(/SET hide_results = \$1, page = \$2 WHERE/)
    expect(second.values).toEqual([true, null, PLAYLIST_ID, OWNER_ID])
  })

  test("only changes or deletes a playlist of the user's own", async () => {
    mockResults([], [], [])
    const ids = { id: PLAYLIST_ID, createdBy: OWNER_ID }
    expect(await changeSharedPlaylistSettings({ ...ids, isPublic: true })).toBe(false)
    expect(await deleteSharedPlaylist(ids)).toBe(false)
    expect(
      await setSeriesLength({
        playlistId: PLAYLIST_ID,
        createdBy: OWNER_ID,
        gameId: 'a',
        bestOf: 3,
      }),
    ).toBe(false)

    for (const { text, values } of getQueries()) {
      expect(text).toContain('created_by = $')
      expect(values).toContain(OWNER_ID)
    }
  })

  describe('getPublicPlaylists', () => {
    const PAGE = { limit: 41, offset: 0 }

    test('only lists playlists that are public and have replays that anyone can watch', async () => {
      mockResults([
        // eslint-disable-next-line eslint-core/camelcase
        { ...PLAYLIST_ROW, replay_count: 3, embeds_series: true, last_updated_at: new Date(9000) },
      ])
      const [playlist] = await getPublicPlaylists(PAGE)

      expect(playlist).toMatchObject({
        replayCount: 3,
        embedsSeries: true,
        updatedAt: new Date(9000),
      })
      const [{ text }] = getQueries()
      expect(text).toContain('WHERE p.is_public AND c.matching_count > 0')
      expect(text).toContain('gu.replay_file_id IS NOT NULL')
      expect(text).toContain("g.config->'gameSourceExtra'->>'visibility'")
    })

    test('looks for a game that every given player was in', async () => {
      mockResults([
        { index: 1, ids: [5] },
        { index: 2, ids: [6, 7] },
      ])
      await getPublicPlaylists({ ...PAGE, playerNames: ['al%', 'bob'] })

      const [users, playlists] = getQueries()
      expect(users.values).toEqual([['%al\\%%', '%bob%']])
      expect(playlists.text.match(/gu\.user_id = ANY/g)).toHaveLength(2)
      expect(playlists.values).toEqual(expect.arrayContaining([[5], [6, 7]]))
    })

    test("returns nothing if one of the players doesn't exist", async () => {
      mockResults([{ index: 1, ids: [5] }])
      expect(await getPublicPlaylists({ ...PAGE, playerNames: ['al', 'nobody'] })).toEqual([])
      expect(query).toHaveBeenCalledTimes(1)
    })

    test('filters by name and league', async () => {
      mockResults([])
      await getPublicPlaylists({ ...PAGE, name: 'cup_1', leagueId: LEAGUE_ID })

      const [{ text, values }] = getQueries()
      expect(text).toContain('COALESCE(l.name, p.name) ILIKE')
      expect(text).toMatch(/luc\.league_id = \$\d+ AND luc\.game_id = g\.id/)
      expect(values).toEqual(expect.arrayContaining(['%cup\\_1%', LEAGUE_ID]))
    })
  })

  test('only removes the playlists of accounts whose deletion is final', async () => {
    mockResults([{}, {}])
    expect(await deleteSharedPlaylistsOfDeletedAccounts()).toBe(2)
    expect(getQueries()[0].text).toContain('ad.finalized_at IS NOT NULL')
  })
})

describe('shared-playlists/shared-playlist-report-models', () => {
  test('says whether a report was stored', async () => {
    const report = { playlistId: PLAYLIST_ID, reporterId: makeSbUserId(2) }
    mockResults([{ id: REPORT_ID }], [])
    expect(await createSharedPlaylistReport(report)).toBe(true)
    expect(await createSharedPlaylistReport(report)).toBe(false)
    expect(getQueries()[0].text).toContain('ON CONFLICT DO NOTHING')
  })

  describe('resolveSharedPlaylistReport', () => {
    const resolve = (resolution: SharedPlaylistReportResolution) =>
      resolveSharedPlaylistReport({ reportId: REPORT_ID, resolverId: OWNER_ID, resolution })
    // eslint-disable-next-line eslint-core/camelcase
    const REPORT_ROW = { playlist_id: PLAYLIST_ID }

    test('leaves the playlist alone when the report is dismissed', async () => {
      mockResults([REPORT_ROW])
      expect(await resolve(SharedPlaylistReportResolution.Dismissed)).toBe(true)
      expect(getQueries().map(q => q.text.split(' ')[0])).toEqual(['BEGIN', 'UPDATE', 'COMMIT'])
    })

    test('deletes the playlist and resolves its other reports when it is removed', async () => {
      mockResults([REPORT_ROW])
      expect(await resolve(SharedPlaylistReportResolution.Removed)).toBe(true)

      const [, , others, remove] = getQueries()
      expect(others.text).toMatch(/WHERE playlist_id = \$\d+ AND resolved_at IS NULL$/)
      expect(remove.text).toMatch(/^DELETE FROM shared_replay_playlists WHERE id = \$1$/)
      expect(remove.values).toEqual([PLAYLIST_ID])
    })

    test("does nothing for a report that's gone or already resolved", async () => {
      mockResults([])
      expect(await resolve(SharedPlaylistReportResolution.Removed)).toBe(false)
      expect(getQueries().map(q => q.text.split(' ')[0])).toEqual(['BEGIN', 'UPDATE', 'COMMIT'])
    })
  })
})
