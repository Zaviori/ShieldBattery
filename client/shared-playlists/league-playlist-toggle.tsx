import { useEffect, useState } from 'react'
import styled from 'styled-components'
import { Link } from 'wouter'
import { LeagueId } from '../../common/leagues/leagues'
import { SharedPlaylistJson } from '../../common/shared-playlists'
import { CheckBox } from '../material/check-box'
import { describeFetchError } from '../network/fetch-errors'
import { useAppDispatch } from '../redux-hooks'
import { bodyLarge, bodyMedium } from '../styles/typography'
import { adminGetLeaguePlaylist, adminSetLeaguePlaylistPublished } from './action-creators'
import { getSharedPlaylistHref } from './shared-playlist-urls'

const Root = styled.div`
  ${bodyMedium};
  padding: 8px 0;
`

const ErrorText = styled.div`
  ${bodyLarge};
  color: var(--theme-error);
`

/**
 * Lets admins list the playlist with all games of a league with the public playlists. Takes effect
 * right away. Anyone can bookmark the playlist from the league's page either way.
 */
export function LeaguePlaylistToggle({ leagueId }: { leagueId: LeagueId }) {
  const dispatch = useAppDispatch()
  const [playlist, setPlaylist] = useState<SharedPlaylistJson>()
  const [saving, setSaving] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<Error>()

  useEffect(() => {
    const controller = new AbortController()
    dispatch(
      adminGetLeaguePlaylist(leagueId, {
        signal: controller.signal,
        onSuccess: result => {
          setPlaylist(result.playlist)
          setLoaded(true)
        },
        onError: setError,
      }),
    )
    return () => controller.abort()
  }, [dispatch, leagueId])

  const onChange = (published: boolean) => {
    setSaving(true)
    setError(undefined)
    dispatch(
      adminSetLeaguePlaylistPublished(leagueId, published, {
        onSuccess: result => {
          setSaving(false)
          setPlaylist(result.playlist)
        },
        onError: err => {
          setSaving(false)
          setError(err)
        },
      }),
    )
  }

  return (
    <Root>
      <CheckBox
        name='publishPlaylist'
        label='List all games of this league as a public playlist, with results hidden'
        checked={!!playlist?.isPublic}
        disabled={!loaded || saving}
        onChange={event => onChange(event.target.checked)}
        inputProps={{ tabIndex: 0 }}
      />
      {playlist ? <Link href={getSharedPlaylistHref(playlist.id)}>View playlist</Link> : null}
      {error ? <ErrorText>Error with the playlist: {describeFetchError(error)}</ErrorText> : null}
    </Root>
  )
}
