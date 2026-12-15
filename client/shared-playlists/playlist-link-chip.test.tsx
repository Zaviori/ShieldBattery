import { render, screen } from '@testing-library/react'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { encodePrettyId } from '../../common/pretty-id'
import createStore from '../create-store'
import { parseMessageText } from '../messaging/common-message-layout'
import { FetchError } from '../network/fetch-errors'
import { getServerOrigin } from '../network/server-url'
import { playlistIdFromMessageLink, resetLinkedPlaylistsForTesting } from './playlist-link-chip'

const fetchJson = vi.hoisted(() => vi.fn())
vi.mock('../network/fetch', async importOriginal => ({
  ...(await importOriginal<typeof import('../network/fetch')>()),
  fetchJson,
}))

const ID = '01a2758c-f2a3-716f-9c0e-36be9fcf2aeb'
const PLAYLIST_URL = `${getServerOrigin()}/playlists/${encodePrettyId(ID)}`

function makeNotFoundError() {
  return new FetchError(new Response('', { status: 404, statusText: 'Not Found' }), '')
}

function renderMessage(text: string) {
  render(
    <ReduxProvider store={createStore()}>
      <div data-testid='message'>{parseMessageText(text, { interactive: true }).nodes}</div>
    </ReduxProvider>,
  )
}

describe('client/shared-playlists/playlist-link-chip', () => {
  beforeEach(() => {
    resetLinkedPlaylistsForTesting()
    fetchJson.mockReset()
  })

  test('recognizes links to playlists', () => {
    expect(playlistIdFromMessageLink(PLAYLIST_URL)).toBe(ID)
    expect(playlistIdFromMessageLink(`${PLAYLIST_URL}/`)).toBe(ID)
    expect(playlistIdFromMessageLink(PLAYLIST_URL.replace('/playlists/', '/replays/browse/'))).toBe(
      ID,
    )
  })

  test("doesn't recognize other links", () => {
    for (const link of [
      `https://example.com/playlists/${encodePrettyId(ID)}`,
      `${getServerOrigin()}/playlists/`,
      `${getServerOrigin()}/playlists/not-an-id`,
      `${getServerOrigin()}/replays/browse?name=cup`,
      `${getServerOrigin()}/games/${encodePrettyId(ID)}`,
      `${PLAYLIST_URL}/more`,
    ]) {
      expect(playlistIdFromMessageLink(link)).toBeUndefined()
    }
  })

  test('shows the name of the playlist instead of the URL', async () => {
    fetchJson.mockResolvedValue({ playlist: { id: ID, name: 'Sample Cup' } })
    renderMessage(`watch ${PLAYLIST_URL} and ${PLAYLIST_URL}`)

    expect(screen.getByTestId('message').textContent).not.toContain('http')
    const names = await screen.findAllByText('Sample Cup')
    expect(names).toHaveLength(2)
    expect(names[0].closest('a')?.getAttribute('href')).toContain(encodePrettyId(ID))
    expect(fetchJson).toHaveBeenCalledTimes(1)
  })

  test('still links to the playlist if its name can’t be loaded', async () => {
    fetchJson.mockRejectedValue(new Error('offline'))
    renderMessage(PLAYLIST_URL)

    const name = await screen.findByText('Playlist')
    expect(name.closest('a')?.getAttribute('href')).toContain(encodePrettyId(ID))
  })

  test("says so if the playlist doesn't exist", async () => {
    fetchJson.mockRejectedValue(makeNotFoundError())
    renderMessage(PLAYLIST_URL)

    expect(await screen.findByText('Unavailable playlist')).toBeTruthy()
  })

  test("doesn't fetch every playlist in messages full of links", () => {
    fetchJson.mockReturnValue(new Promise(() => {}))
    const links = Array.from({ length: 30 }, (_, i) =>
      PLAYLIST_URL.replace(encodePrettyId(ID), encodePrettyId(ID.slice(0, -2) + (i + 10))),
    )
    renderMessage(links.join(' '))

    expect(screen.getAllByTestId('playlist-link-name')).toHaveLength(30)
    expect(fetchJson).toHaveBeenCalledTimes(10)
  })
})
