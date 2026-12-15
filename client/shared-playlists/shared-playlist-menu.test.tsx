import { fireEvent, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { Provider as JotaiProvider } from 'jotai'
import { initReactI18next } from 'react-i18next'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { makeLeagueId } from '../../common/leagues/leagues'
import { encodePrettyId } from '../../common/pretty-id'
import { SharedPlaylistJson } from '../../common/shared-playlists'
import { SelfUserJson } from '../../common/users/sb-user'
import { makeSbUserId, SbUserId } from '../../common/users/sb-user-id'
import createStore from '../create-store'
import { openDialog } from '../dialogs/action-creators'
import { DialogType } from '../dialogs/dialog-type'
import { jotaiStore } from '../jotai-store'
import { KeyListenerBoundary } from '../keyboard/key-listener'
import { bookmarkedPlaylistsAtom } from './bookmarked-playlists'
import { SharedPlaylistMenu } from './shared-playlist-menu'

const { push } = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock('../navigation/routing', async importOriginal => ({
  ...(await importOriginal<typeof import('../navigation/routing')>()),
  push,
}))
vi.mock('../dialogs/action-creators', () => ({ openDialog: vi.fn(() => () => {}) }))
vi.mock('../icons/material/material-icon', () => ({ MaterialIcon: () => null }))

const CREATOR_ID = makeSbUserId(1)
const VIEWER_ID = makeSbUserId(2)
const PLAYLIST: SharedPlaylistJson = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Best games',
  createdBy: CREATOR_ID,
  createdAt: 1000,
  updatedAt: 1000,
  isPublic: true,
  hideResults: false,
  hasSeries: false,
}
const LEAGUE_PLAYLIST: SharedPlaylistJson = {
  ...PLAYLIST,
  createdBy: undefined,
  leagueId: makeLeagueId('22222222-2222-4222-8222-222222222222'),
}

function renderMenu({
  as,
  playlist = PLAYLIST,
  isOpen,
}: {
  as?: SbUserId
  playlist?: SharedPlaylistJson
  isOpen?: boolean
}) {
  const store = createStore()
  store.dispatch({
    type: '@users/loadUsers',
    payload: [{ id: CREATOR_ID, name: 'alice' }] as any,
  })
  if (as !== undefined) {
    store.dispatch({
      type: '@auth/loadCurrentSession',
      payload: {
        user: { id: as, name: as === CREATOR_ID ? 'alice' : 'bob' } as SelfUserJson,
        permissions: {} as any,
      },
    })
    jotaiStore.set(bookmarkedPlaylistsAtom, { userId: as, playlists: [] })
  }
  const onDismiss = vi.fn()
  render(
    <ReduxProvider store={store}>
      <JotaiProvider store={jotaiStore}>
        <KeyListenerBoundary>
          <SharedPlaylistMenu playlist={playlist} isOpen={isOpen} onDismiss={onDismiss} />
        </KeyListenerBoundary>
      </JotaiProvider>
    </ReduxProvider>,
  )
  return { items: screen.getAllByRole('button').map(b => b.textContent), onDismiss }
}

describe('client/shared-playlists/shared-playlist-menu', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    push.mockReset()
    vi.mocked(openDialog).mockClear()
    jotaiStore.set(bookmarkedPlaylistsAtom, undefined)
  })

  const OPEN = 'Open playlist'
  const COPY = 'Copy link'
  const BOOKMARK = 'Bookmark'
  const PROFILE = 'View alice’s profile'
  const REPORT = 'Report name or page'

  test.each([
    ["someone else's playlist", { as: VIEWER_ID }, [OPEN, COPY, BOOKMARK, PROFILE, REPORT]],
    ["one's own playlist", { as: CREATOR_ID }, [OPEN, COPY, BOOKMARK, PROFILE]],
    ["a league's playlist", { as: VIEWER_ID, playlist: LEAGUE_PLAYLIST }, [OPEN, COPY, BOOKMARK]],
    ['a playlist while logged out', {}, [OPEN, COPY, PROFILE]],
    [
      'the playlist that is being shown',
      { as: VIEWER_ID, isOpen: true },
      [COPY, BOOKMARK, PROFILE, REPORT],
    ],
  ])('offers the actions for %s', (_, options, expected) => {
    expect(renderMenu(options).items).toEqual(expected)
  })

  test('opens the playlist', () => {
    const { onDismiss } = renderMenu({ as: VIEWER_ID })
    fireEvent.click(screen.getByText(OPEN))

    expect(push).toHaveBeenCalledExactlyOnceWith(`/replays/browse/${encodePrettyId(PLAYLIST.id)}`)
    expect(onDismiss).toHaveBeenCalled()
  })

  test('opens the dialog to report the playlist', () => {
    renderMenu({ as: VIEWER_ID })
    fireEvent.click(screen.getByText(REPORT))

    expect(openDialog).toHaveBeenCalledExactlyOnceWith({
      type: DialogType.ReportPlaylist,
      initData: { playlistId: PLAYLIST.id, name: 'Best games' },
    })
  })
})
