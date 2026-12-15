import { act, renderHook, waitFor } from '@testing-library/react'
import { Provider as JotaiProvider } from 'jotai'
import { ReactNode } from 'react'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { makeLeagueId } from '../../common/leagues/leagues'
import { encodePrettyId } from '../../common/pretty-id'
import { SharedPlaylistErrorCode, SharedPlaylistJson } from '../../common/shared-playlists'
import { SelfUserJson } from '../../common/users/sb-user'
import { makeSbUserId, SbUserId } from '../../common/users/sb-user-id'
import createStore from '../create-store'
import { jotaiStore } from '../jotai-store'
import { FetchError } from '../network/fetch-errors'
import {
  addBookmarkedPlaylist,
  bookmarkedPlaylistsAtom,
  useBookmarkedPlaylists,
  useLoadBookmarkedPlaylists,
} from './bookmarked-playlists'
import { useToggleBookmark } from './use-toggle-bookmark'

const { fetchJson, showSnackbar } = vi.hoisted(() => ({
  fetchJson: vi.fn(),
  showSnackbar: vi.fn(),
}))

vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson,
}))
vi.mock('../snackbars/snackbar-overlay', () => ({
  useSnackbarController: () => ({ showSnackbar }),
}))
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (_key: string, value: string) => value }),
}))

const SELF_ID = makeSbUserId(1)
const OTHER_ID = makeSbUserId(2)

function makePlaylist(n: number, createdBy = OTHER_ID): SharedPlaylistJson {
  return {
    id: `11111111-1111-4111-8111-00000000000${n}`,
    name: `Playlist ${n}`,
    createdBy,
    createdAt: 1000,
    updatedAt: 1000,
    isPublic: true,
    hideResults: false,
    hasSeries: false,
  }
}

let store: ReturnType<typeof createStore>

function logIn(id: SbUserId) {
  store.dispatch({
    type: '@auth/loadCurrentSession',
    payload: { user: { id, name: 'self' } as SelfUserJson, permissions: {} as any },
  })
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ReduxProvider store={store}>
      <JotaiProvider store={jotaiStore}>{children}</JotaiProvider>
    </ReduxProvider>
  )
}

const getNames = () => jotaiStore.get(bookmarkedPlaylistsAtom)?.playlists.map(p => p.name)

describe('client/shared-playlists/bookmarked-playlists', () => {
  beforeEach(() => {
    store = createStore()
    fetchJson.mockReset().mockResolvedValue(undefined)
    showSnackbar.mockReset()
    jotaiStore.set(bookmarkedPlaylistsAtom, undefined)
  })

  describe('loading', () => {
    const renderBookmarks = () =>
      renderHook(
        () => {
          useLoadBookmarkedPlaylists()
          return useBookmarkedPlaylists()
        },
        { wrapper },
      )

    test("loads the current user's bookmarks", async () => {
      logIn(SELF_ID)
      fetchJson.mockResolvedValue({ playlists: [makePlaylist(1)] })
      const { result } = renderBookmarks()

      expect(result.current).toBeUndefined()
      await waitFor(() => expect(result.current).toEqual([makePlaylist(1)]))
    })

    test("doesn't ask for bookmarks while logged out", () => {
      renderBookmarks()
      expect(fetchJson).not.toHaveBeenCalled()
    })

    test("doesn't show the bookmarks of the account that was used before", async () => {
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: OTHER_ID, playlists: [makePlaylist(1)] })
      logIn(SELF_ID)
      fetchJson.mockResolvedValue({ playlists: [makePlaylist(2)] })
      const { result } = renderBookmarks()

      expect(result.current).toBeUndefined()
      await waitFor(() => expect(result.current).toEqual([makePlaylist(2)]))
    })

    test('keeps a bookmark that was added while loading', async () => {
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: SELF_ID, playlists: [] })
      logIn(SELF_ID)
      let respond!: (response: unknown) => void
      fetchJson.mockReturnValue(new Promise(resolve => (respond = resolve)))
      renderBookmarks()

      await act(async () => {
        addBookmarkedPlaylist(SELF_ID, makePlaylist(1))
        respond({ playlists: [] })
      })
      expect(getNames()).toEqual(['Playlist 1'])
    })
  })

  describe('useToggleBookmark', () => {
    const renderToggle = (playlist: SharedPlaylistJson) =>
      renderHook(() => useToggleBookmark(playlist), { wrapper })

    test("isn't available while logged out, or until the bookmarks were loaded", () => {
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: SELF_ID, playlists: [] })
      expect(renderToggle(makePlaylist(1)).result.current).toBeUndefined()

      jotaiStore.set(bookmarkedPlaylistsAtom, undefined)
      logIn(SELF_ID)
      expect(renderToggle(makePlaylist(1)).result.current).toBeUndefined()
    })

    test.each([
      ["someone else's playlist", OTHER_ID],
      ["one's own playlist", SELF_ID],
    ])('adds and removes a bookmark of %s', async (_, createdBy) => {
      logIn(SELF_ID)
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: SELF_ID, playlists: [makePlaylist(1)] })
      const playlist = makePlaylist(2, createdBy)
      const { result } = renderToggle(playlist)

      act(() => result.current!.toggle())
      expect(result.current).toMatchObject({ bookmarked: false, saving: true })
      await waitFor(() => expect(result.current?.bookmarked).toBe(true))
      expect(getNames()).toEqual(['Playlist 1', 'Playlist 2'])

      act(() => result.current!.toggle())
      await waitFor(() => expect(result.current?.bookmarked).toBe(false))
      expect(getNames()).toEqual(['Playlist 1'])

      expect(fetchJson.mock.calls.map(([url, { method }]) => [method, String(url)])).toEqual([
        ['PUT', expect.stringContaining(`${encodePrettyId(playlist.id)}/bookmark`)],
        ['DELETE', expect.stringContaining(`${encodePrettyId(playlist.id)}/bookmark`)],
      ])
    })

    test("adds and removes a bookmark of a league's games", async () => {
      const leagueId = makeLeagueId('22222222-2222-4222-8222-222222222222')
      const leaguePlaylist = { ...makePlaylist(3), createdBy: undefined, leagueId, name: 'Cup' }
      logIn(SELF_ID)
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: SELF_ID, playlists: [makePlaylist(1)] })
      fetchJson.mockResolvedValueOnce({ playlist: leaguePlaylist })
      const { result } = renderHook(() => useToggleBookmark({ leagueId }), { wrapper })

      act(() => result.current!.toggle())
      await waitFor(() => expect(result.current?.bookmarked).toBe(true))
      expect(getNames()).toEqual(['Playlist 1', 'Cup'])

      act(() => result.current!.toggle())
      await waitFor(() => expect(result.current?.bookmarked).toBe(false))
      expect(getNames()).toEqual(['Playlist 1'])

      expect(fetchJson.mock.calls.map(([url, { method }]) => [method, String(url)])).toEqual([
        ['PUT', expect.stringContaining(`leagues/${leagueId}/bookmark`)],
        ['DELETE', expect.stringContaining(`${encodePrettyId(leaguePlaylist.id)}/bookmark`)],
      ])
    })

    test.each([
      [409, SharedPlaylistErrorCode.TooManyBookmarks, /too many bookmarked playlists/],
      [500, undefined, /error changing the bookmark/],
    ])('leaves the bookmarks as they were after error %i', async (status, code, message) => {
      logIn(SELF_ID)
      jotaiStore.set(bookmarkedPlaylistsAtom, { userId: SELF_ID, playlists: [] })
      fetchJson.mockRejectedValue(
        new FetchError(new Response(null, { status }), JSON.stringify({ code })),
      )
      const { result } = renderToggle(makePlaylist(1))
      act(() => result.current!.toggle())

      await waitFor(() =>
        expect(showSnackbar).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(message)),
      )
      expect(result.current).toMatchObject({ bookmarked: false, saving: false })
      expect(getNames()).toEqual([])
    })
  })
})
