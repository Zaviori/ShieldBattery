import { beforeEach, describe, expect, test, vi } from 'vitest'
import { SavedLobbySeriesChange } from '../../../common/lobbies/saved-lobby-series'
import { asMockedFunction } from '../../../common/testing/mocks'
import { makeSbUserId } from '../../../common/users/sb-user-id'
import db from '../db'
import { getSavedSeriesOfGames, saveLobbySeries } from './saved-lobby-series-models'

vi.mock('../db', () => ({ default: vi.fn() }))

const query = vi.fn()
const done = vi.fn()

/** Makes the queries that aren't part of the transaction handling return the given rows in order. */
function mockResults(...results: Array<Array<Record<string, unknown>>>) {
  query.mockImplementation(async (template: unknown) => {
    const rows = typeof template === 'string' ? [] : (results.shift() ?? [])
    return { rows, rowCount: rows.length }
  })
}

beforeEach(() => {
  query.mockReset()
  done.mockReset()
  asMockedFunction(db).mockResolvedValue({ client: { query } as any, done })
})

const H = makeSbUserId(1)
const J = makeSbUserId(2)

const SERIES: SavedLobbySeriesChange = {
  id: 'series',
  hostId: H,
  title: 'Grand final',
  length: 5,
  sides: [[H], [J]],
  sideNames: ['Top', null],
  games: [
    { resultId: 'head-start', status: 'won', winner: 0 },
    { gameId: 'game-1', players: [[H], [J]], status: 'won', winner: 1 },
    { gameId: 'game-2', players: [[H], [J]], status: 'pending' },
  ],
}

describe('lobbies/saved-lobby-series-models', () => {
  test('saves a series and links the games launched as part of it, in one transaction', async () => {
    mockResults()
    await saveLobbySeries(SERIES)

    const calls = query.mock.calls.map(([q]) => q)
    expect(calls.at(0)).toBe('BEGIN')
    expect(calls.at(-1)).toBe('COMMIT')
    const [save, link] = calls.slice(1, -1)
    expect(save.text).toContain('ON CONFLICT (id) DO UPDATE')
    expect(save.values).toEqual([
      'series',
      H,
      'Grand final',
      5,
      false,
      JSON.stringify([[H], [J]]),
      JSON.stringify(['Top', null]),
      JSON.stringify(SERIES.games),
      null,
    ])
    expect(link.values).toEqual(['series', ['game-1', 'game-2']])
  })

  test('returns the saved series of games', async () => {
    mockResults([
      {
        id: 'series',
        // eslint-disable-next-line eslint-core/camelcase
        host_id: null,
        title: null,
        length: null,
        // eslint-disable-next-line eslint-core/camelcase
        play_all: false,
        sides: [[H], [J]],
        // eslint-disable-next-line eslint-core/camelcase
        side_names: null,
        games: [{ gameId: 'game-1', players: [[H], [J]], status: 'won', winner: 0 }],
        outcome: { kind: 'won', winner: 0 },
        // eslint-disable-next-line eslint-core/camelcase
        started_at: new Date(1000),
      },
    ])

    expect(await getSavedSeriesOfGames(['game-1'])).toEqual([
      {
        id: 'series',
        sides: [[H], [J]],
        games: [{ gameId: 'game-1', players: [[H], [J]], status: 'won', winner: 0 }],
        outcome: { kind: 'won', winner: 0 },
        startedAt: 1000,
      },
    ])
    expect(query.mock.calls[0][0].values).toEqual([['game-1']])
  })

  test('does not query for the series of no games', async () => {
    expect(await getSavedSeriesOfGames([])).toEqual([])
    expect(db).not.toHaveBeenCalled()
  })
})
