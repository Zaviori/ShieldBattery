import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { getErrorStack } from '../../common/errors'
import { SeriesFormat, toSeriesFormat } from '../../common/games/best-of'
import { TypedIpcRenderer } from '../../common/ipc'
import { RemoteReplayGame, ReplayPlaylist } from '../../common/replays-library'
import { MAX_PLAYLIST_NAME_LENGTH } from '../../common/shared-playlists'
import { CommonDialogProps } from '../dialogs/common-dialog-props'
import { formatGameLength } from '../games/game-time'
import logger from '../logging/logger'
import { TextButton } from '../material/button'
import { CheckBox } from '../material/check-box'
import { Dialog } from '../material/dialog'
import { RadioButton, RadioGroup } from '../material/radio'
import { SelectOption } from '../material/select/option'
import { Select } from '../material/select/select'
import { TextField } from '../material/text-field'
import { LoadingDotsArea } from '../progress/dots'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { bodyLarge, bodyMedium } from '../styles/typography'
import { getReplayDurationMs } from './remote-replay-game'
import { getSeriesFormatSubtext } from './series-format-text'

const ipcRenderer = new TypedIpcRenderer()

/** The value of the option that makes a new playlist. The ids of playlists start from 1. */
const NEW_PLAYLIST = 0

const StyledDialog = styled(Dialog)`
  max-width: 560px;
`

const Content = styled.div`
  ${bodyLarge};
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const PickedGames = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding-left: 32px;
`

const Note = styled.div`
  ${bodyMedium};
  color: var(--theme-on-surface-variant);
`

const ErrorText = styled.div`
  color: var(--theme-error);
`

/** A best-of series whose games can be added to a playlist together. */
export interface SeriesToAdd extends SeriesFormat {
  id: string
  /** How many games to show the series as having, which can be more than were played. */
  shownLength: number
}

export interface AddToPlaylistDialogProps extends CommonDialogProps {
  /** A single game, or all the games of `series` in the order they were played. */
  games: RemoteReplayGame[]
  series?: SeriesToAdd
  /** Whether anything that gives away how the series went is left out. */
  spoilerFree?: boolean
}

/**
 * Adds a game, a whole best-of series, or some of its games to a local playlist. Their replays
 * aren't downloaded until they're watched. If `spoilerFree` is set, a whole series has its results
 * hidden in the playlist as well.
 */
export function AddToPlaylistDialog({
  onCancel,
  close,
  games,
  series,
  spoilerFree = false,
}: AddToPlaylistDialogProps) {
  const { t } = useTranslation()
  const snackbarController = useSnackbarController()

  const [playlists, setPlaylists] = useState<ReadonlyArray<ReplayPlaylist>>()
  const [playlistId, setPlaylistId] = useState(NEW_PLAYLIST)
  const [newName, setNewName] = useState('')
  const [isWholeSeries, setIsWholeSeries] = useState(series !== undefined)
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set())
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string>()

  useEffect(() => {
    let canceled = false
    ipcRenderer
      .invoke('replayLibraryListPlaylists')
      ?.then(result => {
        if (!canceled) {
          setPlaylists(result)
          setPlaylistId(result[0]?.id ?? NEW_PLAYLIST)
        }
      })
      .catch(err => {
        logger.error(`Error listing playlists: ${getErrorStack(err)}`)
        if (!canceled) {
          setPlaylists([])
        }
      })
    return () => {
      canceled = true
    }
  }, [])

  const trimmedName = newName.trim()
  const canAdd =
    playlists !== undefined &&
    (playlistId !== NEW_PLAYLIST || trimmedName.length > 0) &&
    (!series || isWholeSeries || picked.size > 0)

  const addGames = async () => {
    const pickedGames = series && !isWholeSeries ? games.filter((_, i) => picked.has(i)) : games
    if (!pickedGames.length) {
      setErrorText(
        t('replays.addToPlaylist.notPlayed', 'There are no replays of the games you picked.'),
      )
      return
    }

    let id = playlistId
    let name = playlists?.find(p => p.id === playlistId)?.name ?? trimmedName
    if (id === NEW_PLAYLIST) {
      name = trimmedName
      id = await ipcRenderer.invoke('replayLibraryCreatePlaylist', name)!
      // If adding the games fails, trying again shouldn't make another playlist.
      setPlaylists(p => [...(p ?? []), { id, name, count: 0 }])
      setPlaylistId(id)
    }
    const added = await ipcRenderer.invoke(
      'replayLibraryAddGamesToPlaylist',
      id,
      pickedGames,
      series && isWholeSeries
        ? { id: series.id, ...toSeriesFormat(series), isHidden: spoilerFree }
        : undefined,
    )
    snackbarController.showSnackbar(
      added?.length
        ? t('replays.addToPlaylist.added', {
            defaultValue: 'Added to {{playlist}}',
            playlist: name,
          })
        : t('replays.addToPlaylist.alreadyIn', {
            defaultValue: 'Already in {{playlist}}',
            playlist: name,
          }),
    )
    close()
  }
  const onAdd = () => {
    setSubmitting(true)
    setErrorText(undefined)
    addGames()
      .catch(err => {
        logger.error(`Error adding games to a playlist: ${getErrorStack(err)}`)
        setErrorText(t('replays.addToPlaylist.error', 'There was an error adding to the playlist.'))
      })
      .finally(() => setSubmitting(false))
  }

  const getGameLabel = (index: number) => {
    const number = t('replays.sharedPlaylist.gameNumber', {
      defaultValue: 'Game {{number}}',
      number: index + 1,
    })
    return spoilerFree
      ? number
      : [
          number,
          games[index].mapName || t('game.mapName.unknown', 'Unknown map'),
          formatGameLength(getReplayDurationMs(games[index])),
        ].join(' · ')
  }

  return (
    <StyledDialog
      title={t('replays.addToPlaylist.title', 'Add to playlist')}
      onCancel={onCancel}
      buttons={[
        <TextButton key='cancel' label={t('common.actions.cancel', 'Cancel')} onClick={onCancel} />,
        <TextButton
          key='add'
          label={t('common.actions.add', 'Add')}
          disabled={!canAdd || submitting}
          onClick={onAdd}
          testName='add-to-playlist-submit'
        />,
      ]}>
      {playlists === undefined ? (
        <LoadingDotsArea />
      ) : (
        <Content>
          {errorText !== undefined ? <ErrorText>{errorText}</ErrorText> : null}
          {series ? (
            <div>
              <RadioGroup
                value={isWholeSeries ? 'series' : 'games'}
                onChange={event => setIsWholeSeries(event.target.value === 'series')}>
                <RadioButton
                  value='series'
                  label={t('replays.addToPlaylist.wholeSeriesFormat', {
                    defaultValue: 'The whole series ({{format}})',
                    format: getSeriesFormatSubtext(t, series),
                  })}
                />
                <RadioButton
                  value='games'
                  label={t('replays.addToPlaylist.someGames', 'Single games')}
                />
              </RadioGroup>
              {!isWholeSeries ? (
                <PickedGames>
                  {Array.from(
                    { length: spoilerFree ? series.shownLength : games.length },
                    (_, i) => (
                      <CheckBox
                        key={i}
                        name={`game-${i}`}
                        label={getGameLabel(i)}
                        checked={picked.has(i)}
                        onChange={event => {
                          const newPicked = new Set(picked)
                          if (event.target.checked) {
                            newPicked.add(i)
                          } else {
                            newPicked.delete(i)
                          }
                          setPicked(newPicked)
                        }}
                        inputProps={{ tabIndex: 0 }}
                      />
                    ),
                  )}
                </PickedGames>
              ) : null}
            </div>
          ) : null}
          <Select
            label={t('replays.addToPlaylist.playlist', 'Playlist')}
            value={playlistId}
            allowErrors={false}
            onChange={(value: number) => setPlaylistId(value)}>
            {[
              ...playlists.map(p => <SelectOption key={p.id} value={p.id} text={p.name} />),
              <SelectOption
                key={NEW_PLAYLIST}
                value={NEW_PLAYLIST}
                text={t('replays.library.newPlaylistMenu', 'New playlist…')}
              />,
            ]}
          </Select>
          {playlistId === NEW_PLAYLIST ? (
            <TextField
              value={newName}
              label={t('replays.library.playlist.nameLabel', 'Playlist name')}
              floatingLabel={true}
              allowErrors={false}
              inputProps={{ tabIndex: 0, maxLength: MAX_PLAYLIST_NAME_LENGTH }}
              onChange={event => setNewName(event.target.value)}
            />
          ) : null}
          <Note>
            {t('replays.addToPlaylist.downloadNote', 'Replays are downloaded when you watch them.')}
          </Note>
          {series && spoilerFree ? (
            <Note>
              {isWholeSeries
                ? t(
                    'replays.addToPlaylist.hiddenNote',
                    'Your playlist hides the results and the number of games too, until you choose to see them.',
                  )
                : t(
                    'replays.addToPlaylist.lengthNote',
                    'Your playlist will show how long these games were.',
                  )}
            </Note>
          ) : null}
        </Content>
      )}
    </StyledDialog>
  )
}
