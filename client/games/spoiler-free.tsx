import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MaterialIcon } from '../icons/material/material-icon'
import { FilterChip } from '../material/filter-chip'
import { useUserLocalStorageValue } from '../react/state-hooks'
import { SPOILER_FREE_KEY } from './spoiler-free-setting'

/**
 * Whether the current user wants spoilers hidden, remembered per-user on this device. When on,
 * surfaces that show how a game went (match results, rating changes, game length) hide that
 * information.
 */
export function useSpoilerFree(): [spoilerFree: boolean, setSpoilerFree: (v: boolean) => void] {
  return useUserLocalStorageValue(SPOILER_FREE_KEY, false)
}

/**
 * Whether to hide spoilers on a surface that may ask for that itself. If it does, spoilers are
 * hidden until the user chooses to see them there, which leaves their own setting as it is.
 * Otherwise this is the same as `useSpoilerFree`.
 */
export function useSpoilerFreeOn(
  hiddenByDefault: boolean,
): [spoilerFree: boolean, setSpoilerFree: (v: boolean) => void] {
  const userSetting = useSpoilerFree()
  const surfaceSetting = useState(true)
  return hiddenByDefault ? surfaceSetting : userSetting
}

/** Toggle chip for the spoiler-free setting, shared by every surface that offers the control. */
export function SpoilerFreeChip({
  spoilerFree,
  setSpoilerFree,
}: {
  spoilerFree: boolean
  setSpoilerFree: (v: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <FilterChip
      label={t('game.filters.spoilerFree', 'Spoiler-free')}
      icon={<MaterialIcon icon='visibility_off' size={18} />}
      selected={spoilerFree}
      onClick={() => setSpoilerFree(!spoilerFree)}
    />
  )
}
