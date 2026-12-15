import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { MAX_PLAYLIST_PAGE_LENGTH } from '../../common/shared-playlists'
import { MaterialIcon } from '../icons/material/material-icon'
import {
  applyMarkdownFormat,
  markdownFormatForKeyEvent,
  MarkdownFormatKind,
  MarkdownToolbar,
} from '../markdown/markdown-toolbar'
import { FilledButton, TextButton } from '../material/button'
import { Divider } from '../material/menu/divider'
import { MenuItem } from '../material/menu/item'
import { MenuList } from '../material/menu/menu'
import { Popover, usePopoverController, useRefAnchorPosition } from '../material/popover'
import { TextField } from '../material/text-field'
import { bodyMedium, labelMedium } from '../styles/typography'
import { insertParagraph } from './playlist-page-source'

const Root = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const Note = styled.div`
  ${bodyMedium};
  color: var(--theme-on-surface-variant);
`

const ErrorText = styled.div`
  ${bodyMedium};
  color: var(--theme-error);
`

const Buttons = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
`

const MenuSectionTitle = styled.div`
  ${labelMedium};
  flex-shrink: 0;
  padding: 4px 12px;
  color: var(--theme-on-surface-variant);
`

/** A game or a whole series that can be embedded in a page. */
export interface EmbeddableGames {
  label: string
  /** What tells the games apart from others with the same players. */
  details: string
  /** The markdown that embeds the games. */
  source: string
}

/** Edits the markdown of a playlist's page. */
export function PlaylistPageEditor({
  source,
  onChange,
  notEmbeddedSeries,
  notEmbeddedGames,
  hasGames,
  saving,
  errorText,
  onSave,
  onCancel,
}: {
  source: string
  onChange: (source: string) => void
  /** The series that `source` doesn't embed yet. */
  notEmbeddedSeries: ReadonlyArray<EmbeddableGames>
  /** The games that `source` doesn't embed yet, for a playlist that can have them on their own. */
  notEmbeddedGames: ReadonlyArray<EmbeddableGames>
  /** Whether the playlist has any games that could be embedded. */
  hasGames: boolean
  saving: boolean
  errorText?: string
  onSave: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  // Until an input is focused its selection is at the start, rather than at the end where one would
  // expect text to be added.
  const wasFocusedRef = useRef(false)

  const [anchor, anchorX, anchorY, refreshAnchorPos] = useRefAnchorPosition('left', 'bottom')
  const [menuOpen, openMenu, closeMenu] = usePopoverController({ refreshAnchorPos })

  const getSelection = () => {
    const input = inputRef.current
    return input && wasFocusedRef.current
      ? { start: input.selectionStart ?? 0, end: input.selectionEnd ?? 0 }
      : undefined
  }
  const changeAndSelect = (newSource: string, start: number, end: number) => {
    onChange(newSource)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(start, end)
    })
  }

  const onFormat = (kind: MarkdownFormatKind) => {
    const result = applyMarkdownFormat(kind, source, getSelection())
    changeAndSelect(result.content, result.selectionStart, result.selectionEnd)
  }
  const onInsert = (games: EmbeddableGames) => {
    closeMenu()
    const result = insertParagraph(source, getSelection()?.end ?? source.length, games.source)
    changeAndSelect(result.source, result.position, result.position)
  }

  const hasBothKinds = notEmbeddedSeries.length > 0 && notEmbeddedGames.length > 0
  const renderMenuItem = (games: EmbeddableGames) => (
    <MenuItem
      key={games.source}
      text={games.label}
      secondaryText={games.details}
      onClick={() => onInsert(games)}
    />
  )

  return (
    <Root>
      <MarkdownToolbar onFormat={onFormat} disabled={saving}>
        <TextButton
          ref={anchor}
          label={t('replays.sharedPlaylist.page.insertGames', 'Insert games')}
          iconStart={<MaterialIcon icon='add' />}
          disabled={saving || (!notEmbeddedSeries.length && !notEmbeddedGames.length)}
          onClick={openMenu}
          testName='insert-games-button'
        />
      </MarkdownToolbar>
      <Popover
        open={menuOpen}
        onDismiss={closeMenu}
        anchorX={anchorX ?? 0}
        anchorY={anchorY ?? 0}
        originX='left'
        originY='top'>
        <MenuList dense={true}>
          {hasBothKinds ? (
            <MenuSectionTitle>
              {t('replays.sharedPlaylist.page.seriesSection', 'Whole series')}
            </MenuSectionTitle>
          ) : null}
          {notEmbeddedSeries.map(renderMenuItem)}
          {hasBothKinds ? <Divider $dense={true} /> : null}
          {hasBothKinds ? (
            <MenuSectionTitle>
              {t('replays.sharedPlaylist.page.gamesSection', 'Single games')}
            </MenuSectionTitle>
          ) : null}
          {notEmbeddedGames.map(renderMenuItem)}
        </MenuList>
      </Popover>
      <TextField
        ref={inputRef}
        value={source}
        label={t('replays.sharedPlaylist.page.label', 'Page (Markdown)')}
        floatingLabel={true}
        multiline={true}
        rows={10}
        maxRows={24}
        allowErrors={false}
        disabled={saving}
        inputProps={{ tabIndex: 0, maxLength: MAX_PLAYLIST_PAGE_LENGTH }}
        onChange={event => onChange(event.target.value)}
        onFocus={() => {
          wasFocusedRef.current = true
        }}
        onKeyDown={event => {
          const kind = markdownFormatForKeyEvent(event)
          if (kind) {
            event.preventDefault()
            onFormat(kind)
          }
        }}
      />
      <Note>
        {hasGames
          ? t(
              'replays.sharedPlaylist.page.help',
              'Games show up where their link is on a line of its own. Leave the page empty to just show the list of games.',
            )
          : t(
              'replays.sharedPlaylist.page.noGamesHelp',
              'To insert games, first add their replays to this playlist from your library. Only replays that are on the ShieldBattery server can be inserted. What you’ve written is still here when you come back, as long as you don’t close the app.',
            )}
      </Note>
      {errorText !== undefined ? <ErrorText>{errorText}</ErrorText> : null}
      <Buttons>
        <TextButton
          label={t('common.actions.cancel', 'Cancel')}
          disabled={saving}
          onClick={onCancel}
        />
        <FilledButton
          label={t('common.actions.save', 'Save')}
          disabled={saving}
          onClick={onSave}
          testName='save-playlist-page-button'
        />
      </Buttons>
    </Root>
  )
}
