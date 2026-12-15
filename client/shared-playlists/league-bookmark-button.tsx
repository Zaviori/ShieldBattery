import { useTranslation } from 'react-i18next'
import { LeagueId } from '../../common/leagues/leagues'
import { MaterialIcon } from '../icons/material/material-icon'
import { TextButton } from '../material/button'
import { Tooltip } from '../material/tooltip'
import { useLoadBookmarkedPlaylists } from './bookmarked-playlists'
import { useToggleBookmark } from './use-toggle-bookmark'

/**
 * Bookmarks the playlist with all games of a league, which lists them with the user's own
 * playlists. Shows nothing while logged out.
 */
export function LeagueBookmarkButton({ leagueId }: { leagueId: LeagueId }) {
  const { t } = useTranslation()
  useLoadBookmarkedPlaylists()
  const bookmark = useToggleBookmark({ leagueId })

  return bookmark ? (
    <Tooltip
      text={t(
        'leagues.leagueDetails.bookmarkGamesInfo',
        "Lists this league's games with your playlists, with results hidden",
      )}
      position='bottom'>
      <TextButton
        label={
          bookmark.bookmarked
            ? t('replays.library.removeBookmark', 'Remove bookmark')
            : t('leagues.leagueDetails.bookmarkGames', 'Bookmark games')
        }
        iconStart={<MaterialIcon icon='bookmark' filled={bookmark.bookmarked} />}
        onClick={bookmark.toggle}
        disabled={bookmark.saving}
        testName='bookmark-league-button'
      />
    </Tooltip>
  ) : null
}
