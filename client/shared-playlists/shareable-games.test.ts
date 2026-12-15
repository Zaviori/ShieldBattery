import { describe, expect, test } from 'vitest'
import { ReplayLibraryEntry } from '../../common/replays-library'
import { MAX_SHARED_PLAYLIST_GAMES } from '../../common/shared-playlists'
import {
  getShareableGameIds,
  getShareableSeries,
  toSharedContent,
  toSharedContentKey,
} from './shareable-games'

const GAME_A = '0193a000-0000-7000-8000-00000000000a'
const GAME_B = '0193a000-0000-7000-8000-00000000000b'

function entry(props: Partial<ReplayLibraryEntry>): ReplayLibraryEntry {
  return {
    id: 1,
    path: 'C:\\replays\\game.rep',
    fileName: 'game.rep',
    fileSize: 1,
    gameTime: 0,
    mapName: 'Test Map',
    gameType: 2,
    durationFrames: 1000,
    parseError: false,
    isRemote: false,
    players: [],
    ...props,
  }
}

describe('client/shared-playlists/shareable-games', () => {
  test('keeps the order of the playlist', () => {
    expect(getShareableGameIds([entry({ sbGameId: GAME_B }), entry({ sbGameId: GAME_A })])).toEqual(
      [GAME_B, GAME_A],
    )
  })

  test('leaves out replays that are not from ShieldBattery or could not be parsed', () => {
    expect(
      getShareableGameIds([
        entry({}),
        entry({ sbGameId: GAME_A, parseError: true }),
        entry({ sbGameId: GAME_B }),
      ]),
    ).toEqual([GAME_B])
  })

  test('lists a game once even if several of its replays are in the playlist', () => {
    expect(
      getShareableGameIds([
        entry({ sbGameId: GAME_A }),
        entry({ sbGameId: GAME_B }),
        entry({ sbGameId: GAME_A.toUpperCase() }),
      ]),
    ).toEqual([GAME_A, GAME_B])
  })

  test('collects the games of each series', () => {
    const first = { id: 'first', bestOf: 3 as const }
    const second = { id: 'second', bestOf: 5 as const }
    expect(
      getShareableSeries([
        entry({ sbGameId: GAME_B, series: first }),
        entry({ sbGameId: 'other' }),
        entry({ sbGameId: 'c', series: second }),
        entry({ sbGameId: GAME_A, series: first }),
        entry({ sbGameId: 'broken', series: second, parseError: true }),
      ]),
    ).toEqual([
      { ...first, gameIds: [GAME_B, GAME_A] },
      { ...second, gameIds: ['c'] },
    ])
  })

  test('only shares series of games that are shared', () => {
    const gameIds = Array.from({ length: MAX_SHARED_PLAYLIST_GAMES + 1 }, (_, i) => `g${i}`)
    const last = gameIds.at(-1)!
    expect(
      toSharedContent('Name', gameIds, [
        { id: 'partial', bestOf: 3, gameIds: ['G0', last] },
        { id: 'gone', bestOf: 3, gameIds: [last] },
      ]).series,
    ).toEqual([{ id: 'partial', bestOf: 3, gameIds: ['g0'] }])
  })

  test('tells apart contents that only differ in their series', () => {
    const content = { name: 'Name', gameIds: [GAME_A] }
    const key = toSharedContentKey(content)
    const series = { id: 'series', bestOf: 3 as const, gameIds: [GAME_A] }
    expect(toSharedContentKey({ ...content, series: [] })).toBe(key)

    const seriesKey = toSharedContentKey({ ...content, series: [series] })
    expect(seriesKey).not.toBe(key)
    expect(toSharedContentKey({ ...content, series: [{ ...series, bestOf: 5 }] })).not.toBe(
      seriesKey,
    )
  })
})
