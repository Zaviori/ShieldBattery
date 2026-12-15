import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { SbChannelId } from '../../common/chat'
import { channelMessageFromUrl } from '../chat/channel-url'
import { ConnectedChannelName } from '../chat/connected-channel-name'
import { isShieldBatteryUrl } from '../navigation/external-link'
import { useOpenWhisperMessageLink } from '../whispers/open-whisper-message-link'
import { whisperMessageFromUrl } from '../whispers/whisper-url'
import { ChipIcon, ChipLink } from './link-chip'

/** What a message link chip points at: a message in a chat channel, or in a whisper conversation. */
export type MessageLinkTarget =
  | { kind: 'channel'; channelId: SbChannelId; messageId: string }
  | { kind: 'whisper'; messageId: string }

/**
 * Returns the message a chat message link points at, or undefined if `href` isn't one: an external
 * URL, or a ShieldBattery URL for something other than a channel or whisper message link.
 */
export function messageLinkFromHref(href: string): MessageLinkTarget | undefined {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return undefined
  }

  if (!isShieldBatteryUrl(url)) {
    return undefined
  }

  const channelMessage = channelMessageFromUrl(url)
  if (channelMessage) {
    return {
      kind: 'channel',
      channelId: channelMessage.channelId,
      messageId: channelMessage.messageId,
    }
  }

  const whisperMessage = whisperMessageFromUrl(url)
  if (whisperMessage) {
    return { kind: 'whisper', messageId: whisperMessage.messageId }
  }

  return undefined
}

// The only shrinkable chip child: an over-long channel name ellipsizes instead of pushing the chip
// wider than the available line.
const ChannelName = styled(ConnectedChannelName)`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const Separator = styled.span`
  flex-shrink: 0;
`

const Label = styled.span`
  flex-shrink: 0;
`

/**
 * Renders a chat message link (minted by "Copy message link" in a channel or whisper, see
 * `chat/channel-menu-items.tsx` and `whispers/whisper-menu-items.tsx`) as an in-app chip -- an
 * icon, what it points at, and "message" -- rather than the raw URL. The URL is intentionally not
 * shown as text -- it still lives on the rendered anchor's `href`, so "Copy link" in the message
 * context menu (which reads the clicked element's closest anchor's `href`) and ctrl/shift-click to
 * open in a new window both still work on it.
 *
 * A whisper target renders under a generic "Whisper" label rather than either participant's name:
 * this chip is shown to everyone reading the channel the link was pasted into, most of whom aren't
 * a party to the whisper it points at, and naming a participant would tell them who's whispering
 * with whom even though they can't open the link themselves.
 *
 * A plain click on a whisper chip resolves the link before navigating, rather than following the
 * anchor to the `/whispers/m/<id>` redirect page: a link the viewer can't open this way leaves them
 * where they were with a snackbar, instead of bouncing them through a page that redirects home. A
 * resolve still in flight when the chip goes away is abandoned, so it can never navigate a viewer
 * who has since moved on, and a second click supersedes the first.
 */
export function MessageLinkChip({ href, target }: { href: string; target: MessageLinkTarget }) {
  const { t } = useTranslation()
  const openWhisperMessageLink = useOpenWhisperMessageLink()
  const resolveControllerRef = useRef<AbortController | undefined>(undefined)

  useEffect(() => {
    return () => {
      resolveControllerRef.current?.abort()
      resolveControllerRef.current = undefined
    }
  }, [])

  const onWhisperClick = () => {
    resolveControllerRef.current?.abort()
    const controller = new AbortController()
    resolveControllerRef.current = controller
    openWhisperMessageLink(target.messageId, { signal: controller.signal })
  }

  return (
    <ChipLink href={href} navigate={target.kind === 'whisper' ? onWhisperClick : undefined}>
      <ChipIcon icon='chat' size={16} />
      {target.kind === 'channel' ? (
        <ChannelName channelId={target.channelId} interactive={false} />
      ) : (
        <Label>{t('chat.messageLink.whisper', 'Whisper')}</Label>
      )}
      <Separator>›</Separator>
      <Label>{t('chat.messageLink.label', 'message')}</Label>
    </ChipLink>
  )
}
