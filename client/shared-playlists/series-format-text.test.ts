import { TFunction } from 'i18next'
import { describe, expect, test } from 'vitest'
import { getSeriesFormatSubtext, getSeriesFormatText } from './series-format-text'

/** Fills in the English text the way i18next does, for the plural form of `count` if there is one. */
const t = ((key: string, options: string | Record<string, any> = {}) => {
  if (typeof options === 'string') {
    return options
  }
  let text: string = options.defaultValue
  if (options.count !== undefined) {
    text = options.count === 1 ? options.defaultValue_one : options.defaultValue_other
  }
  return text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name]))
}) as unknown as TFunction

describe('shared-playlists/series-format-text', () => {
  test('says how long a series is played', () => {
    expect(getSeriesFormatText(t, { bestOf: 5 })).toBe('Best of 5')
    expect(getSeriesFormatText(t, { bestOf: 4 })).toBe('Best of 4')
    expect(getSeriesFormatText(t, { bestOf: 2, playAll: true })).toBe('All 2 games')
    expect(getSeriesFormatText(t, { bestOf: 3, noSetLength: true })).toBe('Open-ended series')
  })

  test('says how long a series is played, to follow other text', () => {
    expect(getSeriesFormatSubtext(t, { bestOf: 5 })).toBe('best of 5')
    expect(getSeriesFormatSubtext(t, { bestOf: 1, playAll: true })).toBe('1 game')
    expect(getSeriesFormatSubtext(t, { bestOf: 2, playAll: true })).toBe('all 2 games')
    expect(getSeriesFormatSubtext(t, { bestOf: 3, noSetLength: true })).toBe('open-ended')
  })
})
