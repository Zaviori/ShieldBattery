import { TFunction } from 'i18next'
import { SeriesFormat } from '../../common/games/best-of'

/** Returns how long a series is played, as it's shown with the series (e.g. "Best of 5"). */
export function getSeriesFormatText(t: TFunction, { bestOf, playAll, noSetLength }: SeriesFormat) {
  if (noSetLength) {
    return t('replays.sharedPlaylist.openEnded', 'Open-ended series')
  }
  if (playAll) {
    return t('replays.sharedPlaylist.playAll', {
      defaultValue_one: '{{count}} game',
      defaultValue_other: 'All {{count}} games',
      count: bestOf,
    })
  }
  return t('replays.sharedPlaylist.bestOf', { defaultValue: 'Best of {{games}}', games: bestOf })
}

/**
 * Returns how long a series is played, to put in parentheses after other text (e.g. "best of 5").
 */
export function getSeriesFormatSubtext(
  t: TFunction,
  { bestOf, playAll, noSetLength }: SeriesFormat,
) {
  if (noSetLength) {
    return t('replays.sharedPlaylist.openEndedSubtext', 'open-ended')
  }
  if (playAll) {
    return t('replays.sharedPlaylist.playAllSubtext', {
      defaultValue_one: '{{count}} game',
      defaultValue_other: 'all {{count}} games',
      count: bestOf,
    })
  }
  return t('replays.sharedPlaylist.bestOfSubtext', {
    defaultValue: 'best of {{games}}',
    games: bestOf,
  })
}
