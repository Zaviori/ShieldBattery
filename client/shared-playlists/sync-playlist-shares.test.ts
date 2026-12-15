import { beforeEach, describe, expect, test, vi } from 'vitest'
import { ReplayPlaylistShare } from '../../common/replays-library'
import { MAX_SHARED_PLAYLIST_GAMES, SharedPlaylistErrorCode } from '../../common/shared-playlists'
import { FetchError, FetchNetworkError } from '../network/fetch-errors'
import { toSharedContent, toSharedContentKey } from './shareable-games'
import { syncPlaylistShares } from './sync-playlist-shares'

vi.mock('../logging/logger', () => {
  const logger = { error: vi.fn() }
  return { default: logger, logger }
})

const GAME_A = '0193a000-0000-7000-8000-00000000000a'
const GAME_B = '0193a000-0000-7000-8000-00000000000b'

function fetchError(status: number, code?: string) {
  return new FetchError(new Response(null, { status }), code ? JSON.stringify({ code }) : '')
}

/** Makes a share whose server copy holds `syncedGameIds`. */
function share(
  sharedId: string,
  syncedGameIds: string[],
  playlist?: ReplayPlaylistShare['playlist'],
): ReplayPlaylistShare {
  return {
    sharedId,
    syncedContent: toSharedContentKey(toSharedContent('Best games', syncedGameIds, [])),
    playlist,
  }
}

describe('client/shared-playlists/sync-playlist-shares', () => {
  const actions = {
    updateOnServer: vi.fn(),
    deleteOnServer: vi.fn(),
    markSynced: vi.fn(),
    forget: vi.fn(),
  }
  let controller: AbortController

  beforeEach(() => {
    controller = new AbortController()
    for (const action of Object.values(actions)) {
      action.mockReset().mockResolvedValue(undefined)
    }
  })

  const sync = (...shares: ReplayPlaylistShare[]) =>
    syncPlaylistShares(shares, actions, controller.signal)

  test('sends a playlist that gained a replay', async () => {
    const playlist = { id: 1, name: 'Best games', gameIds: [GAME_A, GAME_B], series: [] }
    expect(await sync(share('s1', [GAME_A], playlist))).toBe(false)

    const content = { name: 'Best games', gameIds: [GAME_A, GAME_B], series: [] }
    expect(actions.updateOnServer).toHaveBeenCalledExactlyOnceWith('s1', content)
    expect(actions.markSynced).toHaveBeenCalledExactlyOnceWith('s1', toSharedContentKey(content))
  })

  test('sends renames, reorderings and emptied playlists', async () => {
    await sync(
      share('renamed', [GAME_A], { id: 1, name: 'New name', gameIds: [GAME_A], series: [] }),
      share('reordered', [GAME_A, GAME_B], {
        id: 2,
        name: 'Best games',
        gameIds: [GAME_B, GAME_A],
        series: [],
      }),
      share('emptied', [GAME_A], { id: 3, name: 'Best games', gameIds: [], series: [] }),
    )
    expect(actions.updateOnServer.mock.calls).toEqual([
      ['renamed', { name: 'New name', gameIds: [GAME_A], series: [] }],
      ['reordered', { name: 'Best games', gameIds: [GAME_B, GAME_A], series: [] }],
      ['emptied', { name: 'Best games', gameIds: [], series: [] }],
    ])
  })

  test('sends nothing for an unchanged playlist', async () => {
    await sync(share('s1', [GAME_A], { id: 1, name: 'Best games', gameIds: [GAME_A], series: [] }))
    for (const action of Object.values(actions)) {
      expect(action).not.toHaveBeenCalled()
    }
  })

  test('sends games being put in a series', async () => {
    const series = [{ id: 'series', bestOf: 3 as const, gameIds: [GAME_A, GAME_B] }]
    const gameIds = [GAME_A, GAME_B]
    await sync(share('s1', gameIds, { id: 1, name: 'Best games', gameIds, series }))
    expect(actions.updateOnServer).toHaveBeenCalledExactlyOnceWith('s1', {
      name: 'Best games',
      gameIds,
      series,
    })
  })

  test('sends only as many games as the server accepts', async () => {
    const gameIds = Array.from({ length: MAX_SHARED_PLAYLIST_GAMES + 1 }, (_, i) => `game-${i}`)
    await sync(share('s1', [], { id: 1, name: 'Best games', gameIds, series: [] }))
    expect(actions.updateOnServer.mock.calls[0][1].gameIds).toEqual(gameIds.slice(0, -1))
  })

  test('removes the link of a deleted playlist', async () => {
    await sync(share('s1', [GAME_A]))
    expect(actions.deleteOnServer).toHaveBeenCalledExactlyOnceWith('s1')
    expect(actions.forget).toHaveBeenCalledExactlyOnceWith('s1')
  })

  test('forgets a link that was removed elsewhere', async () => {
    actions.updateOnServer.mockRejectedValue(fetchError(404, SharedPlaylistErrorCode.NotFound))
    const playlist = { id: 1, name: 'Best games', gameIds: [GAME_B], series: [] }
    expect(await sync(share('s1', [GAME_A], playlist))).toBe(false)
    expect(actions.forget).toHaveBeenCalledExactlyOnceWith('s1')
    expect(actions.markSynced).not.toHaveBeenCalled()
  })

  test.each([
    ['network errors', new FetchNetworkError(new TypeError('offline')), true],
    ['throttling', fetchError(429), true],
    ['server errors', fetchError(500), true],
    ['rejected requests', fetchError(400), false],
  ])('keeps the link and still syncs the others on %s', async (_name, error, shouldRetry) => {
    actions.updateOnServer.mockRejectedValueOnce(error)
    const playlist = { id: 1, name: 'Best games', gameIds: [GAME_B], series: [] }
    const result = await sync(
      share('s1', [GAME_A], playlist),
      share('s2', [GAME_A], { ...playlist, id: 2 }),
    )
    expect(result).toBe(shouldRetry)
    expect(actions.forget).not.toHaveBeenCalled()
    expect(actions.markSynced.mock.calls.map(c => c[0])).toEqual(['s2'])
  })

  test('changes nothing locally when aborted during a request', async () => {
    actions.updateOnServer.mockImplementation(async () => {
      controller.abort()
      throw fetchError(404, SharedPlaylistErrorCode.NotFound)
    })
    const playlist = { id: 1, name: 'Best games', gameIds: [GAME_B], series: [] }
    expect(await sync(share('s1', [GAME_A], playlist), share('s2', [GAME_A]))).toBe(false)
    expect(actions.forget).not.toHaveBeenCalled()
    expect(actions.deleteOnServer).not.toHaveBeenCalled()
  })
})
