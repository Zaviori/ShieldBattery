import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { RemoteReplayGame, ReplayPlaylist } from '../../common/replays-library'
import { KeyListenerBoundary } from '../keyboard/key-listener'
import { AddToPlaylistDialog, AddToPlaylistDialogProps } from './add-to-playlist-dialog'

const { invoke, showSnackbar } = vi.hoisted(() => ({ invoke: vi.fn(), showSnackbar: vi.fn() }))

vi.mock('../../common/ipc', async importOriginal => ({
  ...(await importOriginal<typeof import('../../common/ipc')>()),
  TypedIpcRenderer: class {
    invoke = invoke
    on = vi.fn()
    send = vi.fn()
    removeListener = vi.fn()
  },
}))
vi.mock('../snackbars/snackbar-overlay', () => ({
  useSnackbarController: () => ({ showSnackbar }),
}))

const GAMES: RemoteReplayGame[] = ['Polypoid', 'Eclipse'].map((mapName, i) => ({
  gameId: `game-${i + 1}`,
  gameTime: 1000,
  mapName,
  gameType: 4,
  durationFrames: 10 * 60 * 24,
  players: [],
}))
const SERIES = { id: 'series', bestOf: 3 as const, shownLength: 2 }

async function setup(
  props: Partial<AddToPlaylistDialogProps>,
  playlists: ReplayPlaylist[] = [{ id: 7, name: 'Best games', count: 1 }],
) {
  invoke.mockImplementation(async (channel: string) => {
    switch (channel) {
      case 'replayLibraryListPlaylists':
        return playlists
      case 'replayLibraryCreatePlaylist':
        return 8
      case 'replayLibraryAddGamesToPlaylist':
        return [1]
      default:
        return undefined
    }
  })
  const close = vi.fn()
  render(
    <KeyListenerBoundary>
      <AddToPlaylistDialog onCancel={() => {}} close={close} games={GAMES} {...props} />
    </KeyListenerBoundary>,
  )
  await screen.findByText(/^Replays are downloaded/)
  return { close }
}

const getAddButton = () => screen.getByTestId<HTMLButtonElement>('add-to-playlist-submit')
const getCalls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel)
const getAddCalls = () => getCalls('replayLibraryAddGamesToPlaylist')

describe('client/shared-playlists/add-to-playlist-dialog', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    invoke.mockReset()
    showSnackbar.mockReset()
  })

  test('adds a whole series by default', async () => {
    const { close } = await setup({ series: SERIES })
    fireEvent.click(getAddButton())

    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(getAddCalls()).toEqual([
      ['replayLibraryAddGamesToPlaylist', 7, GAMES, { id: 'series', bestOf: 3, isHidden: false }],
    ])
    expect(showSnackbar).toHaveBeenCalledWith('Added to Best games')
  })

  test('says so when the games were in the playlist already', async () => {
    const { close } = await setup({ series: SERIES })
    const succeed = invoke.getMockImplementation()!
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) =>
      channel === 'replayLibraryAddGamesToPlaylist' ? [] : succeed(channel, ...args),
    )
    fireEvent.click(getAddButton())

    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(showSnackbar).toHaveBeenCalledWith('Already in Best games')
  })

  test('keeps the results of a whole series hidden', async () => {
    const { close } = await setup({ series: SERIES, spoilerFree: true })
    expect(screen.getByText(/^Your playlist hides the results/)).toBeTruthy()
    fireEvent.click(getAddButton())

    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(getAddCalls()[0][3]).toEqual({ id: 'series', bestOf: 3, isHidden: true })
  })

  test('adds only the chosen games, without their series', async () => {
    const { close } = await setup({ series: SERIES })
    fireEvent.click(screen.getByLabelText('Single games'))
    expect(getAddButton().disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Game 2 · Eclipse · 10:00'))
    fireEvent.click(getAddButton())

    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(getAddCalls()).toEqual([['replayLibraryAddGamesToPlaylist', 7, [GAMES[1]], undefined]])
  })

  test("doesn't give away anything about the games while results are hidden", async () => {
    const { close } = await setup({ series: { ...SERIES, shownLength: 3 }, spoilerFree: true })
    fireEvent.click(screen.getByLabelText('Single games'))
    expect(screen.getAllByLabelText(/^Game \d/)).toHaveLength(3)
    expect(screen.queryByLabelText(/Eclipse/)).toBeNull()

    fireEvent.click(screen.getByLabelText('Game 3'))
    fireEvent.click(getAddButton())
    expect(await screen.findByText('There are no replays of the games you picked.')).toBeTruthy()
    expect(getAddCalls()).toEqual([])
    expect(close).not.toHaveBeenCalled()
  })

  test('adds a single game without asking which', async () => {
    const { close } = await setup({ games: [GAMES[0]] })
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.click(getAddButton())

    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(getAddCalls()).toEqual([['replayLibraryAddGamesToPlaylist', 7, [GAMES[0]], undefined]])
  })

  test('makes a new playlist if there is none', async () => {
    await setup({ series: SERIES }, [])
    expect(getAddButton().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Playlist name'), { target: { value: ' Finals ' } })
    fireEvent.click(getAddButton())

    await waitFor(() => expect(showSnackbar).toHaveBeenCalledWith('Added to Finals'))
    expect(invoke).toHaveBeenCalledWith('replayLibraryCreatePlaylist', 'Finals')
    expect(getAddCalls()[0][1]).toBe(8)
  })

  test("doesn't make another playlist when trying again after an error", async () => {
    await setup({ series: SERIES }, [])
    const succeed = invoke.getMockImplementation()!
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'replayLibraryAddGamesToPlaylist' && getAddCalls().length === 1) {
        throw new Error('database is locked')
      }
      return succeed(channel)
    })
    fireEvent.change(screen.getByLabelText('Playlist name'), { target: { value: 'Finals' } })
    fireEvent.click(getAddButton())
    expect(await screen.findByText('There was an error adding to the playlist.')).toBeTruthy()
    await waitFor(() => expect(getAddButton().disabled).toBe(false))
    fireEvent.click(getAddButton())

    await waitFor(() => expect(showSnackbar).toHaveBeenCalledWith('Added to Finals'))
    expect(getCalls('replayLibraryCreatePlaylist')).toHaveLength(1)
  })
})
