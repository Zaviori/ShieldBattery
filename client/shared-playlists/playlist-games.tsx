import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { ReadonlyDeep } from 'type-fest'
import { BestOf, GameSeriesJson, toSeriesFormat } from '../../common/games/best-of'
import { GameRecordJson } from '../../common/games/games'
import { SERIES_LINK_HASH, SharedPlaylistJson } from '../../common/shared-playlists'
import { useSelfUser } from '../auth/auth-utils'
import { useContextMenu } from '../dom/use-context-menu'
import { useMediaQuery } from '../dom/use-media-query'
import {
  getGameResultsUrl,
  navigateToGameResults,
  navigateToHiddenGameResults,
} from '../games/action-creators'
import { GameContextMenuContent } from '../games/game-context-menu'
import { GameListEntry } from '../games/game-list-entry'
import { GameRecordSidePanel } from '../games/game-record-side-panel'
import { formatGameLength } from '../games/game-time'
import { SaveReplayMenuContent } from '../games/save-replay-menu'
import { SpoilerFreeChip, useSpoilerFreeOn } from '../games/spoiler-free'
import { longTimestamp } from '../i18n/date-formats'
import { useFormat } from '../i18n/locale-formats'
import { MaterialIcon } from '../icons/material/material-icon'
import { Markdown } from '../markdown/markdown'
import { IconButton, TextButton } from '../material/button'
import { MenuItem } from '../material/menu/item'
import { MenuList } from '../material/menu/menu'
import { Popover, usePopoverController } from '../material/popover'
import { useLocationSearchParam } from '../navigation/router-hooks'
import { getServerOrigin } from '../network/server-url'
import { useAppDispatch, useAppSelector } from '../redux-hooks'
import {
  DownloadSeriesButton,
  getSeriesReplayMenuItems,
  useSeriesReplays,
} from '../replays/series-replays'
import { useSnackbarController } from '../snackbars/snackbar-overlay'
import { bodyLarge, titleLarge } from '../styles/typography'
import { ConnectedUsername } from '../users/connected-username'
import {
  changeSeriesLength,
  changeSharedPlaylistSettings,
  openAddToPlaylistDialog,
} from './action-creators'
import { GameNotPlayed } from './game-not-played'
import { findSeries, GameSeries, getShownLength, groupIntoSeries } from './game-series'
import { HiddenSeriesCard } from './hidden-series-card'
import { EmbeddableGames, PlaylistPageEditor } from './playlist-page-editor'
import { makeMarkdownLink, parsePlaylistPage } from './playlist-page-source'
import { getSeriesFormatText } from './series-format-text'
import { SeriesActions, SeriesHeader, SeriesPlayers } from './series-header'
import { SeriesLength } from './series-length'
import { EDIT_PAGE_PARAM } from './shared-playlist-urls'

/** Viewport width below which the side panel is dropped and a click on a row opens the game. */
const COMPACT_LAYOUT_QUERY = '(width < 1000px)'

const Controls = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
`

const BodyRow = styled.div`
  display: flex;
  gap: 24px;
`

const ListColumn = styled.div<{ $spacious: boolean }>`
  flex-grow: 1;
  min-width: 0;
  /* The container that the cells of GameListEntry size themselves against. */
  container: game-list-rows / inline-size;

  display: flex;
  flex-direction: column;
  gap: ${props => (props.$spacious ? '16px' : '0')};
`

const PageText = styled(Markdown)`
  ${bodyLarge};
  overflow-wrap: anywhere;

  /* Keeps headings closer to the games that follow them than to the ones before them. */
  &:not(:first-child) > :is(h1, h2, h3):first-child {
    margin-top: 24px;
  }
`

const NoGames = styled.div`
  ${bodyLarge};
  padding: 32px 16px;
  color: var(--theme-on-surface-variant);
  text-align: center;
`

const MoreGamesTitle = styled.h2`
  ${titleLarge};
  margin: 16px 0 0;
`

const RowsHeader = styled.div`
  padding: 0 16px;
`

/** Goes under the series that the game belongs to, when there's no room for a side panel. */
const InlineDetails = styled.div`
  padding-top: 8px;
`

const InlineGameDetails = styled(GameRecordSidePanel)`
  && {
    position: static;
    width: 100%;
    max-height: none;
  }
`

/** Games that are always shown together: a series, or a game that isn't part of one. */
interface GameGroup {
  /** The id of the first game. */
  id: string
  games: ReadonlyArray<ReadonlyDeep<GameRecordJson>>
  series?: GameSeries
}

/** A game by its position in its group, which may be one of a series that wasn't played. */
interface Selection {
  groupId: string
  /** Counted from 0. */
  index: number
}

/**
 * The pages that were changed in the editor but not saved, by the id of their playlist. They're kept
 * so that the editor can be left to look something up, or to add replays to the playlist.
 */
const unsavedPages = new Map<string, string>()

/**
 * The games of a playlist, beside the details of the selected one. They're embedded in the page that
 * the playlist's creator wrote if there is one, and in a list otherwise.
 */
export function PlaylistGames({
  playlist,
  games,
  addedSeries,
  savedSeries,
  seriesLengths,
  page,
  onSeriesLengthsChange,
  onPageChange,
}: {
  playlist: SharedPlaylistJson
  games: ReadonlyArray<ReadonlyDeep<GameRecordJson>>
  /** The series that games were added to the playlist as, which are always shown as series. */
  addedSeries: ReadonlyArray<GameSeriesJson>
  /** The series that games are known to have been played in. */
  savedSeries: ReadonlyArray<GameSeriesJson>
  /** The lengths that the creator chose for series, by the id of the series' first game. */
  seriesLengths: ReadonlyMap<string, BestOf>
  /** The markdown of the playlist's page, if it has one. */
  page?: string
  onSeriesLengthsChange: (seriesLengths: ReadonlyMap<string, BestOf>) => void
  onPageChange: (page: string | undefined) => void
}) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const snackbarController = useSnackbarController()
  const usersById = useAppSelector(s => s.users.byId)
  const mapsById = useAppSelector(s => s.maps.byId)
  const longTimestampFormat = useFormat(longTimestamp)
  const selfUser = useSelfUser()
  const compactLayout = useMediaQuery(COMPACT_LAYOUT_QUERY)
  const { hideResults, hasSeries } = playlist
  const [spoilerFree, setSpoilerFree] = useSpoilerFreeOn(hideResults)
  const [selection, setSelection] = useState<Selection>()
  const [editParam, setEditParam] = useLocationSearchParam(EDIT_PAGE_PARAM)
  /** The page as it was changed in the editor, or `undefined` if it wasn't changed yet. */
  const [draft, setDraft] = useState(() => unsavedPages.get(playlist.id))
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string>()
  const { onContextMenu: openGameMenu, contextMenuPopoverProps: gameMenuProps } = useContextMenu()
  const { onContextMenu: openSeriesMenu, contextMenuPopoverProps: seriesMenuProps } =
    useContextMenu()
  const [seriesMenuGroupId, setSeriesMenuGroupId] = useState<string>()
  const [saveMenuOpen, openSaveMenu, closeSaveMenu] = usePopoverController()
  const { downloadSeries, saveSeries, isDownloading } = useSeriesReplays()

  const canEdit = selfUser !== undefined && selfUser.id === playlist.createdBy
  const isEditing = canEdit && editParam !== ''
  const addedGameIds = new Set(addedSeries.flatMap(s => s.gameIds))
  const knownSeries = savedSeries
    .map(s => ({ ...s, gameIds: s.gameIds.filter(id => !addedGameIds.has(id)) }))
    .concat(addedSeries)
  const seriesGroups: GameGroup[] = (hasSeries ? groupIntoSeries : findSeries)(
    games,
    seriesLengths,
    knownSeries,
  ).map(s => ({ id: s.id, games: s.games, series: s }))
  const gameGroups: GameGroup[] = games.map(g => ({ id: g.id, games: [g] }))

  const getGroupLabel = (group: GameGroup) => {
    const sides =
      group.series?.sides ??
      group.games[0].config.teams.map(team => team.filter(p => !p.isComputer).map(p => p.id))
    const sidesText = sides
      .filter(side => side.length)
      .map(
        (side, i) =>
          group.series?.sideNames?.[i] ?? side.map(id => usersById.get(id)?.name ?? '').join(', '),
      )
      .join(' vs ')
    return group.series?.title !== undefined ? `${group.series.title}: ${sidesText}` : sidesText
  }
  const getGroupDetails = ({ games: groupGames, series }: GameGroup) => {
    const getMapName = (game: ReadonlyDeep<GameRecordJson>) =>
      mapsById.get(game.mapId)?.name ?? t('game.mapName.unknown', 'Unknown map')
    const [firstGame] = groupGames
    const startTime = longTimestampFormat.format(firstGame.startTime)
    if (!series) {
      return [getMapName(firstGame), startTime, formatGameLength(firstGame.gameLength)].join(' · ')
    }

    const details = [getSeriesFormatText(t, series), startTime]
    // The number of games that were played gives away how close the series was.
    if (!spoilerFree) {
      details.push(
        groupGames.map(g => `${getMapName(g)} (${formatGameLength(g.gameLength)})`).join(', '),
      )
    }
    return details.join(' · ')
  }
  const getGroupSource = (group: GameGroup) =>
    makeMarkdownLink(
      getGroupLabel(group),
      getServerOrigin() + getGameResultsUrl(group.id) + (group.series ? SERIES_LINK_HASH : ''),
    )

  /**
   * Puts every game in exactly one group, so that a game of a series that's shown isn't shown by
   * itself as well.
   */
  const groupGames = (linkedSeriesGames: ReadonlySet<string>): GameGroup[] => {
    const shownSeries = seriesGroups.filter(
      s => hasSeries || s.games.some(g => linkedSeriesGames.has(g.id) || addedGameIds.has(g.id)),
    )
    const seriesByGameId = new Map(shownSeries.flatMap(s => s.games.map(g => [g.id, s] as const)))
    return Array.from(new Set(gameGroups.map(g => seriesByGameId.get(g.id) ?? g)))
  }

  // A new page starts out with all games, ready to have text written around them.
  const editedPage =
    draft ??
    page ??
    groupGames(new Set())
      .map(g => getGroupSource(g) + '\n')
      .join('\n')
  const shownPage = isEditing ? editedPage : page
  const pageParts =
    shownPage !== undefined ? parsePlaylistPage(shownPage, new Set(games.map(g => g.id))) : []

  const linkedSeriesGames = new Set(
    pageParts.flatMap(p => (p.kind === 'game' && p.isSeries ? [p.gameId] : [])),
  )
  const groups = groupGames(linkedSeriesGames)
  const groupByGameId = new Map(
    groups.flatMap(group => group.games.map(g => [g.id, group] as const)),
  )

  const content: Array<{ group: GameGroup } | { markdown: string }> = []
  const embeddedIds = new Set<string>()
  for (const part of pageParts) {
    if (part.kind === 'markdown') {
      content.push({ markdown: part.source })
      continue
    }
    const group = groupByGameId.get(part.gameId)!
    // If there's a link to the whole series, it goes there rather than where one of its games is
    // linked to by itself.
    const isOnlyGame = !part.isSeries && group.games.some(g => linkedSeriesGames.has(g.id))
    // Linking to several games of a series still only shows the series once.
    if (!isOnlyGame && !embeddedIds.has(group.id)) {
      embeddedIds.add(group.id)
      content.push({ group })
    }
  }
  const otherGroups = groups.filter(g => !embeddedIds.has(g.id))

  const firstGroup: GameGroup | undefined =
    content.map(c => ('group' in c ? c.group : undefined)).find(g => g !== undefined) ??
    groups.at(0)
  // Changing the length of a series can make the selected one disappear, or end sooner.
  const foundGroup = groups.find(g => g.id === selection?.groupId)
  const isSelectionValid =
    selection !== undefined &&
    foundGroup !== undefined &&
    selection.index <
      (foundGroup.series ? getShownLength(foundGroup.series.bestOf, foundGroup.games.length) : 1)
  const selectedGroup = isSelectionValid ? foundGroup : firstGroup
  const selectedIndex = isSelectionValid ? selection.index : 0
  const selectedGame = selectedGroup?.games.at(selectedIndex)
  const selectedReplayInfo = useAppSelector(s =>
    selectedGame ? s.games.replayInfoById.get(selectedGame.id) : undefined,
  )
  const seriesMenuGroup = groups.find(g => g.id === seriesMenuGroupId)

  const toEmbeddable = (group: GameGroup): EmbeddableGames => ({
    label: getGroupLabel(group),
    details: getGroupDetails(group),
    source: getGroupSource(group),
  })

  const viewResults = (gameId: string) => {
    if (hideResults && spoilerFree) {
      navigateToHiddenGameResults(gameId)
    } else {
      navigateToGameResults(gameId)
    }
  }

  const onSeriesLengthChange = (gameId: string, bestOf: BestOf | null) => {
    const newLengths = new Map(seriesLengths)
    if (bestOf !== null) {
      newLengths.set(gameId, bestOf)
    } else {
      newLengths.delete(gameId)
    }
    onSeriesLengthsChange(newLengths)
    dispatch(
      changeSeriesLength(
        playlist.id,
        { gameId, bestOf },
        {
          onSuccess: () => {},
          onError: () => {
            onSeriesLengthsChange(seriesLengths)
            snackbarController.showSnackbar(
              t(
                'replays.sharedPlaylist.seriesLengthError',
                'There was an error changing the length of the series.',
              ),
            )
          },
        },
      ),
    )
  }

  const onAddToPlaylist = (id: string, series: GameSeries) => {
    dispatch(
      openAddToPlaylistDialog(series.games, {
        // The only game of a best of 1 is just a game.
        series:
          series.bestOf > 1
            ? {
                id,
                ...toSeriesFormat(series),
                shownLength: getShownLength(series.bestOf, series.games.length),
              }
            : undefined,
        spoilerFree,
      }),
    )
  }

  const onDraftChange = (newDraft: string) => {
    unsavedPages.set(playlist.id, newDraft)
    setDraft(newDraft)
  }
  const onStopEditing = () => {
    unsavedPages.delete(playlist.id)
    setDraft(undefined)
    setSaveError(undefined)
    setEditParam('')
  }
  const onSave = () => {
    const newPage = editedPage.trim()
    setSaving(true)
    setSaveError(undefined)
    dispatch(
      changeSharedPlaylistSettings(
        playlist.id,
        { page: newPage },
        {
          onSuccess: () => {
            setSaving(false)
            onStopEditing()
            onPageChange(newPage || undefined)
          },
          onError: () => {
            setSaving(false)
            setSaveError(
              t('replays.sharedPlaylist.page.saveError', 'There was an error saving the page.'),
            )
          },
        },
      ),
    )
  }

  const renderDetails = (inline: boolean) => {
    if (!selectedGame) {
      return <GameNotPlayed fullWidth={inline} />
    }
    const Details = inline ? InlineGameDetails : GameRecordSidePanel
    return <Details game={selectedGame} spoilerFree={spoilerFree} onViewResults={viewResults} />
  }

  const renderGroup = (group: GameGroup) => {
    const { id, series } = group
    const onGameContextMenu = (index: number, event: React.MouseEvent) => {
      setSelection({ groupId: id, index })
      // There's nothing to do with a game that wasn't played.
      if (group.games.at(index)) {
        openGameMenu(event)
      } else {
        event.preventDefault()
      }
    }
    const onSeriesContextMenu = (event: React.MouseEvent) => {
      // The names of the players have a menu of their own.
      if (!event.defaultPrevented) {
        setSeriesMenuGroupId(id)
        openSeriesMenu(event)
      }
    }
    const header = series ? (
      <SeriesHeader
        data-testid='series-header'
        onContextMenu={IS_ELECTRON ? onSeriesContextMenu : undefined}>
        <SeriesPlayers>
          {series.title !== undefined ? `${series.title}: ` : null}
          <SidesText sides={series.sides} sideNames={series.sideNames} />
        </SeriesPlayers>
        <SeriesActions>
          <SeriesLength
            series={series}
            onChange={canEdit ? bestOf => onSeriesLengthChange(id, bestOf) : undefined}
          />
          {IS_ELECTRON ? (
            <>
              <DownloadSeriesButton
                isDownloading={isDownloading}
                onClick={() => downloadSeries(series.games.map(g => g.id))}
              />
              <IconButton
                icon={<MaterialIcon icon='playlist_add' />}
                title={t('replays.library.addToPlaylist', 'Add to playlist…')}
                onClick={() => onAddToPlaylist(id, series)}
                testName='add-series-to-playlist'
              />
            </>
          ) : null}
        </SeriesActions>
      </SeriesHeader>
    ) : null

    if (series && spoilerFree) {
      const isSelected = selectedGroup?.id === id
      return (
        <div key={id}>
          <HiddenSeriesCard
            bestOf={series.bestOf}
            playedCount={series.games.length}
            header={header}
            selectedIndex={isSelected ? selectedIndex : undefined}
            onSelect={index => setSelection({ groupId: id, index })}
            onContextMenu={onGameContextMenu}
          />
          {compactLayout && isSelected ? (
            <InlineDetails>{renderDetails(true)}</InlineDetails>
          ) : null}
        </div>
      )
    }

    return (
      <div key={id} data-testid='playlist-games-group'>
        {header ? <RowsHeader>{header}</RowsHeader> : null}
        {group.games.map((game, index) => (
          <GameListEntry
            key={game.id}
            game={game}
            showResult={true}
            spoilerFree={spoilerFree}
            selected={!compactLayout && game.id === selectedGame?.id}
            onClick={compactLayout ? viewResults : () => setSelection({ groupId: id, index })}
            onDoubleClick={compactLayout ? undefined : viewResults}
            onContextMenu={(_, event) => onGameContextMenu(index, event)}
          />
        ))}
      </div>
    )
  }

  return (
    <>
      <Controls>
        <div>
          {games.length ? (
            <SpoilerFreeChip spoilerFree={spoilerFree} setSpoilerFree={setSpoilerFree} />
          ) : null}
        </div>
        {canEdit && !isEditing ? (
          <TextButton
            label={
              page !== undefined
                ? t('replays.sharedPlaylist.page.edit', 'Edit page')
                : t('replays.sharedPlaylist.page.create', 'Write a page')
            }
            iconStart={<MaterialIcon icon='edit' />}
            onClick={() => setEditParam('1')}
            testName='edit-playlist-page-button'
          />
        ) : null}
      </Controls>
      {isEditing ? (
        <PlaylistPageEditor
          source={editedPage}
          onChange={onDraftChange}
          notEmbeddedSeries={seriesGroups
            .filter(g => !groups.includes(g) || otherGroups.includes(g))
            .map(toEmbeddable)}
          notEmbeddedGames={otherGroups.filter(g => !g.series).map(toEmbeddable)}
          hasGames={games.length > 0}
          saving={saving}
          errorText={saveError}
          onSave={onSave}
          onCancel={onStopEditing}
        />
      ) : null}
      <BodyRow>
        <ListColumn $spacious={hasSeries || shownPage !== undefined}>
          {content.map((c, i) =>
            'group' in c ? renderGroup(c.group) : <PageText key={i} source={c.markdown} />,
          )}
          {content.length && otherGroups.length ? (
            <MoreGamesTitle>
              {t('replays.sharedPlaylist.page.moreGames', 'More games')}
            </MoreGamesTitle>
          ) : null}
          {otherGroups.map(renderGroup)}
          {!games.length && shownPage === undefined ? (
            <NoGames>
              {t('replays.sharedPlaylist.empty', 'There are no replays here that you can watch.')}
            </NoGames>
          ) : null}
        </ListColumn>
        {!compactLayout && selectedGroup ? renderDetails(false) : null}
      </BodyRow>

      {selectedGame ? (
        <Popover {...gameMenuProps}>
          <GameContextMenuContent
            game={selectedGame}
            onDismiss={gameMenuProps.onDismiss}
            onOpenSaveMenu={openSaveMenu}
            onViewResults={viewResults}
          />
        </Popover>
      ) : null}
      {selectedReplayInfo && IS_ELECTRON ? (
        <Popover {...gameMenuProps} open={saveMenuOpen} onDismiss={closeSaveMenu}>
          <SaveReplayMenuContent replayInfo={selectedReplayInfo} onDismiss={closeSaveMenu} />
        </Popover>
      ) : null}
      {seriesMenuGroup?.series ? (
        <Popover {...seriesMenuProps}>
          <MenuList dense={true}>
            <MenuItem
              icon={<MaterialIcon icon='playlist_add' />}
              text={t('replays.library.addToPlaylist', 'Add to playlist…')}
              onClick={() => {
                seriesMenuProps.onDismiss()
                onAddToPlaylist(seriesMenuGroup.id, seriesMenuGroup.series!)
              }}
            />
            {getSeriesReplayMenuItems({
              closeMenu: seriesMenuProps.onDismiss,
              isDownloading,
              onDownload: () => downloadSeries(seriesMenuGroup.games.map(g => g.id)),
              onSave: () =>
                saveSeries(
                  seriesMenuGroup.games.map(g => g.id),
                  spoilerFree,
                ),
              t,
            })}
          </MenuList>
        </Popover>
      ) : null}
    </>
  )
}

/** The names of the players on each side of a series. */
/** Writes the sides of a series: by name if the lobby that played it named them, else by player. */
function SidesText({ sides, sideNames }: Pick<GameSeries, 'sides' | 'sideNames'>) {
  return sides.map((side, sideIndex) => (
    <span key={side.join(',')}>
      {sideIndex > 0 ? ' vs ' : null}
      {sideNames?.[sideIndex] ??
        side.map((userId, i) => (
          <span key={userId}>
            {i > 0 ? ', ' : null}
            <ConnectedUsername userId={userId} />
          </span>
        ))}
    </span>
  ))
}
