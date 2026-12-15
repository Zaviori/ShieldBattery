import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { ALL_BEST_OF, BestOf } from '../../common/games/best-of'
import { SelectOption } from '../material/select/option'
import { Select } from '../material/select/select'
import { bodyMedium } from '../styles/typography'
import { GameSeries } from './game-series'
import { getSeriesFormatSubtext, getSeriesFormatText } from './series-format-text'

const LengthText = styled.div`
  ${bodyMedium};
  flex-shrink: 0;
  color: var(--theme-on-surface-variant);
`

const LengthSelect = styled(Select)`
  width: 232px;
  flex-shrink: 0;
`

/** How many games a series is played over at most, which can be changed if `onChange` is given. */
export function SeriesLength({
  series,
  onChange,
}: {
  series: GameSeries
  /** Called with `null` if the length should be worked out from the series' games. */
  onChange?: (bestOf: BestOf | null) => void
}) {
  const { t } = useTranslation()
  const getText = (games: number) =>
    t('replays.sharedPlaylist.bestOf', { defaultValue: 'Best of {{games}}', games })

  if (!onChange) {
    return <LengthText>{getSeriesFormatText(t, series)}</LengthText>
  }

  const automaticText = series.isLengthChosen
    ? t('replays.sharedPlaylist.automaticLength', 'Automatic')
    : t('replays.sharedPlaylist.automaticFormat', {
        defaultValue: 'Automatic ({{format}})',
        format: getSeriesFormatSubtext(t, series),
      })

  return (
    <LengthSelect
      ariaLabel={t('replays.sharedPlaylist.seriesLength', 'Series length')}
      value={series.isLengthChosen ? series.bestOf : 0}
      dense={true}
      allowErrors={false}
      onChange={(value: number) => onChange(ALL_BEST_OF.find(b => b === value) ?? null)}>
      {[0, ...ALL_BEST_OF].map(value => (
        <SelectOption key={value} value={value} text={value ? getText(value) : automaticText} />
      ))}
    </LengthSelect>
  )
}
