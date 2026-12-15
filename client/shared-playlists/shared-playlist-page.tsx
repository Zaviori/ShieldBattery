import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { useRoute } from 'wouter'
import { decodePrettyId, isPrettyId } from '../../common/pretty-id'
import {
  doesPageEmbedSeries,
  GetSharedPlaylistResponse,
  SharedPlaylistJson,
} from '../../common/shared-playlists'
import { useSelfUser } from '../auth/auth-utils'
import { useSpoilerFree } from '../games/spoiler-free'
import { useFormatLocale } from '../i18n/locale-formats'
import { MaterialIcon } from '../icons/material/material-icon'
import { LeagueGames } from '../leagues/league-games'
import { IconButton, TextButton } from '../material/button'
import { Popover, usePopoverController, useRefAnchorPosition } from '../material/popover'
import { push } from '../navigation/routing'
import { LoadingDotsArea } from '../progress/dots'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { CenteredContentContainer } from '../styles/centered-container'
import { bodyLarge, bodyMedium, titleLarge } from '../styles/typography'
import { ConnectedUsername } from '../users/connected-username'
import { deleteSharedPlaylist, getSharedPlaylist } from './action-creators'
import { removeBookmarkedPlaylist, useLoadBookmarkedPlaylists } from './bookmarked-playlists'
import { PlaylistGames } from './playlist-games'
import { SharedPlaylistMenu } from './shared-playlist-menu'
import { isSharedPlaylistNotFound } from './sync-playlist-shares'
import { useToggleBookmark } from './use-toggle-bookmark'

const PageColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 24px;
`

const PagePadding = styled.div`
  padding: 24px 0;
`

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
`

const HeaderActions = styled.div`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
`

const HeaderText = styled.div`
  min-width: 0;
`

const Title = styled.h1`
  ${titleLarge};
  margin: 0;
  overflow-wrap: anywhere;
`

const Details = styled.div`
  ${bodyMedium};
  color: var(--theme-on-surface-variant);
`

const Message = styled.div`
  ${bodyLarge};
  padding: 32px 16px;
  color: var(--theme-on-surface-variant);
  text-align: center;
`

const PlaylistLeagueGames = styled(LeagueGames)`
  /* The page has padding already. */
  padding: 0;
`

export function SharedPlaylistRoute() {
  const [matches, params] = useRoute('/playlists/:routeId')
  useLoadBookmarkedPlaylists()
  const [container, setContainer] = useState<HTMLDivElement | null>(null)

  return (
    <CenteredContentContainer ref={setContainer} $fullWidth={true} data-content-fullbleed=''>
      <PagePadding>
        <SharedPlaylistContent
          prettyId={matches ? params.routeId : ''}
          scrollParent={container}
          onStoppedSharing={() => push('/')}
        />
      </PagePadding>
    </CenteredContentContainer>
  )
}

/** The shared playlist with the given pretty id, without the page around it. */
export function SharedPlaylistContent({
  prettyId,
  scrollParent,
  onStoppedSharing,
}: {
  prettyId: string
  /** The page's scroll container. */
  scrollParent: HTMLElement | null
  onStoppedSharing: () => void
}) {
  const { t } = useTranslation()

  return isPrettyId(prettyId) ? (
    <SharedPlaylist
      key={prettyId}
      playlistId={decodePrettyId(prettyId)}
      scrollParent={scrollParent}
      onStoppedSharing={onStoppedSharing}
    />
  ) : (
    <Message>{t('replays.sharedPlaylist.notFound', 'This playlist doesn’t exist.')}</Message>
  )
}

function SharedPlaylist({
  playlistId,
  scrollParent,
  onStoppedSharing,
}: {
  playlistId: string
  scrollParent: HTMLElement | null
  onStoppedSharing: () => void
}) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const [spoilerFree] = useSpoilerFree()
  const locale = useFormatLocale()
  const snackbarController = useSnackbarController()
  const selfUser = useSelfUser()

  const [data, setData] = useState<GetSharedPlaylistResponse>()
  const [error, setError] = useState<Error>()
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    dispatch(
      getSharedPlaylist(playlistId, {
        signal: controller.signal,
        onSuccess: setData,
        onError: err => {
          if (isSharedPlaylistNotFound(err)) {
            removeBookmarkedPlaylist(playlistId)
          }
          setError(err)
        },
      }),
    )
    return () => controller.abort()
  }, [dispatch, playlistId])

  if (error) {
    return (
      <Message>
        {isSharedPlaylistNotFound(error)
          ? t('replays.sharedPlaylist.notFound', 'This playlist doesn’t exist.')
          : t('replays.sharedPlaylist.loadError', 'There was an error loading the playlist.')}
      </Message>
    )
  }
  if (!data) {
    return <LoadingDotsArea />
  }

  const { playlist, hiddenCount } = data
  const games = data.games.games
  // The number of games would give away that some series ended early.
  const hidesCount =
    (playlist.hideResults || spoilerFree) &&
    (playlist.hasSeries || data.addedSeries.length > 0 || doesPageEmbedSeries(data.page))

  const onDelete = () => {
    setDeleting(true)
    dispatch(
      deleteSharedPlaylist(playlist.id, {
        onSuccess: () => {
          removeBookmarkedPlaylist(playlist.id)
          snackbarController.showSnackbar(
            t('replays.sharedPlaylist.deleted', 'The playlist is no longer shared.'),
          )
          onStoppedSharing()
        },
        onError: () => {
          setDeleting(false)
          snackbarController.showSnackbar(
            t('replays.sharedPlaylist.deleteError', 'There was an error removing the link.'),
          )
        },
      }),
    )
  }

  let content: React.ReactNode
  if (playlist.leagueId !== undefined) {
    content = (
      <PlaylistLeagueGames
        leagueId={playlist.leagueId}
        scrollParent={scrollParent}
        hideResults={playlist.hideResults}
      />
    )
  } else {
    content = (
      <PlaylistGames
        playlist={playlist}
        games={games}
        addedSeries={data.addedSeries}
        savedSeries={data.savedSeries}
        seriesLengths={new Map(data.seriesLengths)}
        page={data.page}
        onSeriesLengthsChange={lengths =>
          setData(d => (d ? { ...d, seriesLengths: Array.from(lengths) } : d))
        }
        onPageChange={page => setData(d => (d ? { ...d, page } : d))}
      />
    )
  }

  return (
    <PageColumn>
      <Header>
        <HeaderText>
          <Title>{playlist.name}</Title>
          {playlist.leagueId !== undefined ? (
            <Details>
              {t('replays.publicPlaylists.allLeagueGames', 'All games of the league')}
            </Details>
          ) : (
            <Details>
              <ConnectedUsername userId={playlist.createdBy!} />
              {' · '}
              {t('replays.sharedPlaylist.updatedAt', {
                defaultValue: 'Updated {{date}}',
                date: new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(
                  playlist.updatedAt,
                ),
              })}
              {!hidesCount ? (
                <>
                  {' · '}
                  {t('replays.sharedPlaylist.replayCount', {
                    defaultValue_one: '{{count}} replay',
                    defaultValue_other: '{{count}} replays',
                    count: games.length,
                  })}
                </>
              ) : null}
            </Details>
          )}
          {hiddenCount > 0 ? (
            <Details>
              {t('replays.sharedPlaylist.hiddenCount', {
                defaultValue_one: '{{count}} more replay is from a private game',
                defaultValue_other: '{{count}} more replays are from private games',
                count: hiddenCount,
              })}
            </Details>
          ) : null}
        </HeaderText>
        <HeaderActions>
          {selfUser && selfUser.id === playlist.createdBy ? (
            <TextButton
              label={t('replays.sharedPlaylist.stopSharing', 'Stop sharing')}
              onClick={onDelete}
              disabled={deleting}
              testName='stop-sharing-playlist-button'
            />
          ) : null}
          <BookmarkButton playlist={playlist} />
          <MoreActionsButton playlist={playlist} />
        </HeaderActions>
      </Header>

      {content}
    </PageColumn>
  )
}

function BookmarkButton({ playlist }: { playlist: SharedPlaylistJson }) {
  const { t } = useTranslation()
  const bookmark = useToggleBookmark(playlist)

  return bookmark ? (
    <TextButton
      label={
        bookmark.bookmarked
          ? t('replays.library.removeBookmark', 'Remove bookmark')
          : t('replays.library.bookmark', 'Bookmark')
      }
      iconStart={<MaterialIcon icon='bookmark' filled={bookmark.bookmarked} />}
      onClick={bookmark.toggle}
      disabled={bookmark.saving}
      testName='bookmark-playlist-button'
    />
  ) : null
}

function MoreActionsButton({ playlist }: { playlist: SharedPlaylistJson }) {
  const { t } = useTranslation()
  const [anchor, anchorX, anchorY, refreshAnchorPos] = useRefAnchorPosition('right', 'bottom')
  const [menuOpen, openMenu, closeMenu] = usePopoverController({ refreshAnchorPos })

  return (
    <>
      <IconButton
        ref={anchor}
        icon={<MaterialIcon icon='more_vert' />}
        title={t('replays.library.rail.playlistActions', 'Playlist actions')}
        onClick={openMenu}
        testName='playlist-actions-button'
      />
      <Popover
        open={menuOpen}
        onDismiss={closeMenu}
        anchorX={anchorX ?? 0}
        anchorY={anchorY ?? 0}
        originX='right'
        originY='top'>
        <SharedPlaylistMenu playlist={playlist} isOpen={true} onDismiss={closeMenu} />
      </Popover>
    </>
  )
}
