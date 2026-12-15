import { describe, expect, test } from 'vitest'
import { encodePrettyId } from '../../common/pretty-id'
import { SERIES_LINK_HASH } from '../../common/shared-playlists'
import { getServerOrigin } from '../network/server-url'
import { insertParagraph, makeMarkdownLink, parsePlaylistPage } from './playlist-page-source'

const GAME_1 = '00000000-0000-4000-8000-000000000001'
const GAME_2 = '00000000-0000-4000-8000-000000000002'
const OTHER_GAME = '00000000-0000-4000-8000-000000000003'

function gameUrl(id: string): string {
  return `${getServerOrigin()}/games/${encodePrettyId(id)}`
}

/** Returns the parts of a page as markdown strings and `{ game }` or `{ series }` objects. */
function parse(...lines: string[]) {
  return parsePlaylistPage(lines.join('\n'), new Set([GAME_1, GAME_2])).map(p =>
    p.kind === 'game' ? toEmbedded(p) : p.source.trim(),
  )
}

function toEmbedded({ gameId, isSeries }: { gameId: string; isSeries: boolean }) {
  return isSeries ? { series: gameId } : { game: gameId }
}

describe('client/shared-playlists/playlist-page-source', () => {
  test('embeds games linked on a line of their own', () => {
    expect(
      parse(
        '# Finals',
        '',
        `[one vs two](${gameUrl(GAME_1)})`,
        'What a game!',
        gameUrl(GAME_2),
        '',
        `<${gameUrl(GAME_1)}>`,
      ),
    ).toEqual(['# Finals', { game: GAME_1 }, 'What a game!', { game: GAME_2 }, { game: GAME_1 }])
  })

  test('embeds series whose link is on a line of its own', () => {
    expect(
      parse(
        `[one vs two](${gameUrl(GAME_1)}/${SERIES_LINK_HASH})`,
        `See ${gameUrl(GAME_1)}${SERIES_LINK_HASH}`,
        gameUrl(GAME_2) + SERIES_LINK_HASH,
        `${gameUrl(GAME_2)}#something`,
      ),
    ).toEqual([
      { series: GAME_1 },
      `See ${gameUrl(GAME_1)}${SERIES_LINK_HASH}`,
      { series: GAME_2 },
      { game: GAME_2 },
    ])
  })

  test('leaves other links alone', () => {
    const lines = [
      `See [this game](${gameUrl(GAME_1)}) first`,
      `- ${gameUrl(GAME_1)}`,
      gameUrl(OTHER_GAME),
      `https://example.com/games/${encodePrettyId(GAME_1)}`,
    ]

    expect(parse(...lines)).toEqual([lines.join('\n')])
  })

  test('leaves code blocks alone', () => {
    const code = ['````', '```', gameUrl(GAME_1), '````'].join('\n')

    expect(parse(code, gameUrl(GAME_2))).toEqual([code, { game: GAME_2 }])
  })

  test('recognizes links whose text has special characters', () => {
    const link = makeMarkdownLink('[SB]_one\\ vs *two*', gameUrl(GAME_1))

    expect(link).toContain('[\\[SB\\]\\_one\\\\ vs \\*two\\*]')
    expect(parse(link)).toEqual([{ game: GAME_1 }])
  })

  test('inserts a paragraph after the current line', () => {
    expect(insertParagraph('', 0, 'new')).toEqual({ source: 'new\n', position: 3 })
    expect(insertParagraph('one\ntwo', 1, 'new')).toEqual({
      source: 'one\n\nnew\n\ntwo',
      position: 8,
    })
    expect(insertParagraph('one\n\n', 5, 'new')).toEqual({ source: 'one\n\nnew\n', position: 8 })
  })
})
