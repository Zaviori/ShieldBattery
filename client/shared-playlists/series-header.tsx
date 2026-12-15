import styled from 'styled-components'
import { titleMedium } from '../styles/typography'

/** What goes above the games of a best-of series: its players, and what can be done with it. */
export const SeriesHeader = styled.div`
  min-height: 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
`

export const SeriesPlayers = styled.div`
  ${titleMedium};
  min-width: 0;
  overflow-wrap: anywhere;
`

export const SeriesActions = styled.div`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
`
