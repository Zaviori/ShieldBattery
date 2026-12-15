import { describe, expect, test } from 'vitest'
import { makeSbUserId, SbUserId } from '../users/sb-user-id'
import {
  BestOfGame,
  findBestOfWinner,
  findWinningSide,
  getBestOfScore,
  getMatchupKey,
  getWinsNeeded,
  toGameSides,
} from './best-of'

const [A, B, C, D] = [1, 2, 3, 4].map(makeSbUserId)

function makeGame(sides: SbUserId[][], ...winners: SbUserId[]): BestOfGame {
  return { sides, winners }
}

describe('common/games/best-of', () => {
  test('every player is their own side in a game with one team', () => {
    expect(toGameSides([[A, B, C]])).toEqual([[A], [B], [C]])
    expect(toGameSides([[A, B], [C]])).toEqual([[A, B], [C]])
  })

  test('teams without human players are not sides, and do not make their opponents split up', () => {
    expect(toGameSides([[A, B], []])).toEqual([[A, B]])
  })

  test('the matchup does not depend on the order of sides and players', () => {
    expect(
      getMatchupKey([
        [A, B],
        [C, D],
      ]),
    ).toBe(
      getMatchupKey([
        [D, C],
        [B, A],
      ]),
    )
    expect(
      getMatchupKey([
        [A, B],
        [C, D],
      ]),
    ).not.toBe(
      getMatchupKey([
        [A, C],
        [B, D],
      ]),
    )
  })

  test.each([
    [1, 1],
    [3, 2],
    [5, 3],
    [7, 4],
    [9, 5],
  ])('a best of %i takes %i wins', (bestOf, wins) => {
    expect(getWinsNeeded(bestOf)).toBe(wins)
  })

  test('a game is won by a side if only its players won', () => {
    expect(findWinningSide(makeGame([[A, B], [C]], A, B))).toEqual([A, B])
    expect(findWinningSide(makeGame([[A, B], [C]], B))).toEqual([A, B])
    expect(findWinningSide(makeGame([[A], [B]]))).toBeUndefined()
    expect(findWinningSide(makeGame([[A], [B]], A, B))).toBeUndefined()
  })

  test('the score follows the players when they change places', () => {
    const score = getBestOfScore([
      makeGame([[A], [B]], A),
      makeGame([[B], [A]], A),
      makeGame([[B], [A]], B),
      makeGame([[A], [B]]),
    ])

    expect(score).toEqual([
      { players: [A], wins: 2 },
      { players: [B], wins: 1 },
    ])
    expect(findBestOfWinner(score, 3)).toEqual({ players: [A], wins: 2 })
    expect(findBestOfWinner(score, 5)).toBeUndefined()
  })

  test('there is no score before the first game', () => {
    expect(getBestOfScore([])).toEqual([])
    expect(findBestOfWinner([], 3)).toBeUndefined()
  })
})
