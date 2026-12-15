import { renderHook } from '@testing-library/react'
import i18next from 'i18next'
import { act } from 'react'
import { initReactI18next } from 'react-i18next'
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { DialogType } from '../dialogs/dialog-type'
import { downloadGameReplays, saveGameReplays } from '../games/action-creators'
import { useSeriesReplays } from './series-replays'

const { dispatch, showSnackbar } = vi.hoisted(() => ({ dispatch: vi.fn(), showSnackbar: vi.fn() }))

vi.mock('../redux-hooks', () => ({ useAppDispatch: () => dispatch }))
vi.mock('../snackbars/snackbar-overlay', () => ({
  useSnackbarController: () => ({ showSnackbar }),
}))
vi.mock('../logging/logger', () => ({ default: { error: vi.fn() } }))
vi.mock('../games/action-creators', () => ({
  downloadGameReplays: vi.fn(),
  saveGameReplays: vi.fn(),
}))

const GAME_IDS = ['game-1', 'game-2', 'game-3']

describe('client/replays/series-replays/useSeriesReplays', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  beforeEach(() => {
    for (const fn of [dispatch, showSnackbar, downloadGameReplays, saveGameReplays]) {
      vi.mocked(fn).mockReset()
    }
  })

  test.each([undefined, new Error('Game game-3 has no replay')])(
    "doesn't say how many replays are downloaded (error: %s)",
    error => {
      const { result } = renderHook(() => useSeriesReplays())
      act(() => result.current.downloadSeries(GAME_IDS))
      expect(result.current.isDownloading).toBe(true)

      const [gameIds, spec] = vi.mocked(downloadGameReplays).mock.lastCall!
      expect(gameIds).toEqual(GAME_IDS)
      act(() => (error ? spec.onError(error) : spec.onSuccess()))
      expect(result.current.isDownloading).toBe(false)

      expect(showSnackbar).toHaveBeenCalledExactlyOnceWith(expect.not.stringMatching(/\d/))
    },
  )

  test('saves a series right away if its results are shown', () => {
    const { result } = renderHook(() => useSeriesReplays())
    result.current.saveSeries(GAME_IDS, false)
    expect(saveGameReplays).toHaveBeenCalledExactlyOnceWith(GAME_IDS, expect.anything())
  })

  test('only saves a hidden series after a warning', () => {
    const { result } = renderHook(() => useSeriesReplays())
    result.current.saveSeries(GAME_IDS, true)
    expect(saveGameReplays).not.toHaveBeenCalled()

    const { payload } = dispatch.mock.lastCall![0]
    expect(payload.type).toBe(DialogType.SaveHiddenSeries)
    payload.initData.onConfirm()
    expect(saveGameReplays).toHaveBeenCalledExactlyOnceWith(GAME_IDS, expect.anything())
  })
})
