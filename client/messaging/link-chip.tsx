import styled from 'styled-components'
import { MaterialIcon } from '../icons/material/material-icon'
import { ExternalLink } from '../navigation/external-link'

// Message rows render inside a fixed 20px line box (see `TimestampMessageLayout` in
// `client/messaging/message-layout.tsx`), so the chip is exactly that tall and top-aligned to sit
// inside the line without growing it. `inline-flex` makes it an atomic inline that wraps as one
// unit rather than splitting across lines; `max-width: 100%` combined with the ellipsized name
// inside it keeps an over-long name from overflowing the message list horizontally instead of
// wrapping. The link color itself comes from the global `a:link`/`a:hover` rules (see
// `client/styles/global.ts`), so the chip still reads as a link -- only their underline needs
// overriding, since this chip conveys its link-ness through its background instead.
//
// The message container's hanging indent (72px of padding pulled back with a negative
// `text-indent`) is meant for the message text only; `text-indent` inherits, and on the chip's
// flex items it would subtract from each item's intrinsic width and collapse them to nothing, so
// the chip resets it.

/** A link in a message that shows what it points at instead of its URL. */
export const ChipLink = styled(ExternalLink)`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  height: 20px;
  padding: 0 6px 0 4px;
  vertical-align: top;
  text-indent: 0;

  border-radius: 4px;
  background-color: var(--theme-container-high);
  text-decoration: none;

  &:hover {
    background-color: var(--theme-container-highest);
    text-decoration: none;
  }
`

export const ChipIcon = styled(MaterialIcon)`
  flex-shrink: 0;
`
