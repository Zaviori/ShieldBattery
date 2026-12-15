import { SERIES_LINK_HASH } from '../../common/shared-playlists'
import { gameFromMessageLink } from '../games/game-link-card'

/** A part of a playlist's page: either markdown, or the place of an embedded game or series. */
export type PlaylistPagePart =
  | { kind: 'markdown'; source: string }
  | {
      kind: 'game'
      gameId: string
      /** Whether the whole series that the game is in is embedded. */
      isSeries: boolean
    }

const CODE_FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})/
/** A line with nothing but a link, written as `[text](url)`, `<url>`, or `url`. */
const LINK_LINE_PATTERN =
  /^ {0,3}(?:\[(?:\\.|[^\]\\])*\]\(\s*(\S+?)\s*\)|<(\S+)>|(https?:\/\/\S+))\s*$/

/**
 * Splits the source of a playlist's page into markdown and the games embedded between it. A game is
 * embedded by putting a link to it on a line of its own, and a series by doing so with a link to one
 * of its games that ends with `SERIES_LINK_HASH`. Links to games that aren't in `gameIds` stay part
 * of the markdown.
 */
export function parsePlaylistPage(
  source: string,
  gameIds: ReadonlySet<string>,
): PlaylistPagePart[] {
  const parts: PlaylistPagePart[] = []
  let markdownLines: string[] = []
  const finishMarkdown = () => {
    const markdown = markdownLines.join('\n')
    if (markdown.trim()) {
      parts.push({ kind: 'markdown', source: markdown })
    }
    markdownLines = []
  }

  let openFence: string | undefined
  for (const line of source.split(/\r?\n/)) {
    const fence = line.match(CODE_FENCE_PATTERN)?.[1]
    if (openFence !== undefined) {
      if (fence?.startsWith(openFence)) {
        openFence = undefined
      }
    } else if (fence !== undefined) {
      openFence = fence
    } else {
      const url = getLinkUrl(line)
      const gameId = url !== undefined ? gameFromMessageLink(url)?.gameId : undefined
      if (gameId !== undefined && gameIds.has(gameId)) {
        finishMarkdown()
        parts.push({ kind: 'game', gameId, isSeries: url!.endsWith(SERIES_LINK_HASH) })
        continue
      }
    }
    markdownLines.push(line)
  }
  finishMarkdown()
  return parts
}

/** Returns the URL of the link that a line consists of, or `undefined` if there's more or no link. */
function getLinkUrl(line: string): string | undefined {
  const match = line.match(LINK_LINE_PATTERN)
  return match?.[1] ?? match?.[2] ?? match?.[3]
}

/** Returns a markdown link, whose text can have characters that mean something in markdown. */
export function makeMarkdownLink(text: string, url: string): string {
  return `[${text.replace(/[\\`*_[\]<>&]/g, '\\$&')}](${url})`
}

/**
 * Puts `line` in `source` after the line that `position` is on, as a paragraph of its own. Returns
 * the new source, and the position right after the inserted line.
 */
export function insertParagraph(
  source: string,
  position: number,
  line: string,
): { source: string; position: number } {
  const nextNewline = source.indexOf('\n', position)
  const lineEnd = nextNewline === -1 ? source.length : nextNewline
  const before = source.slice(0, lineEnd).trimEnd()
  const after = source.slice(lineEnd).trimStart()

  const start = before ? `${before}\n\n${line}` : line
  return { source: after ? `${start}\n\n${after}` : `${start}\n`, position: start.length }
}
