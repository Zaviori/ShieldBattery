import { debounce } from 'lodash-es'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { Link } from 'wouter'
import swallowNonBuiltins from '../../common/async/swallow-non-builtins'
import { TypedIpcRenderer } from '../../common/ipc'
import { decodePrettyId, isPrettyId } from '../../common/pretty-id'
import {
  ReplayBackfillProgress,
  ReplayLibraryStatus,
  ReplayPlaylist,
} from '../../common/replays-library'
import { MaterialIcon } from '../icons/material/material-icon'
import { push } from '../navigation/routing'
import { PublicPlaylistList } from '../shared-playlists/public-playlists-page'
import { SharedPlaylistContent } from '../shared-playlists/shared-playlist-page'
import { CenteredContentContainer } from '../styles/centered-container'
import { titleLarge } from '../styles/typography'
import { getRailSnapshot, setRailSnapshot } from './rail-snapshot'
import { ReplayLibraryRail } from './replay-library-rail'
import {
  BROWSE_PLAYLISTS_PATH,
  encodeViewPathname,
  searchForViewChange,
  useRememberedLibraryFolder,
} from './replay-library-urls'

const ipcRenderer = new TypedIpcRenderer()

const PageColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 100%;
  padding: 24px 0;
`

/** Takes the place (and height) of the library's filter bar, so the rail doesn't move between them. */
const TitleRow = styled.div`
  ${titleLarge};
  min-height: 56px;
  display: flex;
  align-items: center;
`

const BackLink = styled(Link)`
  display: flex;
  align-items: center;
  gap: 8px;
`

const BodyRow = styled.div`
  /* The rail collapses based on the width of this container. */
  container: replay-library-body / inline-size;

  display: flex;
  flex-direction: row;
  gap: 24px;
`

const ContentColumn = styled.div`
  flex-grow: 1;
  min-width: 0;
`

/**
 * The public playlists, or the one with the pretty id `openPlaylistId`, beside the replay library's
 * rail. Only usable in the app, since the rail shows the local library.
 */
export function BrowsePlaylistsPage({ openPlaylistId }: { openPlaylistId?: string }) {
  const { t } = useTranslation()
  const [rememberedFolder] = useRememberedLibraryFolder()
  const { status, backfill, playlists } = useRailData()
  const [container, setContainer] = useState<HTMLDivElement | null>(null)

  return (
    <CenteredContentContainer ref={setContainer} $fullWidth={true} data-content-fullbleed=''>
      <PageColumn>
        <TitleRow>
          {openPlaylistId !== undefined ? (
            // The open playlist may not be a public one, so this names where the link goes.
            <BackLink href={BROWSE_PLAYLISTS_PATH}>
              <MaterialIcon icon='arrow_back' />
              {t('replays.library.rail.browsePlaylists', 'Browse public playlists')}
            </BackLink>
          ) : (
            t('replays.publicPlaylists.title', 'Public playlists')
          )}
        </TitleRow>
        <BodyRow>
          <ReplayLibraryRail
            view={undefined}
            sharedPlaylistId={
              openPlaylistId !== undefined && isPrettyId(openPlaylistId)
                ? decodePrettyId(openPlaylistId)
                : undefined
            }
            totalIndexed={status?.totalIndexed ?? 0}
            bookmarkedCount={status?.bookmarkedCount ?? 0}
            backfill={backfill?.phase === 'indexing' ? backfill : undefined}
            playlists={playlists}
            onSelectView={view =>
              push(
                encodeViewPathname(view) +
                  searchForViewChange('', view, rememberedFolder || undefined),
              )
            }
          />
          <ContentColumn>
            {openPlaylistId !== undefined ? (
              <SharedPlaylistContent
                prettyId={openPlaylistId}
                scrollParent={container}
                onStoppedSharing={() => push(BROWSE_PLAYLISTS_PATH)}
              />
            ) : (
              <PublicPlaylistList />
            )}
          </ContentColumn>
        </BodyRow>
      </PageColumn>
    </CenteredContentContainer>
  )
}

/** Loads what the rail shows, and keeps it current as the local library changes. */
function useRailData() {
  const [status, setStatus] = useState<ReplayLibraryStatus | undefined>(
    () => getRailSnapshot().status,
  )
  const [backfill, setBackfill] = useState<ReplayBackfillProgress | undefined>(
    () => getRailSnapshot().backfill,
  )
  const [playlists, setPlaylists] = useState<ReadonlyArray<ReplayPlaylist>>(
    () => getRailSnapshot().playlists,
  )

  useEffect(() => {
    const refresh = () => {
      ipcRenderer
        .invoke('replayLibraryStatus')
        ?.then(result => {
          setStatus(result)
          setBackfill(result.backfill)
        })
        .catch(swallowNonBuiltins)
      ipcRenderer.invoke('replayLibraryListPlaylists')?.then(setPlaylists).catch(swallowNonBuiltins)
    }
    refresh()

    const onChanged = debounce(refresh, 300)
    const onProgress = (_event: unknown, progress: ReplayBackfillProgress | undefined) => {
      setBackfill(progress)
    }
    ipcRenderer.on('replayLibraryChanged', onChanged)
    ipcRenderer.on('replayLibraryBackfillProgress', onProgress)
    return () => {
      onChanged.cancel()
      ipcRenderer.removeListener('replayLibraryChanged', onChanged)
      ipcRenderer.removeListener('replayLibraryBackfillProgress', onProgress)
    }
  }, [])

  useEffect(() => {
    setRailSnapshot({ status, backfill, playlists })
  }, [status, backfill, playlists])

  return { status, backfill, playlists }
}
