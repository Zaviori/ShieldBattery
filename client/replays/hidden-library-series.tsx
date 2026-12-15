import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { ReplayLibraryEntry } from '../../common/replays-library'
import { MaterialIcon } from '../icons/material/material-icon'
import { TextButton } from '../material/button'
import { MenuItem } from '../material/menu/item'
import { HiddenSeriesCard } from '../shared-playlists/hidden-series-card'
import { getSeriesFormatText } from '../shared-playlists/series-format-text'
import { SeriesActions, SeriesHeader, SeriesPlayers } from '../shared-playlists/series-header'
import { bodyMedium } from '../styles/typography'
import { getReplayDisplayTeams, playersToDisplayTeams } from './replay-library-helpers'
import { DownloadSeriesButton } from './series-replays'

// Space around an item of a virtualized list has to be part of the item's own size.
const Root = styled.div`
  padding-bottom: 16px;
`

const LengthText = styled.div`
  ${bodyMedium};
  color: var(--theme-on-surface-variant);
`

/** A best-of series in a local playlist, shown without giving away how it went. */
export function HiddenLibrarySeries({
  entries,
  selectedIndex,
  computerLabel,
  isDownloading,
  onSelect,
  onGameContextMenu,
  onSeriesContextMenu,
  onDownload,
  onShowResults,
}: {
  /** The replays of the games that were played, in order. */
  entries: ReadonlyArray<ReplayLibraryEntry>
  /** Which of the series' games is selected (counted from 0), if any. */
  selectedIndex?: number
  computerLabel: string
  isDownloading: boolean
  onSelect: (index: number) => void
  onGameContextMenu: (index: number, event: React.MouseEvent) => void
  onSeriesContextMenu: (event: React.MouseEvent) => void
  /** Present only if the series can be downloaded. */
  onDownload?: () => void
  onShowResults: () => void
}) {
  const { t } = useTranslation()
  const [firstGame] = entries
  const series = firstGame.series!
  const players = playersToDisplayTeams(getReplayDisplayTeams(firstGame.players), computerLabel)
    .map(team => team.map(p => p.name).join(', '))
    .join(' vs ')

  return (
    <Root>
      <HiddenSeriesCard
        bestOf={series.bestOf}
        playedCount={entries.length}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
        onContextMenu={onGameContextMenu}
        header={
          <SeriesHeader data-testid='series-heading' onContextMenu={onSeriesContextMenu}>
            <SeriesPlayers>{players}</SeriesPlayers>
            <SeriesActions>
              <LengthText>{getSeriesFormatText(t, series)}</LengthText>
              {onDownload ? (
                <DownloadSeriesButton isDownloading={isDownloading} onClick={onDownload} />
              ) : null}
              <TextButton
                label={t('replays.series.showResults', 'Show results')}
                iconStart={<MaterialIcon icon='visibility' />}
                onClick={onShowResults}
                testName='show-series-results'
              />
            </SeriesActions>
          </SeriesHeader>
        }
      />
    </Root>
  )
}

/**
 * Builds the menu items for a best-of series with hidden results. They're all for the whole series,
 * since what's only for one of its games could give away which ones were played.
 *
 * Returns a flat array of keyed `MenuItem` elements so each one stays a direct child of `MenuList`
 * (see `getReplayActionMenuItems`).
 */
export function getHiddenSeriesMenuItems({
  closeMenu,
  replayItems,
  onShowResults,
  onOpenAddToPlaylist,
  onRemoveFromPlaylist,
  t,
}: {
  closeMenu: () => void
  /** The items for getting the series' replays, if there are any to get. */
  replayItems: React.ReactNode[]
  onShowResults: () => void
  onOpenAddToPlaylist: (event: React.MouseEvent | KeyboardEvent) => void
  onRemoveFromPlaylist: () => void
  t: TFunction
}): React.ReactNode[] {
  return [
    <MenuItem
      key='show-results'
      icon={<MaterialIcon icon='visibility' />}
      text={t('replays.series.showResults', 'Show results')}
      onClick={() => {
        closeMenu()
        onShowResults()
      }}
    />,
    ...replayItems,
    <MenuItem
      key='add-series-to-playlist'
      icon={<MaterialIcon icon='playlist_add' />}
      text={t('replays.library.addSeriesToPlaylist', 'Add whole series to playlist…')}
      onClick={event => {
        closeMenu()
        onOpenAddToPlaylist(event)
      }}
    />,
    <MenuItem
      key='remove-series-from-playlist'
      icon={<MaterialIcon icon='playlist_remove' />}
      text={t('replays.series.removeFromPlaylist', 'Remove whole series from playlist')}
      onClick={() => {
        closeMenu()
        onRemoveFromPlaylist()
      }}
    />,
  ]
}
