import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { Provider as ReduxProvider } from 'react-redux'
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { BestOf, GameSeriesJson } from '../../common/games/best-of'
import { GameSource } from '../../common/games/configuration'
import { GameRecordJson } from '../../common/games/games'
import { encodePrettyId } from '../../common/pretty-id'
import { SharedPlaylistJson } from '../../common/shared-playlists'
import { SelfUserJson } from '../../common/users/sb-user'
import { makeSbUserId, SbUserId } from '../../common/users/sb-user-id'
import createStore from '../create-store'
import { KeyListenerBoundary } from '../keyboard/key-listener'
import type { PopoverProps } from '../material/popover'
import { getServerOrigin } from '../network/server-url'
import { PlaylistGames } from './playlist-games'

const { fetchJson, openAddToPlaylistDialog, downloadSeries, saveSeries } = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  openAddToPlaylistDialog: vi.fn(),
  downloadSeries: vi.fn(),
  saveSeries: vi.fn(),
}))

vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson,
}))
vi.mock('./action-creators', async importOriginal => ({
  ...(await importOriginal<typeof import('./action-creators')>()),
  openAddToPlaylistDialog,
}))
vi.mock('../replays/series-replays', async importOriginal => ({
  ...(await importOriginal<typeof import('../replays/series-replays')>()),
  useSeriesReplays: () => ({ downloadSeries, saveSeries, isDownloading: false }),
}))
vi.mock('../markdown/markdown', () => ({
  Markdown: ({ source }: { source: string }) => <div>{source.trim()}</div>,
}))
vi.mock('../material/popover', async importOriginal => ({
  ...(await importOriginal<typeof import('../material/popover')>()),
  Popover: ({ open, children }: PopoverProps) =>
    open ? <div data-testid='popover'>{children}</div> : null,
}))
vi.mock('../games/game-list-entry', () => ({
  GameListEntry: ({
    game,
    spoilerFree,
    onContextMenu,
  }: {
    game: GameRecordJson
    spoilerFree: boolean
    onContextMenu: (gameId: string, event: React.MouseEvent) => void
  }) => (
    <div
      data-testid='game'
      data-spoiler-free={spoilerFree}
      onContextMenu={event => onContextMenu(game.id, event)}>
      {game.id}
    </div>
  ),
}))
vi.mock('../games/game-context-menu', () => ({
  GameContextMenuContent: ({ game }: { game: GameRecordJson }) => <div>menu of {game.id}</div>,
}))
vi.mock('../games/game-record-side-panel', () => ({ GameRecordSidePanel: () => null }))

const OWNER_ID = makeSbUserId(1)
const OTHER_ID = makeSbUserId(2)
const THIRD_ID = makeSbUserId(3)
const USERS = [
  { id: OWNER_ID, name: 'alice' },
  { id: OTHER_ID, name: 'bob' },
  { id: THIRD_ID, name: 'carol' },
]
const MINUTE_MS = 60 * 1000

const gameId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const gameUrl = (n: number) => `${getServerOrigin()}/games/${encodePrettyId(gameId(n))}`

function makeGame(
  n: number,
  players: SbUserId[],
  mapId: string,
  lengthMinutes: number,
  gameSource = GameSource.Lobby,
) {
  return {
    id: gameId(n),
    mapId,
    startTime: Date.UTC(2026, 0, 2, 12, n),
    gameLength: lengthMinutes * MINUTE_MS,
    config: { gameSource, teams: players.map(id => [{ id, isComputer: false, race: 'p' }]) },
    results: players.map((id, i) => [id, { result: i === 0 ? 'win' : 'loss', apmValue: 0 }]),
  } as unknown as GameRecordJson
}

const GAMES = [
  makeGame(1, [OWNER_ID, OTHER_ID], 'map-1', 11),
  makeGame(2, [OWNER_ID, OTHER_ID], 'map-2', 22),
  makeGame(3, [OTHER_ID, THIRD_ID], 'map-2', 33),
]

/** Gives every test a playlist of its own, since unsaved pages are kept by playlist. */
let playlistCount = 0

function setup({
  as = OWNER_ID,
  games = GAMES,
  page,
  seriesLengths = new Map(),
  addedSeries = [],
  savedSeries = [],
  ...settings
}: Partial<SharedPlaylistJson> & {
  as?: SbUserId
  games?: GameRecordJson[]
  page?: string
  seriesLengths?: ReadonlyMap<string, BestOf>
  addedSeries?: GameSeriesJson[]
  savedSeries?: GameSeriesJson[]
} = {}) {
  const store = createStore()
  store.dispatch({
    type: '@auth/loadCurrentSession',
    payload: { user: { id: as, name: 'self' } as SelfUserJson, permissions: {} as any },
  })
  store.dispatch({ type: '@users/loadUsers', payload: USERS as any })
  store.dispatch({
    type: '@maps/loadMapInfos' as any,
    payload: [
      { id: 'map-1', name: 'Polypoid' },
      { id: 'map-2', name: 'Eclipse' },
    ],
  } as any)

  const playlist: SharedPlaylistJson = {
    id: `11111111-1111-4111-8111-${String(playlistCount++).padStart(12, '0')}`,
    name: 'Best games',
    createdBy: OWNER_ID,
    createdAt: 1000,
    updatedAt: 1000,
    isPublic: false,
    hideResults: false,
    hasSeries: false,
    ...settings,
  }
  const onPageChange = vi.fn()
  const renderGames = () =>
    render(
      <ReduxProvider store={store}>
        <KeyListenerBoundary>
          <PlaylistGames
            playlist={playlist}
            games={games}
            addedSeries={addedSeries}
            savedSeries={savedSeries}
            seriesLengths={seriesLengths}
            page={page}
            onSeriesLengthsChange={() => {}}
            onPageChange={onPageChange}
          />
        </KeyListenerBoundary>
      </ReduxProvider>,
    )
  return { ...renderGames(), playlist, onPageChange, renderAgain: renderGames }
}

const getEditor = () => screen.getByLabelText<HTMLTextAreaElement>('Page (Markdown)')
const getShownGames = () => screen.queryAllByTestId('game').map(e => e.textContent)

describe('client/shared-playlists/playlist-games', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    fetchJson.mockReset().mockResolvedValue(undefined)
    window.history.replaceState(null, '', '/playlists/test')
  })

  describe('showing games', () => {
    test('lists the games in order without a page', () => {
      setup({ as: OTHER_ID })
      expect(getShownGames()).toEqual([gameId(1), gameId(2), gameId(3)])
    })

    test('embeds games in the page, followed by the ones it leaves out', () => {
      setup({ as: OTHER_ID, page: `First this:\n\n${gameUrl(3)}\n\nThe end.` })

      expect(screen.getByText('First this:')).toBeTruthy()
      expect(screen.getByText('The end.')).toBeTruthy()
      expect(screen.getByText('More games')).toBeTruthy()
      expect(getShownGames()).toEqual([gameId(3), gameId(1), gameId(2)])
    })

    test('embeds a series between single games, without showing its games again', () => {
      const games = [GAMES[0], GAMES[2], GAMES[1]]
      setup({
        as: OTHER_ID,
        games,
        page: `${gameUrl(3)}\n\n${gameUrl(2)}\n\nThe series:\n\n${gameUrl(1)}#series`,
      })

      expect(screen.getAllByText('Best of 3')).toHaveLength(1)
      expect(getShownGames()).toEqual([gameId(3), gameId(1), gameId(2)])
      expect(screen.queryByText('More games')).toBeNull()
    })

    test("doesn't give away how many games an embedded series with hidden results had", () => {
      setup({ as: OTHER_ID, hideResults: true, page: `${gameUrl(1)}#series` })

      const series = within(screen.getByTestId('hidden-series'))
      expect(series.getAllByText(/^Game \d$/)).toHaveLength(3)
      expect(getShownGames()).toEqual([gameId(3)])
    })

    test('embeds just the game if the series it was in is gone', () => {
      setup({ as: OTHER_ID, games: [GAMES[0]], page: `${gameUrl(1)}#series` })

      expect(getShownGames()).toEqual([gameId(1)])
      expect(screen.queryByText(/^Best of/)).toBeNull()
    })

    test('hides results until the viewer asks for them, if the creator chose that', () => {
      setup({ as: OTHER_ID, hideResults: true })
      const getSpoilerFree = () => screen.getAllByTestId('game')[0].dataset.spoilerFree

      expect(getSpoilerFree()).toBe('true')
      fireEvent.click(screen.getByText('Spoiler-free'))
      expect(getSpoilerFree()).toBe('false')
    })

    test("doesn't give away how many games a series with hidden results had", () => {
      setup({ as: OTHER_ID, hideResults: true, hasSeries: true })
      expect(getShownGames()).toEqual([])
    })
  })

  describe('games that were added as a series', () => {
    const ADDED: GameSeriesJson = { id: 'added', bestOf: 5, gameIds: [gameId(1), gameId(3)] }
    // All between the same players, so that the second one could be taken for a part of the series.
    const games = [GAMES[0], GAMES[1], makeGame(3, [OWNER_ID, OTHER_ID], 'map-2', 33)]

    test('are shown as one even if the playlist has no other series', () => {
      setup({ as: OTHER_ID, games, addedSeries: [ADDED] })
      expect(screen.getAllByText('Best of 5')).toHaveLength(1)
      expect(getShownGames()).toEqual([gameId(1), gameId(3), gameId(2)])
    })

    test('take precedence over the series they were played in', () => {
      const played: GameSeriesJson = { id: 'played', bestOf: 3, gameIds: games.map(g => g.id) }
      setup({ as: OTHER_ID, games, addedSeries: [ADDED], savedSeries: [played], hasSeries: true })
      expect(screen.getAllByTestId('playlist-games-group')).toHaveLength(2)
      expect(screen.getAllByText('Best of 5')).toHaveLength(1)
    })

    test('go where the page has a link to one of them', () => {
      setup({ as: OTHER_ID, games, addedSeries: [ADDED], page: `${gameUrl(2)}\n\n${gameUrl(3)}` })
      expect(getShownGames()).toEqual([gameId(2), gameId(1), gameId(3)])
      expect(screen.queryByText('More games')).toBeNull()
    })

    test('start out as a series on a new page', () => {
      setup({ games, addedSeries: [ADDED] })
      fireEvent.click(screen.getByText('Write a page'))
      expect(getEditor().value).toBe(
        `[alice vs bob](${gameUrl(1)}/#series)\n\n[alice vs bob](${gameUrl(2)}/)\n`,
      )
    })
  })

  describe('series that a lobby saved', () => {
    const SAVED: GameSeriesJson = {
      id: 'saved',
      bestOf: 2,
      playAll: true,
      gameIds: [gameId(1), gameId(2)],
      title: 'Group A',
      sides: [[OWNER_ID], [OTHER_ID]],
      sideNames: ['Team Sunrise', null],
    }

    test('are shown with their title, side names and how they were played', () => {
      setup({ as: OTHER_ID, savedSeries: [SAVED], hasSeries: true })

      const header = screen.getAllByTestId('series-header')[0]
      expect(header.textContent).toContain('Group A: Team Sunrise vs ')
      expect(within(header).getByText('All 2 games')).toBeTruthy()
    })

    test('with no set length are shown as such', () => {
      const open: GameSeriesJson = { ...SAVED, bestOf: 2, playAll: undefined, noSetLength: true }
      setup({ as: OTHER_ID, savedSeries: [open], hasSeries: true })
      expect(screen.getByText('Open-ended series')).toBeTruthy()
    })

    test('keep how they were played when added to a local playlist', () => {
      ;(global as any).IS_ELECTRON = true
      openAddToPlaylistDialog.mockReset().mockReturnValue({ type: 'test' })
      try {
        setup({ as: OTHER_ID, savedSeries: [SAVED], hasSeries: true })
        fireEvent.click(screen.getAllByTestId('add-series-to-playlist')[0])
        expect(openAddToPlaylistDialog.mock.lastCall![1]).toEqual({
          series: { id: gameId(1), bestOf: 2, playAll: true, shownLength: 2 },
          spoilerFree: false,
        })
      } finally {
        ;(global as any).IS_ELECTRON = false
      }
    })
  })

  describe('adding a series to a local playlist', () => {
    beforeEach(() => {
      ;(global as any).IS_ELECTRON = true
      openAddToPlaylistDialog.mockReset().mockReturnValue({ type: 'test' })
    })

    afterEach(() => {
      ;(global as any).IS_ELECTRON = false
    })

    test('is offered for each series', () => {
      setup({ as: OTHER_ID, hasSeries: true })
      fireEvent.click(screen.getAllByTestId('add-series-to-playlist')[0])
      expect(openAddToPlaylistDialog).toHaveBeenCalledExactlyOnceWith([GAMES[0], GAMES[1]], {
        series: { id: gameId(1), bestOf: 3, shownLength: 3 },
        spoilerFree: false,
      })
    })

    test("doesn't reveal the number of games while results are hidden", () => {
      setup({ as: OTHER_ID, hasSeries: true, hideResults: true })
      fireEvent.click(screen.getAllByTestId('add-series-to-playlist')[0])
      expect(openAddToPlaylistDialog.mock.lastCall![1]).toEqual({
        series: { id: gameId(1), bestOf: 3, shownLength: 3 },
        spoilerFree: true,
      })
    })

    test("isn't possible on the website", () => {
      ;(global as any).IS_ELECTRON = false
      setup({ as: OTHER_ID, hasSeries: true })
      expect(screen.queryByTestId('add-series-to-playlist')).toBeNull()
      fireEvent.contextMenu(screen.getAllByTestId('series-header')[0])
      expect(screen.queryByTestId('popover')).toBeNull()
    })

    test('is offered when right-clicking the header of a series', () => {
      setup({ as: OTHER_ID, hasSeries: true })
      fireEvent.contextMenu(screen.getAllByTestId('series-header')[0])
      fireEvent.click(screen.getByText('Add to playlist…'))
      expect(openAddToPlaylistDialog.mock.lastCall![0]).toEqual([GAMES[0], GAMES[1]])
    })
  })

  describe('getting the replays of a series', () => {
    beforeEach(() => {
      ;(global as any).IS_ELECTRON = true
      downloadSeries.mockReset()
      saveSeries.mockReset()
    })

    afterEach(() => {
      ;(global as any).IS_ELECTRON = false
    })

    test('downloads the ones that were played', () => {
      setup({ as: OTHER_ID, hasSeries: true, hideResults: true })
      fireEvent.click(screen.getAllByTestId('download-series')[0])
      expect(downloadSeries).toHaveBeenCalledExactlyOnceWith([gameId(1), gameId(2)])
    })

    test.each([true, false])('saves them knowing if results are hidden: %s', hideResults => {
      setup({ as: OTHER_ID, hasSeries: true, hideResults })
      fireEvent.contextMenu(screen.getAllByTestId('series-header')[0])
      fireEvent.click(screen.getByText('Save series to my folder…'))
      expect(saveSeries).toHaveBeenCalledExactlyOnceWith([gameId(1), gameId(2)], hideResults)
    })
  })

  describe('right-clicking a game', () => {
    test('opens its menu', () => {
      setup({ as: OTHER_ID })
      fireEvent.contextMenu(screen.getAllByTestId('game')[2])
      expect(screen.getByTestId('popover').textContent).toBe(`menu of ${gameId(3)}`)
    })

    test('works for the games of a series with hidden results', () => {
      setup({ as: OTHER_ID, hasSeries: true, hideResults: true })
      fireEvent.contextMenu(screen.getAllByText('Game 2')[0])
      expect(screen.getByTestId('popover').textContent).toBe(`menu of ${gameId(2)}`)
    })

    test("doesn't open a menu for a game that wasn't played", () => {
      setup({ as: OTHER_ID, hasSeries: true, hideResults: true })
      fireEvent.contextMenu(screen.getAllByText('Game 3')[0])
      expect(screen.queryByTestId('popover')).toBeNull()
      expect(screen.getByTestId('game-not-played')).toBeTruthy()
    })
  })

  describe('editing the page', () => {
    test('is only possible for the creator, whatever the URL says', () => {
      window.history.replaceState(null, '', '?edit=1')
      setup({ as: OTHER_ID })

      expect(screen.queryByTestId('edit-playlist-page-button')).toBeNull()
      expect(screen.queryByLabelText('Page (Markdown)')).toBeNull()
    })

    test('starts right away if the URL says so', () => {
      window.history.replaceState(null, '', '?edit=1')
      setup({ page: '# Guide' })
      expect(getEditor().value).toBe('# Guide')
    })

    test('starts a new page out with all games', () => {
      setup()
      fireEvent.click(screen.getByText('Write a page'))

      for (const n of [1, 2, 3]) {
        expect(getEditor().value).toContain(gameUrl(n))
      }
      expect(getEditor().value).toContain('alice vs bob')
    })

    test('works for a playlist without games', () => {
      window.history.replaceState(null, '', '?edit=1')
      setup({ games: [] })

      expect(getEditor().value).toBe('')
      expect(screen.getByText(/To insert games, first add their replays/)).toBeTruthy()
      expect(screen.getByTestId<HTMLButtonElement>('insert-games-button').disabled).toBe(true)
    })

    test('saves the page', async () => {
      window.history.replaceState(null, '', '?edit=1')
      const { playlist, onPageChange } = setup({ page: 'Old' })
      fireEvent.change(getEditor(), { target: { value: ' New ' } })
      fireEvent.click(screen.getByTestId('save-playlist-page-button'))

      await waitFor(() => expect(onPageChange).toHaveBeenCalledExactlyOnceWith('New'))
      const [url, options] = fetchJson.mock.calls[0]
      expect(String(url)).toContain(`${encodePrettyId(playlist.id)}/settings`)
      expect(options.method).toBe('PATCH')
      expect(JSON.parse(options.body)).toEqual({ page: 'New' })
      expect(window.location.search).toBe('')
      expect(screen.queryByLabelText('Page (Markdown)')).toBeNull()
    })

    test('keeps the text when saving fails', async () => {
      fetchJson.mockRejectedValue(new Error('offline'))
      window.history.replaceState(null, '', '?edit=1')
      const { onPageChange } = setup({ page: 'Old' })
      fireEvent.change(getEditor(), { target: { value: 'New' } })
      fireEvent.click(screen.getByTestId('save-playlist-page-button'))

      expect(await screen.findByText('There was an error saving the page.')).toBeTruthy()
      expect(getEditor().value).toBe('New')
      expect(onPageChange).not.toHaveBeenCalled()
    })

    test('keeps unsaved text when leaving the page, until it is cancelled', () => {
      window.history.replaceState(null, '', '?edit=1')
      const { unmount, renderAgain } = setup({ page: 'Old' })
      fireEvent.change(getEditor(), { target: { value: 'Unsaved' } })
      unmount()

      renderAgain()
      expect(getEditor().value).toBe('Unsaved')

      fireEvent.click(screen.getByText('Cancel'))
      fireEvent.click(screen.getByText('Edit page'))
      expect(getEditor().value).toBe('Old')
    })
  })

  describe('inserting games', () => {
    /** Opens the menu and returns its items. */
    const openInsertMenu = () => {
      fireEvent.click(screen.getByTestId('insert-games-button'))
      return within(screen.getByTestId('popover')).getAllByRole('button')
    }

    beforeEach(() => {
      window.history.replaceState(null, '', '?edit=1')
    })

    test('offers the games that are not in the page, with what tells them apart', () => {
      setup({ page: gameUrl(1) })

      const items = openInsertMenu().slice(1)
      expect(items).toHaveLength(2)
      expect(items[0].textContent).toMatch(
        /^alice vs bob.*Eclipse · Jan 02, 2026, 12:0\d.* · 22:00$/,
      )
      expect(items[1].textContent).toMatch(
        /^bob vs carol.*Eclipse · Jan 02, 2026, 12:0\d.* · 33:00$/,
      )
    })

    test('adds the chosen game to the end of the page', () => {
      setup({ page: 'Watch this:' })
      const items = openInsertMenu()
      fireEvent.click(items[3])

      expect(getEditor().value).toBe(`Watch this:\n\n[bob vs carol](${gameUrl(3)}/)\n`)
    })

    test('offers whole series along with single games', () => {
      setup({ page: 'Text' })

      const items = openInsertMenu()
      expect(screen.getByText('Whole series')).toBeTruthy()
      expect(screen.getByText('Single games')).toBeTruthy()
      expect(items).toHaveLength(4)
      expect(items[0].textContent).toContain('Best of 3')
      fireEvent.click(items[0])

      expect(getEditor().value).toBe(`Text\n\n[alice vs bob](${gameUrl(1)}/#series)\n`)
      const remaining = openInsertMenu()
      expect(remaining).toHaveLength(1)
      expect(remaining[0].textContent).toContain('bob vs carol')
    })

    test('only offers matchmaking games as single games', () => {
      const games = [1, 2].map(n =>
        makeGame(n, [OWNER_ID, OTHER_ID], 'map-1', 10, GameSource.Matchmaking),
      )
      setup({ page: 'Text', games })

      const items = openInsertMenu()
      expect(items).toHaveLength(2)
      expect(items.some(i => i.textContent?.includes('Best of'))).toBe(false)
    })

    test('still offers a series whose games are all in the page', () => {
      setup({ page: [1, 2, 3].map(gameUrl).join('\n\n') })

      const items = openInsertMenu()
      expect(items).toHaveLength(1)
      fireEvent.click(items[0])

      // The series shows up where it was inserted, and takes the place of its single games.
      expect(getShownGames()).toEqual([gameId(3), gameId(1), gameId(2)])
      expect(screen.getAllByTestId('playlist-games-group')).toHaveLength(2)
      expect(screen.getByTestId<HTMLButtonElement>('insert-games-button').disabled).toBe(true)
    })

    test('lists the games of a series', () => {
      setup({ page: 'Text', hasSeries: true })

      const items = openInsertMenu()
      expect(items).toHaveLength(2)
      expect(items[0].textContent).toContain('Best of 3')
      expect(items[0].textContent).toContain('Polypoid (11:00), Eclipse (22:00)')
    })

    test('leaves them out while results are hidden', () => {
      setup({ page: 'Text', hasSeries: true, hideResults: true })

      const items = openInsertMenu()
      expect(items[0].textContent).toContain('Best of 3')
      expect(items[0].textContent).not.toContain('Eclipse')
    })

    test('inserts a whole best-of-7 series with one link', () => {
      const winners = [OWNER_ID, OTHER_ID, OWNER_ID, OWNER_ID, OTHER_ID, OWNER_ID]
      const series = winners.map((winner, i) =>
        makeGame(i + 1, [winner, winner === OWNER_ID ? OTHER_ID : OWNER_ID], 'map-1', 10),
      )
      const other = makeGame(7, [OTHER_ID, THIRD_ID], 'map-2', 33)
      setup({ page: 'The final:', hasSeries: true, games: [other, ...series] })

      const items = openInsertMenu()
      expect(items).toHaveLength(2)
      expect(items[1].textContent).toContain('alice vs bob')
      expect(items[1].textContent).toContain('Best of 7')
      fireEvent.click(items[1])

      expect(getEditor().value).toBe(`The final:\n\n[alice vs bob](${gameUrl(1)}/#series)\n`)
      // The preview has the series in the page, and the game that wasn't inserted after it.
      expect(getShownGames()).toEqual([1, 2, 3, 4, 5, 6, 7].map(gameId))

      const remaining = openInsertMenu()
      expect(remaining).toHaveLength(1)
      expect(remaining[0].textContent).toContain('bob vs carol')
    })

    test('offers a series with the length that was chosen for it', () => {
      setup({ page: 'Text', hasSeries: true, seriesLengths: new Map([[gameId(1), 5]]) })
      expect(openInsertMenu()[0].textContent).toContain('Best of 5')
    })

    test('inserts after the line that the cursor is on', () => {
      setup({ page: '## Semifinal\n\n## Final', hasSeries: true })
      fireEvent.focus(getEditor())
      getEditor().setSelectionRange(3, 3)
      fireEvent.click(openInsertMenu()[0])

      expect(getEditor().value).toBe(
        `## Semifinal\n\n[alice vs bob](${gameUrl(1)}/#series)\n\n## Final`,
      )
    })

    test('has nothing to offer once every series is in the page', () => {
      setup({ page: `${gameUrl(1)}\n\n${gameUrl(3)}`, hasSeries: true })
      expect(screen.getByTestId<HTMLButtonElement>('insert-games-button').disabled).toBe(true)
    })
  })
})
