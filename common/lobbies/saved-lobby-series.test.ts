import { describe, expect, test } from 'vitest'
import { makeSbUserId } from '../users/sb-user-id'
import { LobbyBestOfJson } from './lobby-best-of'
import { getSavedSeriesGameIds, toSavedLobbySeries } from './saved-lobby-series'

const H = makeSbUserId(1)
const J = makeSbUserId(2)

const BEST_OF: LobbyBestOfJson = {
  id: '1',
  title: 'Final',
  length: 4,
  playAll: true,
  sides: [[H], [J]],
  sideNames: ['Top', 'Bottom'],
  displayNames: [{ userId: H, name: 'Champ' }],
  games: [
    { gameId: 'game-1', players: [[H], [J]], status: 'won', winner: 0 },
    { resultId: 'forfeit', status: 'won', winner: 1 },
    { gameId: 'game-2', players: [[H], [J]], status: 'noWinner' },
  ],
  overlay: { line1: 'Caster' },
}

describe('common/lobbies/saved-lobby-series', () => {
  test('saves what the lobby showed, without what only the in-game overlay shows', () => {
    expect(toSavedLobbySeries('saved', H, BEST_OF)).toEqual({
      id: 'saved',
      hostId: H,
      title: 'Final',
      length: 4,
      playAll: true,
      sides: [[H], [J]],
      sideNames: ['Top', 'Bottom'],
      games: BEST_OF.games,
    })
  })

  test('leaves out what a series does not have', () => {
    expect(
      toSavedLobbySeries('saved', undefined, { id: '1', sides: [[H], [J]], games: [] }),
    ).toEqual({ id: 'saved', sides: [[H], [J]], games: [] })
  })

  test('lists the games launched as part of a series, not the results added by hand', () => {
    expect(getSavedSeriesGameIds(BEST_OF)).toEqual(['game-1', 'game-2'])
  })
})
