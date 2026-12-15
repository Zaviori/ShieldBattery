import { afterEach, describe, expect, test } from 'vitest'
import { encodePrettyId } from '../../common/pretty-id'
import { getEditPlaylistPageHref, getSharedPlaylistHref } from './shared-playlist-urls'

const ID = '11111111-1111-4111-8111-111111111111'
const PRETTY_ID = encodePrettyId(ID)

describe('client/shared-playlists/shared-playlist-urls', () => {
  afterEach(() => {
    ;(global as any).IS_ELECTRON = true
  })

  test('opens playlists beside the replay library in the app', () => {
    expect(getSharedPlaylistHref(ID)).toBe(`/replays/browse/${PRETTY_ID}`)
    expect(getEditPlaylistPageHref(ID)).toBe(`/replays/browse/${PRETTY_ID}?edit=1`)
  })

  test('opens playlists on a page of their own on the web, which has no library', () => {
    ;(global as any).IS_ELECTRON = false
    expect(getSharedPlaylistHref(ID)).toBe(`/playlists/${PRETTY_ID}`)
    expect(getEditPlaylistPageHref(ID)).toBe(`/playlists/${PRETTY_ID}?edit=1`)
  })
})
