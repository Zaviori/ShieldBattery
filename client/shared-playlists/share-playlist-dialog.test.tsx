import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { encodePrettyId } from '../../common/pretty-id'
import { ReplayLibraryEntry, ReplayPlaylistShare } from '../../common/replays-library'
import { SharedPlaylistErrorCode, SharedPlaylistJson } from '../../common/shared-playlists'
import { SelfUserJson } from '../../common/users/sb-user'
import { makeSbUserId } from '../../common/users/sb-user-id'
import createStore from '../create-store'
import { KeyListenerBoundary } from '../keyboard/key-listener'
import { FetchError } from '../network/fetch-errors'
import { SharePlaylistDialog } from './share-playlist-dialog'
import { toSharedContentKey } from './shareable-games'

const mocks = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  invoke: vi.fn(),
  push: vi.fn(),
  showSnackbar: vi.fn(),
}))

vi.mock('../../common/ipc', async importOriginal => ({
  ...(await importOriginal<typeof import('../../common/ipc')>()),
  TypedIpcRenderer: class {
    invoke = mocks.invoke
    on = vi.fn()
    send = vi.fn()
    removeListener = vi.fn()
  },
}))
vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson: mocks.fetchJson,
}))
vi.mock('../navigation/routing', async importOriginal => ({
  ...(await importOriginal<typeof import('../navigation/routing')>()),
  push: mocks.push,
}))
vi.mock('../snackbars/snackbar-overlay', () => ({
  useSnackbarController: () => ({ showSnackbar: mocks.showSnackbar }),
}))

const SELF_ID = makeSbUserId(1)
const LOCAL_ID = 7
const SHARED_ID = '11111111-1111-4111-8111-111111111111'
const PRETTY_ID = encodePrettyId(SHARED_ID)
const GAME_ID = '0193a000-0000-7000-8000-00000000000a'
const EDITOR_HREF = `/replays/browse/${PRETTY_ID}?edit=1`

const PLAYLIST: SharedPlaylistJson = {
  id: SHARED_ID,
  name: 'Best games',
  createdBy: SELF_ID,
  createdAt: 1000,
  updatedAt: 1000,
  isPublic: false,
  hideResults: true,
  hasSeries: false,
}
/** What the server answers when asked for, or to create, `PLAYLIST`. */
const PLAYLIST_RESPONSE = {
  playlist: PLAYLIST,
  gameCount: 1,
  games: { games: [], maps: [], users: [], replays: [], hasMoreGames: false },
  hiddenCount: 0,
  seriesLengths: [],
}
const SHARE: ReplayPlaylistShare = {
  sharedId: SHARED_ID,
  syncedContent: '',
  playlist: { id: LOCAL_ID, name: 'Best games', gameIds: [GAME_ID], series: [] },
}

function makeError(status: number, code?: SharedPlaylistErrorCode) {
  return new FetchError(new Response(null, { status }), code ? JSON.stringify({ code }) : '')
}

/** Sets the replays in the local playlist, and its share if it has one. */
function mockLibrary(entries: Array<Partial<ReplayLibraryEntry>>, shares: ReplayPlaylistShare[]) {
  mocks.invoke.mockImplementation(async (channel: string) => {
    switch (channel) {
      case 'replayLibraryQuery':
        return { total: entries.length, entries }
      case 'replayLibraryListPlaylistShares':
        return shares
      default:
        return undefined
    }
  })
}

/** Returns the method, path and body of the requests that were sent to the server. */
function getRequests() {
  return mocks.fetchJson.mock.calls.map(([url, options]) => [
    options?.method ?? 'GET',
    String(url),
    options?.body ? JSON.parse(options.body) : undefined,
  ])
}

function renderDialog({ writePage = false } = {}) {
  const store = createStore()
  store.dispatch({
    type: '@auth/loadCurrentSession',
    payload: { user: { id: SELF_ID, name: 'self' } as SelfUserJson, permissions: {} as any },
  })
  const onCancel = vi.fn()
  render(
    <ReduxProvider store={store}>
      <KeyListenerBoundary>
        <SharePlaylistDialog
          onCancel={onCancel}
          close={onCancel}
          playlistId={LOCAL_ID}
          name='Best games'
          writePage={writePage}
        />
      </KeyListenerBoundary>
    </ReduxProvider>,
  )
  return { onCancel }
}

const findCreateButton = () =>
  screen.findByTestId<HTMLButtonElement>('create-shared-playlist-button')

describe('client/shared-playlists/share-playlist-dialog', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    for (const mock of Object.values(mocks)) {
      mock.mockReset()
    }
    mockLibrary([{ sbGameId: GAME_ID, parseError: false }], [])
    mocks.fetchJson.mockResolvedValue(PLAYLIST_RESPONSE)
  })

  test("hides results and doesn't count replays if a series is hidden in the playlist", async () => {
    const series = { id: 'series', bestOf: 5 as const, isHidden: true }
    mockLibrary([{ sbGameId: GAME_ID, parseError: false, series }], [])
    mocks.fetchJson.mockResolvedValue(PLAYLIST_RESPONSE)
    renderDialog()
    fireEvent.click(await findCreateButton())

    await waitFor(() => expect(getRequests()).toHaveLength(1))
    expect(getRequests()[0][2]).toMatchObject({ hideResults: true })
    expect(screen.queryByText(/^Only replays of ShieldBattery games/)).toBeNull()
  })

  test('creates a link with the chosen settings, and records it', async () => {
    renderDialog()
    const button = await findCreateButton()
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(screen.getByLabelText('Hide results until viewers choose to see them'))
    fireEvent.click(button)

    const link = await screen.findByLabelText<HTMLInputElement>('Link')
    expect(link.value).toContain(`/playlists/${PRETTY_ID}`)
    expect(getRequests()).toEqual([
      [
        'POST',
        expect.stringMatching(/shared-playlists$/),
        {
          name: 'Best games',
          gameIds: [GAME_ID],
          series: [],
          isPublic: false,
          hideResults: true,
          hasSeries: false,
        },
      ],
    ])
    expect(mocks.invoke).toHaveBeenCalledWith(
      'replayLibraryAddPlaylistShare',
      SHARED_ID,
      LOCAL_ID,
      SELF_ID,
      toSharedContentKey({ name: 'Best games', gameIds: [GAME_ID] }),
    )
    expect(mocks.push).not.toHaveBeenCalled()
  })

  test("removes the link again if it can't be recorded", async () => {
    const { invoke } = mocks
    const answer = invoke.getMockImplementation()!
    invoke.mockImplementation(async (channel, ...args) => {
      if (channel === 'replayLibraryAddPlaylistShare') {
        throw new Error('disk full')
      }
      return answer(channel, ...args)
    })
    renderDialog()
    const button = await findCreateButton()
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)

    expect(await screen.findByText(/disk full/)).toBeTruthy()
    expect(getRequests().map(([method]) => method)).toEqual(['POST', 'DELETE'])
  })

  test("can't share a playlist without ShieldBattery games", async () => {
    mockLibrary([{ parseError: false }], [])
    renderDialog()

    expect(await screen.findByText(/can be shared: 0 of 1 in this playlist/)).toBeTruthy()
    expect((await findCreateButton()).disabled).toBe(true)
  })

  test('says so if the server has none of the replays', async () => {
    mocks.fetchJson.mockRejectedValue(makeError(400, SharedPlaylistErrorCode.NoShareableGames))
    renderDialog()
    const button = await findCreateButton()
    await waitFor(() => expect(button.disabled).toBe(false))
    fireEvent.click(button)

    expect(await screen.findByText(/None of these replays are available/)).toBeTruthy()
    expect(getRequests()).toHaveLength(1)
  })

  test('shows the link and settings of a playlist that is shared already', async () => {
    mockLibrary([{ sbGameId: GAME_ID, parseError: false }], [SHARE])
    renderDialog()

    expect((await screen.findByLabelText<HTMLInputElement>('Link')).value).toContain(PRETTY_ID)
    const hideResults = screen.getByLabelText<HTMLInputElement>(/^Hide results/)
    expect(hideResults.checked).toBe(true)

    fireEvent.click(hideResults)
    await waitFor(() => expect(getRequests()).toHaveLength(2))
    expect(getRequests()[1]).toEqual([
      'PATCH',
      expect.stringContaining(`${PRETTY_ID}/settings`),
      { hideResults: false },
    ])
  })

  test('undoes a setting that could not be saved', async () => {
    mockLibrary([{ sbGameId: GAME_ID, parseError: false }], [SHARE])
    mocks.fetchJson.mockImplementation(async (_url, options) => {
      if (options?.method === 'PATCH') {
        throw makeError(500)
      }
      return PLAYLIST_RESPONSE
    })
    renderDialog()

    const isPublic = await screen.findByLabelText<HTMLInputElement>(/^Public/)
    fireEvent.click(isPublic)
    expect(await screen.findByText(/error changing the playlist’s settings/)).toBeTruthy()
    expect(isPublic.checked).toBe(false)
  })

  test('offers a new link if sharing was stopped elsewhere', async () => {
    mockLibrary([{ sbGameId: GAME_ID, parseError: false }], [SHARE])
    mocks.fetchJson.mockRejectedValue(makeError(404, SharedPlaylistErrorCode.NotFound))
    renderDialog()

    const button = await findCreateButton()
    await waitFor(() => expect(button.disabled).toBe(false))
    expect(mocks.invoke).toHaveBeenCalledWith('replayLibraryRemovePlaylistShare', SHARED_ID)
  })

  test('stops sharing, also if the playlist is gone from the server already', async () => {
    mockLibrary([{ sbGameId: GAME_ID, parseError: false }], [SHARE])
    mocks.fetchJson.mockImplementation(async (_url, options) => {
      if (options?.method === 'DELETE') {
        throw makeError(404, SharedPlaylistErrorCode.NotFound)
      }
      return PLAYLIST_RESPONSE
    })
    const { onCancel } = renderDialog()
    fireEvent.click(await screen.findByTestId('stop-sharing-playlist-button'))

    await waitFor(() => expect(onCancel).toHaveBeenCalled())
    expect(mocks.invoke).toHaveBeenCalledWith('replayLibraryRemovePlaylistShare', SHARED_ID)
  })

  describe('when writing a page', () => {
    test('goes straight to the editor of a playlist that is shared already', async () => {
      mockLibrary([], [SHARE])
      const { onCancel } = renderDialog({ writePage: true })

      await waitFor(() => expect(mocks.push).toHaveBeenCalledExactlyOnceWith(EDITOR_HREF))
      expect(onCancel).toHaveBeenCalled()
    })

    test('creates a link for an empty playlist, and opens the editor', async () => {
      mockLibrary([], [])
      renderDialog({ writePage: true })
      const button = await findCreateButton()
      await waitFor(() => expect(button.disabled).toBe(false))
      fireEvent.click(button)

      await waitFor(() => expect(mocks.push).toHaveBeenCalledExactlyOnceWith(EDITOR_HREF))
      expect(getRequests()[0][2]).toMatchObject({ gameIds: [] })
    })

    test('goes on without the games if the server has none of the replays', async () => {
      mocks.fetchJson.mockRejectedValueOnce(
        makeError(400, SharedPlaylistErrorCode.NoShareableGames),
      )
      renderDialog({ writePage: true })
      const button = await findCreateButton()
      await waitFor(() => expect(button.disabled).toBe(false))
      fireEvent.click(button)

      await waitFor(() => expect(mocks.push).toHaveBeenCalledExactlyOnceWith(EDITOR_HREF))
      expect(getRequests().map(([, , body]) => body.gameIds)).toEqual([[GAME_ID], []])
      // Recorded as empty, so that the games are sent again once the server may have them.
      expect(mocks.invoke).toHaveBeenCalledWith(
        'replayLibraryAddPlaylistShare',
        SHARED_ID,
        LOCAL_ID,
        SELF_ID,
        toSharedContentKey({ name: 'Best games', gameIds: [] }),
      )
    })
  })
})
