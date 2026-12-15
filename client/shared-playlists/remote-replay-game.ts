import { ReadonlyDeep } from 'type-fest'
import { GameType } from '../../common/games/game-type'
import { GameRecordJson } from '../../common/games/games'
import { SupportedReplayGameType } from '../../common/replays'
import { RemoteReplayGame, ServerReplay } from '../../common/replays-library'
import { SbUserId } from '../../common/users/sb-user-id'

const REPLAY_FRAMES_PER_SECOND = 24

const GAME_TYPE_TO_REPLAY: Record<GameType, SupportedReplayGameType> = {
  [GameType.Melee]: SupportedReplayGameType.Melee,
  [GameType.FreeForAll]: SupportedReplayGameType.FreeForAll,
  [GameType.OneVsOne]: SupportedReplayGameType.OneVsOne,
  [GameType.TopVsBottom]: SupportedReplayGameType.TopVsBottom,
  [GameType.TeamMelee]: SupportedReplayGameType.TeamMelee,
  [GameType.TeamFreeForAll]: SupportedReplayGameType.TeamFreeForAll,
  [GameType.UseMapSettings]: SupportedReplayGameType.UseMapSettings,
}

/** Returns how long a game lasted. */
export function getReplayDurationMs({ durationFrames }: RemoteReplayGame): number {
  return (durationFrames * 1000) / REPLAY_FRAMES_PER_SECOND
}

/**
 * Returns what the local replay library has to know about a game to list it in a playlist without
 * having its replay.
 */
export function toRemoteReplayGame(
  game: ReadonlyDeep<GameRecordJson>,
  mapName: string,
  getUserName: (id: SbUserId) => string,
  serverReplay?: ServerReplay,
): RemoteReplayGame {
  const races = new Map((game.results ?? []).map(([id, { race }]) => [id, race] as const))
  return {
    gameId: game.id,
    gameTime: game.startTime,
    mapName,
    gameType: GAME_TYPE_TO_REPLAY[game.config.gameType],
    durationFrames: Math.round(((game.gameLength ?? 0) * REPLAY_FRAMES_PER_SECOND) / 1000),
    players: game.config.teams
      .flatMap((team, i) => team.map(player => ({ player, team: i + 1 })))
      .map(({ player, team }, slot) => ({
        slot,
        team,
        name: player.isComputer ? '' : getUserName(player.id),
        race: (player.isComputer ? undefined : races.get(player.id)) ?? player.race,
        isComputer: player.isComputer,
        sbUserId: player.isComputer ? undefined : player.id,
      })),
    serverReplay: serverReplay && { id: serverReplay.id, hash: serverReplay.hash },
  }
}
