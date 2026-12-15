import { describe, expect, test } from 'vitest'
import { GameType } from '../../common/games/game-type'
import { GameRecordJson } from '../../common/games/games'
import { makeSbUserId, SbUserId } from '../../common/users/sb-user-id'
import { getReplayDurationMs, toRemoteReplayGame } from './remote-replay-game'

const ALICE = makeSbUserId(1)
const BOB = makeSbUserId(2)

function makeGame(props: Partial<GameRecordJson> = {}): GameRecordJson {
  return {
    id: 'game',
    startTime: 1000,
    gameLength: 10 * 60 * 1000,
    config: {
      gameType: GameType.TopVsBottom,
      teams: [
        [{ id: ALICE, race: 'r', isComputer: false }],
        [
          { id: BOB, race: 't', isComputer: false },
          { id: makeSbUserId(0), race: 'z', isComputer: true },
        ],
      ],
    },
    results: null,
    ...props,
  } as unknown as GameRecordJson
}

const getUserName = (id: SbUserId) => (id === ALICE ? 'alice' : 'bob')

describe('client/shared-playlists/remote-replay-game', () => {
  test('describes a game the way its replay would', () => {
    const game = toRemoteReplayGame(makeGame(), 'Eclipse', getUserName)
    expect(game).toEqual({
      gameId: 'game',
      gameTime: 1000,
      mapName: 'Eclipse',
      gameType: 15,
      durationFrames: 14400,
      players: [
        { slot: 0, team: 1, name: 'alice', race: 'r', isComputer: false, sbUserId: ALICE },
        { slot: 1, team: 2, name: 'bob', race: 't', isComputer: false, sbUserId: BOB },
        { slot: 2, team: 2, name: '', race: 'z', isComputer: true, sbUserId: undefined },
      ],
    })
    expect(getReplayDurationMs(game)).toBe(10 * 60 * 1000)
  })

  test('includes only what identifies the replay that the server has', () => {
    const replay = { id: 'replay', hash: 'abc', url: 'https://example.org/signed' }
    const game = toRemoteReplayGame(makeGame(), 'Eclipse', getUserName, replay)
    expect(game.serverReplay).toEqual({ id: 'replay', hash: 'abc' })
  })

  test('uses the race that a random player got', () => {
    const results = [[ALICE, { race: 'p', result: 'win', apmValue: 0 }]]
    const game = toRemoteReplayGame(
      makeGame({ results: results as GameRecordJson['results'] }),
      'Eclipse',
      getUserName,
    )
    expect(game.players.map(p => p.race)).toEqual(['p', 't', 'z'])
  })
})
