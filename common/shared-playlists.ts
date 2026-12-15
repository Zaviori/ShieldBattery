import { BestOf, GameSeriesJson } from './games/best-of'
import { GetGamesResponse } from './games/games'
import { LeagueId } from './leagues/leagues'
import { encodePrettyId } from './pretty-id'
import { urlPath } from './urls'
import { SbUser } from './users/sb-user'
import { SbUserId } from './users/sb-user-id'

export const MAX_PLAYLIST_NAME_LENGTH = 64

/** The most games one shared playlist can hold. */
export const MAX_SHARED_PLAYLIST_GAMES = 100

/** The longest explanation that can be given with a report of a playlist. */
export const MAX_PLAYLIST_REPORT_DETAILS_LENGTH = 1000

/** The most players that public playlists can be filtered by at once. */
export const MAX_PLAYLIST_PLAYER_FILTERS = 8

/** The longest page that a playlist can have, in characters. */
export const MAX_PLAYLIST_PAGE_LENGTH = 20000

/**
 * What a link to a game ends with if it's for the whole series that the game is in, rather than for
 * the game alone.
 */
export const SERIES_LINK_HASH = '#series'

/** The most shared playlists one user can have bookmarked. */
export const MAX_BOOKMARKED_PLAYLISTS = 200

export interface SharedPlaylistJson {
  id: string
  name: string
  /** The user that shared the playlist, or `undefined` if it's a league's. */
  createdBy?: SbUserId
  /** The league whose games the playlist holds, or `undefined` if it's a user's. */
  leagueId?: LeagueId
  /** Unix ms. */
  createdAt: number
  /** When the name or games last changed, in Unix ms. */
  updatedAt: number
  /** Whether everyone can find the playlist by browsing, rather than only through its link. */
  isPublic: boolean
  /** Whether results should be hidden until the viewer asks to see them. */
  hideResults: boolean
  /** Whether all of the playlist's games are shown as best-of series. */
  hasSeries: boolean
}

/** Returns whether a playlist's page, which is in markdown, embeds any best-of series. */
export function doesPageEmbedSeries(page: string | undefined): boolean {
  return page?.includes(SERIES_LINK_HASH) ?? false
}

export interface PublicPlaylistJson extends SharedPlaylistJson {
  /**
   * How many of the playlist's replays anyone can watch, or `undefined` if that would give away how
   * long a series with hidden results went on.
   */
  replayCount?: number
}

/** Limits which public playlists are listed. */
export interface PublicPlaylistFilters {
  /** Text that the playlist's name contains. */
  name?: string
  /**
   * Names of players, separated by commas. The playlist has a replay of a game that all of them
   * played in.
   */
  players?: string
  /** The playlist has a replay of a game in this league. */
  leagueId?: LeagueId
}

export interface ListPublicPlaylistsRequest extends PublicPlaylistFilters {
  offset: number
}

export interface ListPublicPlaylistsResponse {
  /** Ordered by most recently updated. */
  playlists: PublicPlaylistJson[]
  /** The creators of the playlists. */
  users: SbUser[]
  hasMore: boolean
}

export interface ListBookmarkedPlaylistsResponse {
  /** In the order they were bookmarked. */
  playlists: SharedPlaylistJson[]
}

/** Changes the given settings of a shared playlist, leaving the others as they are. */
export interface ChangeSharedPlaylistSettingsRequest {
  isPublic?: boolean
  hideResults?: boolean
  hasSeries?: boolean
  /** Markdown to show with the games embedded in it, or an empty string to just list the games. */
  page?: string
}

/** Changes how many games a series in a shared playlist is played over at most. */
export interface ChangeSeriesLengthRequest {
  /** The series' first game. */
  gameId: string
  /** `null` to work it out from the series' games. */
  bestOf: BestOf | null
}

export interface GetLeaguePlaylistResponse {
  /**
   * The playlist with the league's games, or `undefined` if nobody published or bookmarked it yet.
   * Its `isPublic` says whether it's published.
   */
  playlist?: SharedPlaylistJson
}

export interface BookmarkLeaguePlaylistResponse {
  /** The playlist with the league's games, which the current user has now bookmarked. */
  playlist: SharedPlaylistJson
}

export interface CreateSharedPlaylistRequest {
  name: string
  /** The games whose replays are in the playlist, in the playlist's order. May be empty. */
  gameIds: string[]
  /** The best-of series that some of the games were added to the playlist as. */
  series?: GameSeriesJson[]
  isPublic: boolean
  hideResults: boolean
  hasSeries: boolean
}

export interface CreateSharedPlaylistResponse {
  playlist: SharedPlaylistJson
  /** How many of the requested games were put in the shared playlist. */
  gameCount: number
}

/** Replaces the name, games and series of a shared playlist. */
export interface UpdateSharedPlaylistRequest {
  name: string
  /** The games whose replays are in the playlist, in the playlist's order. May be empty. */
  gameIds: string[]
  /** The best-of series that some of the games were added to the playlist as. */
  series?: GameSeriesJson[]
}

export interface GetSharedPlaylistResponse {
  playlist: SharedPlaylistJson
  /** The user that shared the playlist, or `undefined` if it's a league's. */
  creator?: SbUser
  /**
   * The games in the playlist that the requester can access the replays of, in order. Empty for a
   * league's playlist, whose games are retrieved from the league.
   */
  games: GetGamesResponse
  /** How many games were left out because the requester can't access their replays. */
  hiddenCount: number
  /**
   * The series that games were added to the playlist as, which are always shown as series. They take
   * precedence over the ones that the games were played in.
   */
  addedSeries: GameSeriesJson[]
  /** The series that the playlist's games are known to have been played in. */
  savedSeries: GameSeriesJson[]
  /**
   * The lengths that the creator chose for series, by the id of the series' first game. They take
   * precedence over the saved ones. Any other lengths have to be worked out from the games.
   */
  seriesLengths: Array<[gameId: string, bestOf: BestOf]>
  /** Markdown to show with the games embedded in it, if the creator wrote any. */
  page?: string
}

/** A shared playlist without its games. */
export interface GetSharedPlaylistSummaryResponse {
  playlist: SharedPlaylistJson
}

export interface ReportSharedPlaylistRequest {
  details?: string
}

export enum SharedPlaylistReportResolution {
  /** The playlist is fine, so nothing happened to the playlist. */
  Dismissed = 'dismissed',
  /** The name or page broke the rules, so the playlist was removed. */
  Removed = 'removed',
}

export interface ResolveSharedPlaylistReportRequest {
  resolution: SharedPlaylistReportResolution
}

export interface SharedPlaylistReportJson {
  id: string
  /** The reported playlist, or `undefined` if it doesn't exist anymore. */
  playlistId?: string
  /** What the playlist is called now, or `undefined` if it doesn't exist anymore. */
  currentName?: string
  /** What the playlist was called when it was reported. */
  reportedName: string
  /** The user that created the playlist. */
  reportedUserId: SbUserId
  reporterId: SbUserId
  details?: string
  /** Unix ms. */
  createdAt: number
}

export interface ListSharedPlaylistReportsResponse {
  /** The unresolved reports, newest first. */
  reports: SharedPlaylistReportJson[]
  /** The reporters and the creators of the playlists. */
  users: SbUser[]
}

export enum SharedPlaylistErrorCode {
  NotFound = 'NotFound',
  /** None of the requested games have a replay that the user can share. */
  NoShareableGames = 'NoShareableGames',
  /** The user already has `MAX_BOOKMARKED_PLAYLISTS` bookmarks. */
  TooManyBookmarks = 'TooManyBookmarks',
  /** The user already has an unresolved report of the playlist. */
  AlreadyReported = 'AlreadyReported',
  /** Users can't report their own playlists, or the ones of leagues. */
  CannotReport = 'CannotReport',
  /** The user was restricted from reporting. */
  ReportingRestricted = 'ReportingRestricted',
  /** The report doesn't exist or was already resolved. */
  ReportNotFound = 'ReportNotFound',
}

/** Returns the path of a shared playlist's page. */
export function getSharedPlaylistPath(playlistId: string): string {
  return urlPath`/playlists/${encodePrettyId(playlistId)}`
}
