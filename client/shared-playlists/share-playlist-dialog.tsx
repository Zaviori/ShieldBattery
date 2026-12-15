import { useEffect, useEffectEvent, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { Link } from 'wouter'
import { GameSeriesJson } from '../../common/games/best-of'
import { TypedIpcRenderer } from '../../common/ipc'
import { ReplayPlaylistShare } from '../../common/replays-library'
import {
  getSharedPlaylistPath,
  MAX_SHARED_PLAYLIST_GAMES,
  SharedPlaylistErrorCode,
} from '../../common/shared-playlists'
import { useSelfUser } from '../auth/auth-utils'
import { CommonDialogProps } from '../dialogs/common-dialog-props'
import logger from '../logging/logger'
import { TextButton } from '../material/button'
import { CheckBox } from '../material/check-box'
import { Dialog } from '../material/dialog'
import { TextField } from '../material/text-field'
import { push } from '../navigation/routing'
import { isFetchError } from '../network/fetch-errors'
import { makeServerUrl } from '../network/server-url'
import { LoadingDotsArea } from '../progress/dots'
import { useAppDispatch } from '../redux-hooks'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { bodyLarge, bodyMedium } from '../styles/typography'
import {
  changeSharedPlaylistSettings,
  createSharedPlaylist,
  deleteSharedPlaylist,
  getSharedPlaylist,
} from './action-creators'
import { removeBookmarkedPlaylist } from './bookmarked-playlists'
import {
  getShareableGameIds,
  getShareableSeries,
  toSharedContent,
  toSharedContentKey,
} from './shareable-games'
import { getEditPlaylistPageHref, getSharedPlaylistHref } from './shared-playlist-urls'
import { isSharedPlaylistNotFound } from './sync-playlist-shares'

const ipcRenderer = new TypedIpcRenderer()

const StyledDialog = styled(Dialog)`
  max-width: 480px;
`

const Body = styled.div`
  ${bodyLarge};
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const Note = styled.div`
  ${bodyMedium};
  color: var(--theme-on-surface-variant);
`

const ErrorText = styled.div`
  ${bodyLarge};
  color: var(--theme-error);
`

interface PlaylistSettings {
  isPublic: boolean
  hideResults: boolean
  hasSeries: boolean
}

export interface SharePlaylistDialogProps extends CommonDialogProps {
  playlistId: number
  name: string
  /** Whether to go on to writing the playlist's page, as soon as it has a link. */
  writePage?: boolean
}

/**
 * Shows the link to a local replay playlist, creating it first if the playlist isn't shared yet.
 * `SharedPlaylistSync` keeps what's behind the link up to date from then on.
 */
export function SharePlaylistDialog({
  onCancel,
  playlistId,
  name,
  writePage = false,
}: SharePlaylistDialogProps) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const selfUserId = useSelfUser()?.id

  const [replays, setReplays] = useState<{
    total?: number
    gameIds: string[]
    series: GameSeriesJson[]
  }>()
  const [sharedId, setSharedId] = useState<string>()
  /**
   * The settings the playlist has, or is going to have once it's shared. `undefined` if they
   * couldn't be loaded.
   */
  const [settings, setSettings] = useState<PlaylistSettings>()
  const [savingSettings, setSavingSettings] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [errorText, setErrorText] = useState<string>()

  const onGoToPage = (id: string) => {
    onCancel()
    push(getEditPlaylistPageHref(id))
  }
  const onShareFound = useEffectEvent((share: ReplayPlaylistShare) => {
    if (writePage) {
      onGoToPage(share.sharedId)
      return
    }
    setSharedId(share.sharedId)
    setLoading(false)
  })

  const loadError = useEffectEvent((err: Error) => {
    setErrorText(
      t('replays.sharedPlaylist.shareLoadError', {
        defaultValue: 'Error loading playlist: {{errorMessage}}',
        errorMessage: err.message,
      }),
    )
  })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    /** Returns the share of this playlist, if it has one that still exists on the server. */
    const findShare = async (): Promise<ReplayPlaylistShare | undefined> => {
      if (selfUserId === undefined) {
        return undefined
      }
      const shares = await ipcRenderer.invoke('replayLibraryListPlaylistShares', selfUserId)
      const share = shares?.find(s => s.playlist?.id === playlistId)
      if (!share) {
        return undefined
      }

      // Sharing may have been stopped from the playlist's page, which can't tell this app about it.
      const exists = await new Promise<boolean>(resolve => {
        dispatch(
          getSharedPlaylist(share.sharedId, {
            signal,
            onSuccess: ({ playlist }) => {
              setSettings({
                isPublic: playlist.isPublic,
                hideResults: playlist.hideResults,
                hasSeries: playlist.hasSeries,
              })
              resolve(true)
            },
            onError: err => resolve(!isSharedPlaylistNotFound(err)),
          }),
        )
      })
      if (!exists) {
        await ipcRenderer.invoke('replayLibraryRemovePlaylistShare', share.sharedId)
        return undefined
      }
      return share
    }

    Promise.all([ipcRenderer.invoke('replayLibraryQuery', { playlistId }), findShare()])
      .then(([result, share]) => {
        if (!signal.aborted && result) {
          const hasHiddenSeries = result.entries.some(e => e.series?.isHidden)
          setReplays({
            // This would give away how long the hidden series were.
            total: hasHiddenSeries ? undefined : result.total,
            gameIds: getShareableGameIds(result.entries),
            series: getShareableSeries(result.entries),
          })
          if (share) {
            onShareFound(share)
          } else {
            setSettings({ isPublic: false, hideResults: hasHiddenSeries, hasSeries: false })
            setLoading(false)
          }
        }
      })
      .catch(err => {
        if (!signal.aborted) {
          loadError(err)
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [dispatch, playlistId, selfUserId])

  const onShare = (gameIds: ReadonlyArray<string>) => {
    if (selfUserId === undefined) {
      return
    }
    const content = toSharedContent(name, gameIds, replays?.series ?? [])
    const onError = (err: Error) => {
      if (
        writePage &&
        gameIds.length &&
        isFetchError(err) &&
        err.code === SharedPlaylistErrorCode.NoShareableGames
      ) {
        // The page can be written without them. Having recorded the playlist as empty,
        // `SharedPlaylistSync` sends the games again later.
        onShare([])
        return
      }
      setSubmitting(false)
      setErrorText(
        isFetchError(err) && err.code === SharedPlaylistErrorCode.NoShareableGames
          ? t(
              'replays.sharedPlaylist.noShareableGames',
              'None of these replays are available on the server, so they can’t be shared.',
            )
          : t('replays.sharedPlaylist.createError', {
              defaultValue: 'Error sharing playlist: {{errorMessage}}',
              errorMessage: err.message,
            }),
      )
    }

    setSubmitting(true)
    setErrorText(undefined)
    dispatch(
      createSharedPlaylist(
        {
          ...content,
          isPublic: settings?.isPublic ?? false,
          hideResults: settings?.hideResults ?? false,
          hasSeries: settings?.hasSeries ?? false,
        },
        {
          onSuccess: ({ playlist }) => {
            ipcRenderer
              .invoke(
                'replayLibraryAddPlaylistShare',
                playlist.id,
                playlistId,
                selfUserId,
                toSharedContentKey(content),
              )
              ?.then(() => {
                if (writePage) {
                  onGoToPage(playlist.id)
                  return
                }
                setSubmitting(false)
                setSharedId(playlist.id)
              })
              .catch(err => {
                // Without a local record the link would never be updated, so don't leave it around.
                dispatch(
                  deleteSharedPlaylist(playlist.id, {
                    onSuccess: () => {},
                    onError: deleteErr => {
                      logger.error(
                        `Error removing unrecorded shared playlist: ${deleteErr.message}`,
                      )
                    },
                  }),
                )
                onError(err)
              })
          },
          onError,
        },
      ),
    )
  }

  const onSettingsChange = (changes: Partial<PlaylistSettings>) => {
    if (!settings) {
      return
    }
    setSettings({ ...settings, ...changes })
    if (sharedId === undefined) {
      return
    }

    setSavingSettings(true)
    setErrorText(undefined)
    dispatch(
      changeSharedPlaylistSettings(sharedId, changes, {
        onSuccess: () => setSavingSettings(false),
        onError: () => {
          setSavingSettings(false)
          setSettings(settings)
          setErrorText(
            t(
              'replays.sharedPlaylist.settingsError',
              'There was an error changing the playlist’s settings.',
            ),
          )
        },
      }),
    )
  }

  const onStopSharing = (id: string) => {
    const onStopped = () => {
      removeBookmarkedPlaylist(id)
      ipcRenderer
        .invoke('replayLibraryRemovePlaylistShare', id)
        ?.catch(err => logger.error(`Error forgetting shared playlist: ${err?.stack ?? err}`))
      snackbarController.showSnackbar(
        t('replays.sharedPlaylist.deleted', 'The playlist is no longer shared.'),
      )
      onCancel()
    }

    setSubmitting(true)
    setErrorText(undefined)
    dispatch(
      deleteSharedPlaylist(id, {
        onSuccess: onStopped,
        onError: err => {
          if (isSharedPlaylistNotFound(err)) {
            onStopped()
            return
          }
          setSubmitting(false)
          setErrorText(
            t('replays.sharedPlaylist.deleteError', 'There was an error removing the link.'),
          )
        },
      }),
    )
  }

  const onCopy = (url: string) => {
    navigator.clipboard.writeText(url).then(
      () => {
        snackbarController.showSnackbar(t('replays.sharedPlaylist.linkCopied', 'Link copied'))
      },
      err => {
        logger.error(`Error copying shared playlist link to clipboard: ${err}`)
      },
    )
  }

  const url = sharedId !== undefined ? makeServerUrl(getSharedPlaylistPath(sharedId)) : undefined

  let content: React.ReactNode
  if (loading || submitting) {
    content = <LoadingDotsArea />
  } else if (replays) {
    content = (
      <>
        {url !== undefined ? (
          <>
            <div>
              {t(
                'replays.sharedPlaylist.linkDescription',
                'Anyone with this link can see the playlist. Changes you make to it show up there too.',
              )}
            </div>
            <TextField
              value={url}
              label={t('replays.sharedPlaylist.linkLabel', 'Link')}
              floatingLabel={true}
              allowErrors={false}
              inputProps={{ readOnly: true, tabIndex: 0 }}
            />
          </>
        ) : (
          <div>
            {writePage
              ? t('replays.sharedPlaylist.createPageDescription', {
                  defaultValue:
                    'To write a page, “{{name}}” needs a link first. Anyone with the link can see the page and the replays, including ones you add later.',
                  name,
                })
              : t('replays.sharedPlaylist.createDescription', {
                  defaultValue:
                    'Create a link to “{{name}}”. Anyone with the link can see the playlist, including replays you add later.',
                  name,
                })}
          </div>
        )}
        {selfUserId !== undefined ? (
          <>
            <CheckBox
              name='isPublic'
              label={t(
                'replays.sharedPlaylist.publicLabel',
                'Public: list it under Replays for everyone to browse',
              )}
              checked={settings?.isPublic ?? false}
              disabled={!settings || savingSettings}
              onChange={event => onSettingsChange({ isPublic: event.target.checked })}
              inputProps={{ tabIndex: 0 }}
            />
            <CheckBox
              name='hideResults'
              label={t(
                'replays.sharedPlaylist.hideResultsLabel',
                'Hide results until viewers choose to see them',
              )}
              checked={settings?.hideResults ?? false}
              disabled={!settings || savingSettings}
              onChange={event => onSettingsChange({ hideResults: event.target.checked })}
              inputProps={{ tabIndex: 0 }}
            />
            <CheckBox
              name='hasSeries'
              label={t(
                'replays.sharedPlaylist.hasSeriesLabel',
                'Group the games into best-of series',
              )}
              checked={settings?.hasSeries ?? false}
              disabled={!settings || savingSettings}
              onChange={event => onSettingsChange({ hasSeries: event.target.checked })}
              inputProps={{ tabIndex: 0 }}
            />
            {!writePage ? (
              <Note>
                {sharedId !== undefined ? (
                  <Trans t={t} i18nKey='replays.sharedPlaylist.openPageNote'>
                    <Link href={getSharedPlaylistHref(sharedId)} onClick={() => onCancel()}>
                      Open the playlist
                    </Link>{' '}
                    to write a page around its games, or to change how long each series is.
                  </Trans>
                ) : (
                  t(
                    'replays.sharedPlaylist.afterSharingNote',
                    'Once it’s shared, you can write a page around its games and change how long each series is.',
                  )
                )}
              </Note>
            ) : null}
          </>
        ) : null}
        {replays.total ? (
          <Note>
            {t('replays.sharedPlaylist.shareableCount', {
              defaultValue:
                'Only replays of ShieldBattery games can be shared: {{shareable}} of {{total}} in this playlist.',
              shareable: replays.gameIds.length,
              total: replays.total,
            })}
          </Note>
        ) : null}
        {replays.gameIds.length > MAX_SHARED_PLAYLIST_GAMES ? (
          <Note>
            {t('replays.sharedPlaylist.onlyFirstGames', {
              defaultValue: 'Only the first {{max}} of them are shared.',
              max: MAX_SHARED_PLAYLIST_GAMES,
            })}
          </Note>
        ) : null}
        {selfUserId === undefined ? (
          <ErrorText>
            {t('replays.sharedPlaylist.logInRequired', 'Log in to share a playlist.')}
          </ErrorText>
        ) : null}
      </>
    )
  }

  const buttons =
    sharedId !== undefined && url !== undefined
      ? [
          <TextButton
            label={t('replays.sharedPlaylist.stopSharing', 'Stop sharing')}
            key='stop'
            onClick={() => onStopSharing(sharedId)}
            disabled={submitting}
            testName='stop-sharing-playlist-button'
          />,
          <TextButton label={t('common.actions.close', 'Close')} key='close' onClick={onCancel} />,
          <TextButton
            label={t('replays.sharedPlaylist.copyLink', 'Copy link')}
            key='copy'
            onClick={() => onCopy(url)}
          />,
        ]
      : [
          <TextButton
            label={t('common.actions.cancel', 'Cancel')}
            key='cancel'
            onClick={onCancel}
          />,
          <TextButton
            label={t('replays.sharedPlaylist.createLink', 'Create link')}
            key='create'
            onClick={() => onShare(replays?.gameIds ?? [])}
            disabled={
              loading ||
              submitting ||
              selfUserId === undefined ||
              !replays ||
              // A page can be written before there are any games to put in it.
              (!replays.gameIds.length && !writePage)
            }
            testName='create-shared-playlist-button'
          />,
        ]

  return (
    <StyledDialog
      title={t('replays.sharedPlaylist.dialogTitle', 'Share playlist')}
      buttons={buttons}
      onCancel={onCancel}>
      <Body>
        {errorText !== undefined ? <ErrorText>{errorText}</ErrorText> : null}
        {content}
      </Body>
    </StyledDialog>
  )
}
