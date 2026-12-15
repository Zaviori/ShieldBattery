import { debounce } from 'lodash-es'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { Link } from 'wouter'
import { makeLeagueId } from '../../common/leagues/leagues'
import { PublicPlaylistFilters, PublicPlaylistJson } from '../../common/shared-playlists'
import { useContextMenu } from '../dom/use-context-menu'
import { RelativeTime } from '../i18n/date-formats'
import { MaterialIcon } from '../icons/material/material-icon'
import { getLeaguesList } from '../leagues/action-creators'
import InfiniteScrollList from '../lists/infinite-scroll-list'
import logger from '../logging/logger'
import { TextButton } from '../material/button'
import { Popover } from '../material/popover'
import { SelectOption } from '../material/select/option'
import { Select } from '../material/select/select'
import { useLocationSearchParam } from '../navigation/router-hooks'
import { describeFetchError } from '../network/fetch-errors'
import { useAppDispatch, useAppSelector } from '../redux-hooks'
import { SearchInput } from '../search/search-input'
import { CenteredContentContainer } from '../styles/centered-container'
import { bodyLarge, bodyMedium, singleLine, titleLarge, titleMedium } from '../styles/typography'
import { listPublicPlaylists } from './action-creators'
import { useLoadBookmarkedPlaylists } from './bookmarked-playlists'
import { SharedPlaylistMenu } from './shared-playlist-menu'
import { getSharedPlaylistHref } from './shared-playlist-urls'

const PageColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px 0;
`

const Title = styled.h1`
  ${titleLarge};
  margin: 0;
`

const Message = styled.div`
  ${bodyLarge};
  padding: 32px 16px;
  color: var(--theme-on-surface-variant);
  text-align: center;
`

const SEARCH_DEBOUNCE_MS = 300

const ListWithFilters = styled.div`
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const Filters = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
`

const FilterInput = styled(SearchInput)`
  flex: 1 1 200px;
`

const LeagueSelect = styled(Select)`
  flex: 1 1 200px;
`

const PlaylistLink = styled(Link)`
  height: 64px;
  padding: 0 16px;

  display: flex;
  align-items: center;
  gap: 16px;

  border-radius: 8px;
  color: var(--theme-on-surface);
  text-decoration: none;

  &:hover {
    background-color: rgb(from var(--theme-on-surface) r g b / 0.06);
    text-decoration: none;
  }

  &:focus-visible {
    outline: 2px solid var(--theme-grey-blue);
    outline-offset: -2px;
  }
`

const PlaylistIcon = styled(MaterialIcon)`
  flex-shrink: 0;
  color: var(--theme-on-surface-variant);
`

const PlaylistText = styled.div`
  flex-grow: 1;
  min-width: 0;
`

const PlaylistName = styled.div`
  ${titleMedium};
  ${singleLine};
`

const PlaylistDetail = styled.div`
  ${bodyMedium};
  ${singleLine};
  flex-shrink: 0;
  color: var(--theme-on-surface-variant);
`

/** The public playlists as a page of their own, for the web. */
export function PublicPlaylistsPage() {
  const { t } = useTranslation()
  useLoadBookmarkedPlaylists()

  return (
    <CenteredContentContainer>
      <PageColumn>
        <Title>{t('replays.publicPlaylists.title', 'Public playlists')}</Title>
        <PublicPlaylistList />
      </PageColumn>
    </CenteredContentContainer>
  )
}

/**
 * Lists the playlists that their creators made public, most recently updated first, with filters
 * above them that are kept in the URL.
 */
export function PublicPlaylistList() {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const [name, setName] = useLocationSearchParam('name')
  const [players, setPlayers] = useLocationSearchParam('players')
  const [leagueId, setLeagueId] = useLocationSearchParam('league')
  const pastLeagues = useAppSelector(s => s.leagues.past)
  const currentLeagues = useAppSelector(s => s.leagues.current)
  const leaguesById = useAppSelector(s => s.leagues.byId)

  const [debouncedSetName] = useState(() => debounce(setName, SEARCH_DEBOUNCE_MS))
  const [debouncedSetPlayers] = useState(() => debounce(setPlayers, SEARCH_DEBOUNCE_MS))
  useEffect(() => {
    // Otherwise a change that's still waiting would end up in the URL of the next page.
    return () => {
      debouncedSetName.cancel()
      debouncedSetPlayers.cancel()
    }
  }, [debouncedSetName, debouncedSetPlayers])

  useEffect(() => {
    const controller = new AbortController()
    dispatch(
      getLeaguesList({
        signal: controller.signal,
        onSuccess: () => {},
        onError: err => {
          logger.error(`Error loading leagues to filter by: ${describeFetchError(err)}`)
        },
      }),
    )
    return () => controller.abort()
  }, [dispatch])

  return (
    <ListWithFilters>
      <Filters>
        <FilterInput
          label={t('replays.publicPlaylists.filters.name', 'Playlist name')}
          searchQuery={name}
          onSearchChange={debouncedSetName}
        />
        <FilterInput
          label={t('replays.publicPlaylists.filters.players', 'Players (Player 1, Player 2)')}
          searchQuery={players}
          onSearchChange={debouncedSetPlayers}
        />
        <LeagueSelect
          label={t('replays.publicPlaylists.filters.league', 'League')}
          value={leagueId}
          dense={true}
          allowErrors={false}
          onChange={(value: string) => setLeagueId(value)}>
          {[
            <SelectOption
              key=''
              value=''
              text={t('replays.publicPlaylists.filters.anyLeague', 'Any')}
            />,
            // Leagues that haven't started don't have any games yet.
            ...currentLeagues
              .concat(pastLeagues)
              .map(id => (
                <SelectOption key={id} value={id} text={leaguesById.get(id)?.name ?? ''} />
              )),
          ]}
        </LeagueSelect>
      </Filters>
      <div>
        <PublicPlaylistResults
          key={JSON.stringify([name, players, leagueId])}
          filters={{
            name: name || undefined,
            players: players || undefined,
            leagueId: leagueId ? makeLeagueId(leagueId) : undefined,
          }}
        />
      </div>
    </ListWithFilters>
  )
}

/** The playlists that match `filters`. Has to be given a new key to use other filters. */
function PublicPlaylistResults({ filters }: { filters: PublicPlaylistFilters }) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()

  const [playlists, setPlaylists] = useState<PublicPlaylistJson[]>()
  const [hasMore, setHasMore] = useState(true)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  // How far into the server's list has been loaded, which can be more than what's shown because
  // playlists that moved between pages are only shown once.
  const offsetRef = useRef(0)
  const controllerRef = useRef<AbortController>(undefined)

  const loadMore = () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller

    setLoading(true)
    setFailed(false)
    dispatch(
      listPublicPlaylists(
        { ...filters, offset: offsetRef.current },
        {
          signal: controller.signal,
          onSuccess: result => {
            offsetRef.current += result.playlists.length
            setPlaylists((prev = []) => {
              const shownIds = new Set(prev.map(p => p.id))
              return prev.concat(result.playlists.filter(p => !shownIds.has(p.id)))
            })
            setHasMore(result.hasMore)
            setLoading(false)
          },
          onError: () => {
            setLoading(false)
            setFailed(true)
          },
        },
      ),
    )
  }

  useEffect(() => {
    return () => controllerRef.current?.abort()
  }, [])

  if (playlists && !playlists.length && !hasMore) {
    return (
      <Message>
        {filters.name || filters.players || filters.leagueId
          ? t('replays.publicPlaylists.noMatches', 'No playlists match these filters.')
          : t(
              'replays.publicPlaylists.empty',
              'No one has made a playlist public yet. To add one, share a playlist from your replays and mark it as public.',
            )}
      </Message>
    )
  }

  return (
    <InfiniteScrollList
      nextLoadingEnabled={true}
      isLoadingNext={loading}
      hasNextData={hasMore}
      nextError={
        failed ? (
          <TextButton
            label={t('replays.publicPlaylists.retry', 'Couldn’t load playlists. Try again')}
            onClick={loadMore}
          />
        ) : undefined
      }
      onLoadNextData={loadMore}>
      {playlists?.map(p => (
        <PublicPlaylistEntry key={p.id} playlist={p} />
      ))}
    </InfiniteScrollList>
  )
}

function PublicPlaylistEntry({ playlist }: { playlist: PublicPlaylistJson }) {
  const { t } = useTranslation()
  // The whole row is a link, so the creator is plain text instead of something to click on its own.
  const creatorName = useAppSelector(s =>
    playlist.createdBy !== undefined ? s.users.byId.get(playlist.createdBy)?.name : undefined,
  )
  const { onContextMenu, contextMenuPopoverProps } = useContextMenu()

  return (
    <>
      <PlaylistLink
        href={getSharedPlaylistHref(playlist.id)}
        onContextMenu={onContextMenu}
        data-testid='public-playlist'>
        <PlaylistIcon icon={playlist.leagueId !== undefined ? 'trophy' : 'queue_music'} />
        <PlaylistText>
          <PlaylistName>{playlist.name}</PlaylistName>
          <PlaylistDetail>
            {playlist.leagueId !== undefined
              ? t('replays.publicPlaylists.allLeagueGames', 'All games of the league')
              : creatorName}
          </PlaylistDetail>
        </PlaylistText>
        <PlaylistDetail>
          {playlist.replayCount !== undefined
            ? t('replays.sharedPlaylist.replayCount', {
                defaultValue_one: '{{count}} replay',
                defaultValue_other: '{{count}} replays',
                count: playlist.replayCount,
              })
            : t('replays.publicPlaylists.hasSeries', 'Best-of series')}
        </PlaylistDetail>
        <PlaylistDetail>
          <RelativeTime timestampMs={playlist.updatedAt} />
        </PlaylistDetail>
      </PlaylistLink>
      <Popover {...contextMenuPopoverProps}>
        <SharedPlaylistMenu playlist={playlist} onDismiss={contextMenuPopoverProps.onDismiss} />
      </Popover>
    </>
  )
}
