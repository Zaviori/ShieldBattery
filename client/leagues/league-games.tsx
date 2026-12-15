import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { LeagueId } from '../../common/leagues/leagues'
import { GameListFilters, GameListView } from '../games/game-list-view'
import { GameListSearchPage } from '../games/use-game-list-search'
import { useAppDispatch } from '../redux-hooks'
import { getLeagueGames } from './action-creators'

const LeagueGamesContainer = styled.div`
  width: 100%;
  padding: 0 24px;

  display: flex;
  flex-direction: column;
  gap: 16px;
`

/**
 * The games of a league, for its details page and its playlist: a paginated, filterable list of games played in
 * that league, backed by the shared games-list UI (the same one the games page and match history
 * use).
 */
export function LeagueGames({
  leagueId,
  scrollParent,
  hideResults,
  className,
}: {
  leagueId: LeagueId
  /** The page's scroll container, which the games list is virtualized against. */
  scrollParent: HTMLElement | null
  /** Hides results until the user asks to see them, even if they usually want to see them. */
  hideResults?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()

  const loadPage = (
    filters: GameListFilters,
    offset: number,
    signal: AbortSignal,
  ): Promise<GameListSearchPage> => {
    return new Promise((resolve, reject) => {
      dispatch(
        getLeagueGames(
          leagueId,
          { ...filters, offset },
          {
            signal,
            onSuccess: result => {
              resolve({ gameIds: result.games.map(g => g.id), hasMoreGames: result.hasMoreGames })
            },
            onError: err => reject(err),
          },
        ),
      )
    })
  }

  return (
    <LeagueGamesContainer className={className}>
      <GameListView
        loadPage={loadPage}
        surface='league'
        scrollParent={scrollParent}
        showResult={true}
        hideResults={hideResults}
        noResultsText={t('leagues.leagueGames.noMatchingGames', 'No matching games.')}
        errorText={t(
          'leagues.leagueGames.retrievingError',
          'There was an error retrieving the games.',
        )}
      />
    </LeagueGamesContainer>
  )
}
