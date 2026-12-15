import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { FilterChip } from '../material/filter-chip'
import { ContainerLevel, containerStyles } from '../styles/colors'
import { getShownLength } from './game-series'

const Root = styled.div`
  ${containerStyles(ContainerLevel.Low)};
  padding: 12px 16px;
  border-radius: 8px;

  display: flex;
  flex-direction: column;
  gap: 8px;
`

const GameChips = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`

/**
 * Shows a best-of series without giving away how it went: it has all the games it could have had, so
 * that a series that ended early looks the same as one that didn't.
 */
export function HiddenSeriesCard({
  bestOf,
  playedCount,
  header,
  selectedIndex,
  onSelect,
  onContextMenu,
}: {
  bestOf: number
  /** How many games were played. */
  playedCount: number
  header: React.ReactNode
  /** Which of the series' games is selected (counted from 0), if any. */
  selectedIndex?: number
  onSelect: (index: number) => void
  onContextMenu: (index: number, event: React.MouseEvent) => void
}) {
  const { t } = useTranslation()

  return (
    <Root data-testid='hidden-series'>
      {header}
      <GameChips>
        {Array.from({ length: getShownLength(bestOf, playedCount) }, (_, index) => (
          <div key={index} onContextMenu={event => onContextMenu(index, event)}>
            <FilterChip
              label={t('replays.sharedPlaylist.gameNumber', {
                defaultValue: 'Game {{number}}',
                number: index + 1,
              })}
              selected={selectedIndex === index}
              checkmark={false}
              onClick={() => onSelect(index)}
            />
          </div>
        ))}
      </GameChips>
    </Root>
  )
}
