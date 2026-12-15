import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { encodePrettyId } from '../../common/pretty-id'
import { SharedPlaylistErrorCode } from '../../common/shared-playlists'
import createStore from '../create-store'
import { KeyListenerBoundary } from '../keyboard/key-listener'
import { FetchError } from '../network/fetch-errors'
import { ReportPlaylistDialog } from './report-playlist-dialog'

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

const PLAYLIST_ID = '11111111-1111-4111-8111-111111111111'

function renderDialog() {
  const close = vi.fn()
  render(
    <ReduxProvider store={createStore()}>
      <KeyListenerBoundary>
        <ReportPlaylistDialog
          onCancel={close}
          close={close}
          playlistId={PLAYLIST_ID}
          name='Rude name'
        />
      </KeyListenerBoundary>
    </ReduxProvider>,
  )
  return { close, submit: () => fireEvent.click(screen.getByText('Submit')) }
}

describe('client/shared-playlists/report-playlist-dialog', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    fetchJson.mockReset().mockResolvedValue(undefined)
    showSnackbar.mockReset()
  })

  test.each([
    [' It is rude ', { details: 'It is rude' }],
    ['', {}],
  ])('sends a report with details %j', async (details, expected) => {
    const { close, submit } = renderDialog()
    expect(screen.getByText('Rude name')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Details (optional)'), { target: { value: details } })
    submit()

    await waitFor(() => expect(close).toHaveBeenCalled())
    const [url, options] = fetchJson.mock.calls[0]
    expect(String(url)).toContain(`${encodePrettyId(PLAYLIST_ID)}/reports`)
    expect(JSON.parse(options.body)).toEqual(expected)
    expect(showSnackbar).toHaveBeenCalledExactlyOnceWith('Report sent.')
  })

  test.each([
    [409, SharedPlaylistErrorCode.AlreadyReported, /already reported this playlist/],
    [403, SharedPlaylistErrorCode.ReportingRestricted, /currently restricted from reporting/],
    [404, SharedPlaylistErrorCode.NotFound, /doesn’t exist/],
    [429, undefined, /too many reports recently/],
    [500, undefined, /Something went wrong/],
  ])('explains error %i and stays open', async (status, code, message) => {
    fetchJson.mockRejectedValue(
      new FetchError(new Response(null, { status }), JSON.stringify({ code })),
    )
    const { close, submit } = renderDialog()
    submit()

    expect(await screen.findByText(message)).toBeTruthy()
    expect(close).not.toHaveBeenCalled()
  })
})
