import { act, render } from '@testing-library/react'
import { Provider as ReduxProvider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ReplayPlaylistShare } from '../../common/replays-library'
import { SelfUserJson } from '../../common/users/sb-user'
import { makeSbUserId } from '../../common/users/sb-user-id'
import createStore from '../create-store'
import { SharedPlaylistSync } from './shared-playlist-sync'

const mocks = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  invoke: vi.fn(),
  listeners: new Set<() => void>(),
}))

vi.mock('../../common/ipc', async importOriginal => ({
  ...(await importOriginal<typeof import('../../common/ipc')>()),
  TypedIpcRenderer: class {
    invoke = mocks.invoke
    on = (_channel: string, listener: () => void) => mocks.listeners.add(listener)
    removeListener = (_channel: string, listener: () => void) => mocks.listeners.delete(listener)
  },
}))
vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson: mocks.fetchJson,
}))
vi.mock('../logging/logger', () => {
  const logger = { error: vi.fn() }
  return { default: logger, logger }
})

const SELF_ID = makeSbUserId(1)
/** A share whose playlist was changed since it was last sent. */
const CHANGED_SHARE: ReplayPlaylistShare = {
  sharedId: '11111111-1111-4111-8111-111111111111',
  syncedContent: '',
  playlist: { id: 7, name: 'Best games', gameIds: [], series: [] },
}

function renderSync({ loggedIn = true } = {}) {
  const store = createStore()
  if (loggedIn) {
    store.dispatch({
      type: '@auth/loadCurrentSession',
      payload: { user: { id: SELF_ID, name: 'self' } as SelfUserJson, permissions: {} as any },
    })
  }
  return render(
    <ReduxProvider store={store}>
      <SharedPlaylistSync />
    </ReduxProvider>,
  )
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const changeLibrary = () => mocks.listeners.forEach(listener => listener())
const getSyncCount = () =>
  mocks.invoke.mock.calls.filter(([channel]) => channel === 'replayLibraryListPlaylistShares')
    .length

describe('client/shared-playlists/shared-playlist-sync', () => {
  let shares: ReplayPlaylistShare[]

  beforeEach(() => {
    vi.useFakeTimers()
    shares = []
    mocks.listeners.clear()
    mocks.fetchJson.mockReset().mockResolvedValue(undefined)
    mocks.invoke
      .mockReset()
      .mockImplementation(async channel =>
        channel === 'replayLibraryListPlaylistShares' ? shares : undefined,
      )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('does nothing while logged out', async () => {
    renderSync({ loggedIn: false })
    await advance(5000)
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.listeners.size).toBe(0)
  })

  test('sends what changed before the app was started', async () => {
    shares = [CHANGED_SHARE]
    renderSync()
    await advance(5000)

    expect(mocks.invoke).toHaveBeenCalledWith('replayLibraryListPlaylistShares', SELF_ID)
    expect(mocks.fetchJson).toHaveBeenCalledTimes(1)
    expect(JSON.parse(mocks.fetchJson.mock.calls[0][1].body)).toEqual({
      name: 'Best games',
      gameIds: [],
      series: [],
    })
    expect(mocks.invoke).toHaveBeenCalledWith(
      'replayLibrarySetPlaylistShareSynced',
      CHANGED_SHARE.sharedId,
      expect.any(String),
    )
  })

  test('syncs once after a burst of changes', async () => {
    renderSync()
    await advance(5000)
    expect(getSyncCount()).toBe(1)

    for (let i = 0; i < 5; i++) {
      changeLibrary()
      await advance(100)
    }
    await advance(5000)
    expect(getSyncCount()).toBe(2)
  })

  test('never syncs twice at once, so an older version cannot overwrite a newer one', async () => {
    shares = [CHANGED_SHARE]
    let finishRequest!: () => void
    mocks.fetchJson.mockReturnValueOnce(new Promise<void>(resolve => (finishRequest = resolve)))
    renderSync()
    await advance(5000)

    changeLibrary()
    await advance(5000)
    expect(mocks.fetchJson).toHaveBeenCalledTimes(1)

    finishRequest()
    await advance(5000)
    expect(mocks.fetchJson).toHaveBeenCalledTimes(2)
  })

  test('tries again later if the server cannot be reached', async () => {
    shares = [CHANGED_SHARE]
    mocks.fetchJson.mockRejectedValueOnce(new Error('offline'))
    renderSync()
    await advance(5000)
    expect(mocks.fetchJson).toHaveBeenCalledTimes(1)

    await advance(60 * 1000)
    expect(mocks.fetchJson).toHaveBeenCalledTimes(2)
  })

  test('stops when it goes away, e.g. because the user logs out', async () => {
    const { unmount } = renderSync()
    unmount()
    await advance(5000)
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.listeners.size).toBe(0)
  })
})
