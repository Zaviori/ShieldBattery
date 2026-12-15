import { beforeEach, describe, expect, test, vi } from 'vitest'
import { GetGameResponse } from '../../common/games/games'
import { fetchJson } from '../network/fetch'
import { ensureReplayCached, saveReplayToLibrary, startReplay } from '../replays/action-creators'
import { downloadGameReplays, saveGameReplays, watchGameReplay } from './action-creators'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('../../common/ipc', () => ({
  TypedIpcRenderer: class {
    invoke = mocks.invoke
  },
}))
vi.mock('../logging/logger', () => ({ default: { error: vi.fn() } }))
vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson: vi.fn(),
}))
vi.mock('../replays/action-creators', () => ({
  ensureReplayCached: vi.fn(),
  saveReplayToLibrary: vi.fn(),
  startReplay: vi.fn((args: unknown) => ({ type: 'startReplay', args })),
}))

const GAME_ID = 'game-1'
const HELD_REPLAY = { id: 'replay-1', hash: 'abc' }
const FRESH_REPLAY = {
  gameId: GAME_ID,
  id: 'replay-1',
  hash: 'abc',
  url: 'https://example.org/fresh',
  filename: 'replay',
}

const VIEW_URL_PART = `games/${GAME_ID}/replay/views`

/** Answers the game fetch with `response` and the replay view request with nothing. */
function mockGameFetch(response: Partial<GetGameResponse>) {
  vi.mocked(fetchJson).mockImplementation(((url: string) =>
    Promise.resolve(url.includes(VIEW_URL_PART) ? undefined : response)) as any)
}

function gameFetches() {
  return vi.mocked(fetchJson).mock.calls.filter(([url]) => !String(url).includes(VIEW_URL_PART))
}

function viewFetches() {
  return vi.mocked(fetchJson).mock.calls.filter(([url]) => String(url).includes(VIEW_URL_PART))
}

function runWatch(): Promise<{ dispatched: unknown[]; error: unknown }> {
  const dispatched: unknown[] = []
  return new Promise(resolve => {
    watchGameReplay(HELD_REPLAY, GAME_ID, {
      onSuccess: () => resolve({ dispatched, error: undefined }),
      onError: error => resolve({ dispatched, error }),
    })(action => {
      dispatched.push(action)
      return action
    }, vi.fn())
  })
}

describe('client/games/action-creators/watchGameReplay', () => {
  beforeEach(() => {
    mocks.invoke.mockReset()
    vi.mocked(fetchJson).mockReset()
    vi.mocked(fetchJson).mockResolvedValue(undefined)
    vi.mocked(ensureReplayCached).mockReset()
    vi.mocked(startReplay).mockClear()
  })

  test('starts a cached replay without fetching anything', async () => {
    mocks.invoke.mockResolvedValue('C:/cache/replay-1.rep')

    const { error } = await runWatch()

    expect(error).toBeUndefined()
    expect(gameFetches()).toHaveLength(0)
    expect(ensureReplayCached).not.toHaveBeenCalled()
    expect(startReplay).toHaveBeenCalledWith({
      path: 'C:/cache/replay-1.rep',
      name: `Replay ${GAME_ID}`,
    })
  })

  test('downloads an uncached replay from a freshly fetched URL, since a held one can expire', async () => {
    mocks.invoke.mockResolvedValue(null)
    mockGameFetch({ replay: FRESH_REPLAY })
    vi.mocked(ensureReplayCached).mockResolvedValue('C:/cache/replay-1.rep')

    const { dispatched, error } = await runWatch()

    expect(error).toBeUndefined()
    expect(ensureReplayCached).toHaveBeenCalledWith(FRESH_REPLAY, undefined)
    expect(dispatched).toContainEqual({
      type: '@games/getGameRecord',
      payload: { replay: FRESH_REPLAY },
    })
    expect(mocks.invoke).toHaveBeenLastCalledWith('replayLibrarySetServerReplay', GAME_ID, {
      id: FRESH_REPLAY.id,
      hash: FRESH_REPLAY.hash,
    })
    expect(startReplay).toHaveBeenCalledWith({
      path: 'C:/cache/replay-1.rep',
      name: `Replay ${GAME_ID}`,
    })
  })

  test('fails when the refetched game no longer has a replay', async () => {
    mocks.invoke.mockResolvedValue(null)
    mockGameFetch({})

    const { error } = await runWatch()

    expect(error).toBeInstanceOf(Error)
    expect(ensureReplayCached).not.toHaveBeenCalled()
    expect(startReplay).not.toHaveBeenCalled()
  })

  test('records a watch view when the replay is cached', async () => {
    mocks.invoke.mockResolvedValue('C:/cache/replay-1.rep')

    await runWatch()

    expect(viewFetches()).toHaveLength(1)
    expect(viewFetches()[0][1]).toMatchObject({ method: 'POST' })
    expect(String(viewFetches()[0][1]?.body)).toBe('kind=watch')
  })

  test('records a watch view when the replay has to be downloaded', async () => {
    mocks.invoke.mockResolvedValue(null)
    mockGameFetch({ replay: FRESH_REPLAY })
    vi.mocked(ensureReplayCached).mockResolvedValue('C:/cache/replay-1.rep')

    await runWatch()

    expect(viewFetches()).toHaveLength(1)
  })

  test('still watches when recording the view fails', async () => {
    mocks.invoke.mockResolvedValue('C:/cache/replay-1.rep')
    vi.mocked(fetchJson).mockRejectedValue(new Error('offline'))

    const { error } = await runWatch()

    expect(error).toBeUndefined()
    expect(startReplay).toHaveBeenCalled()
  })
})

describe('client/games/action-creators/getting several replays', () => {
  const GAME_IDS = ['game-1', 'game-2', 'game-3']
  const makeReplay = (gameId: string) => ({ ...FRESH_REPLAY, gameId, id: `replay of ${gameId}` })

  function run(action: typeof downloadGameReplays): Promise<unknown> {
    return new Promise(resolve => {
      const dispatch = (a: unknown) => {
        if (typeof a === 'function') {
          a(dispatch, vi.fn())
        }
      }
      dispatch(action(GAME_IDS, { onSuccess: () => resolve(undefined), onError: resolve }))
    })
  }

  beforeEach(() => {
    mocks.invoke.mockReset()
    vi.mocked(ensureReplayCached).mockReset().mockResolvedValue('C:/cache/replay.rep')
    vi.mocked(saveReplayToLibrary)
      .mockReset()
      .mockImplementation((_replay, _destination, spec) => () => spec.onSuccess({} as any))
    vi.mocked(fetchJson)
      .mockReset()
      .mockImplementation((async (url: string) => {
        const gameId = GAME_IDS.find(id => url.endsWith(`games/${id}`))
        return gameId ? { replay: makeReplay(gameId) } : undefined
      }) as any)
  })

  test('downloads all of them to be watched from the library later', async () => {
    expect(await run(downloadGameReplays)).toBeUndefined()
    expect(vi.mocked(ensureReplayCached).mock.calls.map(([r]) => r)).toEqual(
      GAME_IDS.map(makeReplay),
    )
    expect(mocks.invoke.mock.calls).toEqual(
      GAME_IDS.map(id => [
        'replayLibrarySetServerReplay',
        id,
        { id: makeReplay(id).id, hash: FRESH_REPLAY.hash },
      ]),
    )
    expect(saveReplayToLibrary).not.toHaveBeenCalled()
  })

  test('saves all of them to the replay folder', async () => {
    expect(await run(saveGameReplays)).toBeUndefined()
    expect(vi.mocked(saveReplayToLibrary).mock.calls.map(([r, d]) => [r, d])).toEqual(
      GAME_IDS.map(id => [makeReplay(id), { kind: 'library' }]),
    )
  })

  test('gets the others if one of them fails, and then reports the error', async () => {
    const error = new Error('test error')
    vi.mocked(ensureReplayCached).mockRejectedValueOnce(error)
    expect(await run(downloadGameReplays)).toBe(error)
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
  })
})
