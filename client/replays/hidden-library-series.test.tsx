import { fireEvent, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { initReactI18next } from 'react-i18next'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import { ReplayLibraryEntry } from '../../common/replays-library'
import { HiddenLibrarySeries } from './hidden-library-series'

function makeGames(count: number): ReplayLibraryEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    path: `sb-game:${i}`,
    fileName: `sb-game:${i}`,
    fileSize: 0,
    gameTime: i,
    mapName: 'Eclipse',
    gameType: 2,
    durationFrames: 24 * 600,
    sbGameId: `game-${i}`,
    parseError: false,
    isRemote: true,
    players: ['alice', 'bob'].map((name, slot) => ({
      slot,
      team: slot + 1,
      name,
      race: 'p' as const,
      isComputer: false,
    })),
    series: { id: 'series', bestOf: 5, isHidden: true },
  }))
}

function setup(count: number) {
  const callbacks = {
    onSelect: vi.fn(),
    onGameContextMenu: vi.fn(),
    onSeriesContextMenu: vi.fn(),
    onDownload: vi.fn(),
    onShowResults: vi.fn(),
  }
  const { container, unmount } = render(
    <HiddenLibrarySeries
      entries={makeGames(count)}
      computerLabel='Computer'
      isDownloading={false}
      {...callbacks}
    />,
  )
  return { ...callbacks, container, unmount }
}

describe('client/replays/hidden-library-series', () => {
  beforeAll(async () => {
    await i18next
      .use(initReactI18next)
      .init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } })
  })

  test('looks the same however many games were played', () => {
    const getText = (count: number) => {
      const { container, unmount } = setup(count)
      const text = container.textContent
      unmount()
      return text
    }

    const text = getText(3)
    expect(text).toContain('alice vs bob')
    expect(text).toContain('Best of 5')
    expect(text).toContain('Game 5')
    expect(text).not.toContain('Game 6')
    expect(getText(4)).toBe(text)
    expect(getText(5)).toBe(text)
  })

  test('tells which game was clicked, even if it was not played', () => {
    const { onSelect, onGameContextMenu, onSeriesContextMenu } = setup(3)
    fireEvent.click(screen.getByText('Game 5'))
    expect(onSelect).toHaveBeenCalledWith(4)
    fireEvent.contextMenu(screen.getByText('Game 2'))
    expect(onGameContextMenu).toHaveBeenCalledWith(1, expect.anything())
    expect(onSeriesContextMenu).not.toHaveBeenCalled()
  })

  test('can be downloaded and shown', () => {
    const { onDownload, onShowResults } = setup(3)
    fireEvent.click(screen.getByTestId('download-series'))
    expect(onDownload).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('show-series-results'))
    expect(onShowResults).toHaveBeenCalled()
  })
})
