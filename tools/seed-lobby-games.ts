// Load the same env the servers use, so DATABASE_URL resolves identically.
import '../server/env'

import { EventEmitter } from 'node:events'
import { IncomingMessage } from 'node:http'
import { NydusClient, NydusServer } from 'nydus'
import { container } from 'tsyringe'
import { Result } from 'typescript-result'
import { GameType } from '../common/games/game-type'
import { GameClientAllianceState, GameClientResult, RawPlayerResult } from '../common/games/results'
import { BestOfSideIndex, LobbyBestOfSideNames } from '../common/lobbies/lobby-best-of'
import { MapInfo, SbMapId } from '../common/maps'
import { AssignedRaceChar } from '../common/races'
import { SbUser } from '../common/users/sb-user'
import { SbUserId } from '../common/users/sb-user-id'
import db from '../server/lib/db'
import { sql } from '../server/lib/db/sql'
import { setStore } from '../server/lib/files'
import LocalFileStore from '../server/lib/files/local-filesystem'
import { GameLifecycleEvents } from '../server/lib/games/game-lifecycle-events'
import { GameLoader, GameLoadRequest } from '../server/lib/games/game-loader'
import { updateGameConfig } from '../server/lib/games/game-models'
import GameResultService from '../server/lib/games/game-result-service'
import { GameplayActivityRegistry } from '../server/lib/games/gameplay-activity-registry'
import { registerGame } from '../server/lib/games/registration'
import { LobbyService } from '../server/lib/lobbies/lobby-service'
import { getSavedSeriesOfGames } from '../server/lib/lobbies/saved-lobby-series-models'
import logger from '../server/lib/logging/logger'
import { getMapInfos } from '../server/lib/maps/map-models'
import { MatchmakingSeasonsService } from '../server/lib/matchmaking/matchmaking-seasons'
import { Clock } from '../server/lib/time/clock'
import { FakeClock, StopCriteria } from '../server/lib/time/testing/fake-clock'
import { ActivityStatusService } from '../server/lib/users/activity-status-service'
import { findUsersByNameAsMap } from '../server/lib/users/user-model'
import { RequestSessionLookup } from '../server/lib/websockets/session-lookup'
import {
  ClientSocketsGroup,
  ClientSocketsManager,
  UserSocketsGroup,
  UserSocketsManager,
} from '../server/lib/websockets/socket-groups'
import { TypedPublisher } from '../server/lib/websockets/typed-publisher'

/**
 * Fills the local development database with games that were played in lobbies, some of them in
 * best-of series, for working on features that need such games without having to play any.
 *
 * The lobbies, game records, results and series (and the saved copies of the series) all come from
 * the code that the server runs for real lobbies. Only StarCraft, the relays, the players'
 * connections and the time are simulated.
 *
 * No replays are made. If the database has any from other games, the new games are linked to those,
 * so that they can be used where a replay is needed. What such a replay shows isn't what happened in
 * the game.
 *
 * Usage:
 *   pnpm run seed-lobby-games [player player player player]
 *
 * The players are `claude-1` to `claude-4` unless other usernames are given. The games end shortly
 * before the current time, and every run adds new ones.
 *
 * Requirements:
 *   - Dev Postgres running (see DATABASE_URL in .env)
 *   - The players exist (see `pnpm run seed-dev`)
 *   - At least one uploaded map for 4 or more players
 */

const DEFAULT_PLAYERS = ['claude-1', 'claude-2', 'claude-3', 'claude-4']
const RACES: ReadonlyArray<AssignedRaceChar> = ['t', 'z', 'p', 't']

const MINUTE_MS = 60 * 1000
/** How long before the current time the first lobby is created. */
const TOTAL_DURATION_MS = 195 * MINUTE_MS

interface Player extends SbUser {
  race: AssignedRaceChar
  user: UserSocketsGroup
  client: ClientSocketsGroup
}

/** A game that was started by a lobby, with what's needed to report its results. */
interface StartedGame {
  gameId: string
  request: GameLoadRequest
  resultCodes: ReadonlyMap<SbUserId, string>
}

/** Waits for something that happens some time after the call that caused it has completed. */
async function waitFor(isDone: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (isDone()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

/** A stand-in for the websocket server whose clients are connected but never receive anything. */
class SilentNydus extends EventEmitter {
  registerRoute() {}
  subscribeClient() {}
  unsubscribeClient() {}
  unsubscribeAll() {}
  publish() {}
}

class LobbyGamesSeeder {
  private readonly clock = new FakeClock()
  private readonly nydus = new SilentNydus() as unknown as NydusServer
  private readonly sessionLookup = new RequestSessionLookup()
  private readonly clientSockets = new ClientSocketsManager(this.nydus, this.sessionLookup)
  private readonly userSockets: UserSocketsManager
  private readonly lifecycleEvents = new GameLifecycleEvents(this.clock)
  private readonly resultService: GameResultService
  private readonly lobbyService: LobbyService

  private lastGame: StartedGame | undefined
  readonly gameIds: string[] = []

  constructor(private readonly maps: ReadonlyArray<MapInfo>) {
    this.clock.autoRunTimeouts = false
    this.clock.setCurrentTime(Date.now() - TOTAL_DURATION_MS)

    container.register(Clock, { useValue: this.clock })
    container.register(ClientSocketsManager, { useValue: this.clientSockets })
    this.userSockets = new UserSocketsManager(this.nydus, this.sessionLookup, async () => {})

    this.resultService = new GameResultService(
      this.clientSockets,
      new TypedPublisher(this.nydus),
      new TypedPublisher(this.nydus),
      // The jobs are for the server to run.
      { scheduleJob: () => {} } as any,
      new MatchmakingSeasonsService(this.clock),
      this.clock,
      // Only needed for matchmaking games
      {} as any,
      this.lifecycleEvents,
    )
    this.lobbyService = new LobbyService(
      new TypedPublisher(this.nydus),
      new GameplayActivityRegistry(
        new ActivityStatusService(
          new TypedPublisher(this.nydus),
          this.userSockets,
          this.clientSockets,
          this.clock,
        ),
      ),
      {
        loadGame: (request: GameLoadRequest) => this.loadGame(request),
      } as unknown as GameLoader,
      { isRestricted: async () => false } as any,
      { getRegions: async () => [] } as any,
      { warmRegions: () => {} } as any,
      this.userSockets,
      this.lifecycleEvents,
      this.clientSockets,
      this.clock,
      { clearAllMatching: async () => {} } as any,
    )
  }

  connect(user: SbUser, race: AssignedRaceChar): Player {
    const clientId = `seed-${user.id}`
    const request = { headers: {}, connection: {} } as IncomingMessage
    this.sessionLookup.set(request, {
      sessionId: clientId,
      userId: user.id,
      userName: user.name,
      clientId,
      address: '127.0.0.1',
      clientType: 'electron',
    })
    const socket = Object.assign(new EventEmitter(), { id: clientId, conn: { request } })
    ;(this.nydus as unknown as EventEmitter).emit('connection', socket as unknown as NydusClient)
    return {
      ...user,
      race,
      user: this.userSockets.getById(user.id)!,
      client: this.clientSockets.getById(user.id, clientId)!,
    }
  }

  /** Registers a game that a lobby starts, which then counts as having loaded for everyone. */
  private async loadGame(request: GameLoadRequest) {
    const { mapId, gameConfig } = request
    const { gameId, resultCodes } = await registerGame(
      mapId,
      gameConfig,
      new Date(this.clock.now()),
    )
    await updateGameConfig(gameId, { ...gameConfig, useNetcodeV2: true })
    this.gameIds.push(gameId)
    this.lastGame = { gameId, request, resultCodes }
    return Result.ok({ gameId })
  }

  private getMap(): MapInfo {
    return this.maps[this.gameIds.length % this.maps.length]
  }

  async advanceTime(ms: number) {
    const timeMillis = this.clock.now() + ms
    this.clock.setTimeout(() => {}, ms)
    await this.clock.runTimeoutsUntil({ criteria: StopCriteria.TimeReached, timeMillis })
  }

  async openLobby(
    name: string,
    [host, ...others]: ReadonlyArray<Player>,
    { gameType = GameType.OneVsOne }: { gameType?: GameType } = {},
  ) {
    const { id } = await this.lobbyService.createLobby({
      name,
      map: this.getMap().id,
      gameType,
      gameSubType: gameType === GameType.TopVsBottom ? 2 : undefined,
      race: host.race,
      user: host.user,
      client: host.client,
    })
    for (const player of others) {
      await this.join(id, player)
    }
    return id
  }

  async join(id: Parameters<LobbyService['joinLobby']>[0]['id'], player: Player) {
    await this.advanceTime(MINUTE_MS / 2)
    await this.lobbyService.joinLobby({
      id,
      race: player.race,
      user: player.user,
      client: player.client,
    })
  }

  leave(...players: ReadonlyArray<Player>) {
    for (const { client } of players) {
      this.lobbyService.leaveLobby({ client })
    }
  }

  /**
   * Plays the next game of a lobby. Every player reports the same outcome, in which the winner and
   * their team won. Without a winner, everyone was disconnected.
   */
  async playGame(host: Player, minutes: number, winner?: Player) {
    this.lastGame = undefined
    this.lobbyService.startCountdown({ client: host.client, force: true })
    await this.advanceTime(MINUTE_MS / 10)
    await waitFor(() => this.lastGame !== undefined, 'the game to start')
    const { gameId, request, resultCodes } = this.lastGame!
    await this.advanceTime(minutes * MINUTE_MS)

    const { teams } = request.gameConfig
    const humans = teams.flatMap((team, teamIndex) => team.map(p => ({ ...p, teamIndex })))
    const isTeamGame = teams.length > 1
    const winnerIds = new Set(
      isTeamGame
        ? teams.find(team => team.some(p => p.id === winner?.id))?.map(p => p.id)
        : winner && [winner.id],
    )
    const reportedPlayers = humans.map((p, i): RawPlayerResult => {
      let victoryState = GameClientResult.Disconnected
      if (winner) {
        victoryState = winnerIds.has(p.id) ? GameClientResult.Victory : GameClientResult.Defeat
      }
      return {
        userId: p.id,
        bwPlayerId: i,
        stormId: i,
        race: p.race as AssignedRaceChar,
        victoryState,
        alliances: Array.from({ length: 8 }, (_, other) =>
          isTeamGame && other !== i && humans[other]?.teamIndex === p.teamIndex
            ? GameClientAllianceState.AlliedVictory
            : GameClientAllianceState.Unallied,
        ),
      }
    })

    for (const { id } of humans) {
      await this.resultService.submitGameResults({
        gameId,
        report: {
          version: 2,
          userId: id,
          resultCode: resultCodes.get(id)!,
          time: minutes * MINUTE_MS + 7 * 1000 * this.gameIds.length,
          players: reportedPlayers,
          netPlayers: humans.map((_, stormId) => ({ stormId, wasDropped: false, hasQuit: true })),
          localPlayerLoseType: winner ? null : 'massDisconnect',
        },
        logger: logger as any,
      })
    }
    await waitFor(
      () =>
        Array.from(this.lobbyService.series.values()).some(games =>
          games.some(g => g.gameId === gameId && g.result),
        ),
      'the lobby to get the results',
    )
    await this.advanceTime(2 * MINUTE_MS)
    return gameId
  }

  /** Starts a best-of series in the lobby the host is in, with `null` as the length for none. */
  startSeries(
    host: Player,
    sides: [ReadonlyArray<Player>, ReadonlyArray<Player>],
    {
      length,
      playAll,
      title,
      sideNames,
    }: {
      length: number | null
      playAll?: boolean
      title?: string
      sideNames?: LobbyBestOfSideNames
    },
  ) {
    this.lobbyService.startBestOf({
      client: host.client,
      length,
      playAll,
      title,
      sides: [sides[0].map(p => p.id), sides[1].map(p => p.id)],
      sideNames,
    })
  }

  /** Adds a win to the running series by hand, e.g. for a game played in another lobby. */
  addSeriesWin(host: Player, winner: BestOfSideIndex) {
    this.lobbyService.addBestOfResult({ client: host.client, winner })
  }

  endSeries(host: Player) {
    this.lobbyService.endBestOf({ client: host.client })
  }
}

async function getPlayableMaps(): Promise<MapInfo[]> {
  const { client, done } = await db()
  try {
    const result = await client.query<{ id: SbMapId }>(sql`
      SELECT id FROM uploaded_maps WHERE removed_at IS NULL ORDER BY upload_date DESC LIMIT 20
    `)
    const maps = await getMapInfos(result.rows.map(r => r.id))
    return maps.filter(m => m.mapData.slots >= 4 && !m.mapData.isEud)
  } finally {
    done()
  }
}

/** Links the games to replays of other games, if there are any, and returns whether there were. */
async function linkReplays(gameIds: ReadonlyArray<string>): Promise<boolean> {
  const { client, done } = await db()
  try {
    const result = await client.query<{ id: string }>(sql`
      SELECT id FROM replay_files WHERE sb_data IS NOT NULL ORDER BY uploaded_at DESC LIMIT 20
    `)
    const replayIds = result.rows.map(r => r.id)
    if (!replayIds.length) {
      return false
    }
    for (const [i, gameId] of gameIds.entries()) {
      await client.query(sql`
        UPDATE games_users
        SET replay_file_id = ${replayIds[i % replayIds.length]}
        WHERE game_id = ${gameId}
      `)
    }
    return true
  } finally {
    done()
  }
}

async function main() {
  const names = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_PLAYERS
  const usersByName = await findUsersByNameAsMap(names)
  const missing = names.filter(n => !usersByName.has(n))
  if (names.length !== 4 || missing.length) {
    throw new Error(`Needs the usernames of 4 existing players, not found: ${missing.join(', ')}`)
  }
  // Info about maps includes their files' URLs, but none of the files are used.
  setStore(new LocalFileStore({ path: 'server/uploaded_files' }))
  const maps = await getPlayableMaps()
  if (!maps.length) {
    throw new Error('Needs an uploaded map for 4 or more players')
  }

  const seeder = new LobbyGamesSeeder(maps)
  const [a, b, c, d] = names.map((n, i) => seeder.connect(usersByName.get(n)!, RACES[i]))

  // A finished series between named teams. Players are spread across the teams as they join, so `a`
  // plays with `c`.
  await seeder.openLobby('2v2 final', [a, b, c, d], { gameType: GameType.TopVsBottom })
  seeder.startSeries(
    a,
    [
      [a, c],
      [b, d],
    ],
    {
      length: 3,
      title: '2v2 final',
      sideNames: ['Team Sunrise', 'Team Dusk'],
    },
  )
  await seeder.playGame(a, 14, a)
  await seeder.playGame(a, 21, b)
  await seeder.playGame(a, 17, a)
  seeder.leave(b, c, d, a)

  // A series whose lobby closed after its first game, and the one its players went on with in a new
  // lobby, whose host added the earlier win by hand.
  await seeder.openLobby('Semifinal', [b, d])
  seeder.startSeries(b, [[b], [d]], { length: 3, title: 'Semifinal' })
  await seeder.playGame(b, 9, d)
  seeder.leave(b, d)
  await seeder.openLobby('Semifinal again', [b, d])
  seeder.startSeries(b, [[b], [d]], { length: 3, title: 'Semifinal' })
  seeder.addSeriesWin(b, 1)
  await seeder.playGame(b, 12, b)
  await seeder.playGame(b, 26, b)
  seeder.leave(d, b)

  // A game that isn't in a series.
  await seeder.openLobby('Warm-up', [a, b])
  await seeder.playGame(a, 6, b)
  seeder.leave(b, a)

  // A group stage match that plays both of its games whatever the score, and ends level.
  await seeder.openLobby('Group A', [a, c])
  seeder.startSeries(a, [[a], [c]], { length: 2, playAll: true, title: 'Group A' })
  await seeder.playGame(a, 15, a)
  await seeder.playGame(a, 18, c)
  seeder.leave(c, a)

  // A show match with no set length, which the host ended.
  await seeder.openLobby('Show match', [c, d])
  seeder.startSeries(c, [[c], [d]], { length: null, title: 'Show match' })
  await seeder.playGame(c, 8, d)
  await seeder.playGame(c, 13, d)
  await seeder.playGame(c, 10, c)
  seeder.endSeries(c)
  seeder.leave(d, c)

  // A series that's still running: one of the players joined back during it, and nobody won its
  // third game.
  const lobby = await seeder.openLobby('Final', [a, b])
  seeder.startSeries(a, [[a], [b]], { length: 5, title: 'Final' })
  await seeder.playGame(a, 11, a)
  await seeder.playGame(a, 19, b)
  seeder.leave(b)
  await seeder.join(lobby, b)
  await seeder.playGame(a, 4)
  await seeder.playGame(a, 23, a)
  seeder.leave(b, a)

  const hasReplays = await linkReplays(seeder.gameIds)

  // Series are saved without anything waiting for it.
  await new Promise(resolve => setTimeout(resolve, 500))
  const series = await getSavedSeriesOfGames(seeder.gameIds)
  console.log(
    `Added ${seeder.gameIds.length} games ${hasReplays ? 'with' : 'without'} replays, ${series.length} series:`,
  )
  for (const { title, length, playAll, games, outcome } of series) {
    let format = 'No set length'
    if (length !== undefined) {
      format = playAll ? `All ${length} games` : `Best of ${length}`
    }
    console.log(
      `  ${title ?? 'Untitled'} (${format}, ${outcome?.kind ?? 'running'}): ${games.length} results`,
    )
  }
}

main().then(
  // The database pool would keep the process running.
  () => process.exit(0),
  err => {
    console.error(err)
    process.exit(1)
  },
)
