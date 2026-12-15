import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { ContainerLevel, containerStyles } from '../styles/colors'
import { bodyLarge } from '../styles/typography'

const Root = styled.div<{ $fullWidth: boolean }>`
  ${bodyLarge};
  ${containerStyles(ContainerLevel.Low)};
  width: ${props => (props.$fullWidth ? '100%' : '340px')};
  flex-shrink: 0;
  align-self: flex-start;
  position: ${props => (props.$fullWidth ? 'static' : 'sticky')};
  top: 24px;
  padding: 24px;
  border-radius: 8px;
  color: var(--theme-on-surface-variant);
`

/**
 * Says that a game of a best-of series wasn't played. It takes the place of the side panel with the
 * game's details, so that the list beside it stays the same size.
 */
export function GameNotPlayed({ fullWidth = false }: { fullWidth?: boolean }) {
  const { t } = useTranslation()
  return (
    <Root $fullWidth={fullWidth} data-testid='game-not-played'>
      {t(
        'replays.sharedPlaylist.gameNotPlayed',
        'There’s no replay of this game. The series was probably over already.',
      )}
    </Root>
  )
}
