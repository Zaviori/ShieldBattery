import { act, renderHook } from '@testing-library/react'
import { ReactNode } from 'react'
import { Provider as ReduxProvider } from 'react-redux'
import { beforeEach, describe, expect, test } from 'vitest'
import createStore from '../create-store'
import { useSpoilerFree, useSpoilerFreeOn } from './spoiler-free'

/** Renders a surface beside another one that just uses the user's own setting. */
function renderSurface(hiddenByDefault: boolean) {
  const store = createStore()
  return renderHook(
    () => {
      const [spoilerFree, setSpoilerFree] = useSpoilerFreeOn(hiddenByDefault)
      const [userSetting, setUserSetting] = useSpoilerFree()
      return { spoilerFree, setSpoilerFree, userSetting, setUserSetting }
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ReduxProvider store={store}>{children}</ReduxProvider>
      ),
    },
  )
}

describe('client/games/spoiler-free/useSpoilerFreeOn', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test("hides spoilers on a surface that asks for it, without changing the user's setting", () => {
    const { result } = renderSurface(true)
    expect(result.current).toMatchObject({ spoilerFree: true, userSetting: false })

    act(() => result.current.setUserSetting(true))
    act(() => result.current.setSpoilerFree(false))
    expect(result.current).toMatchObject({ spoilerFree: false, userSetting: true })
  })

  test("is the user's setting on other surfaces", () => {
    const { result } = renderSurface(false)
    expect(result.current).toMatchObject({ spoilerFree: false, userSetting: false })

    act(() => result.current.setSpoilerFree(true))
    expect(result.current).toMatchObject({ spoilerFree: true, userSetting: true })
  })
})
