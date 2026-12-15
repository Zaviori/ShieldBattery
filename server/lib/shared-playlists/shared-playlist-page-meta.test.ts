import { beforeEach, describe, expect, test, vi } from 'vitest'
import { makeLeagueId } from '../../../common/leagues/leagues'
import { encodePrettyId } from '../../../common/pretty-id'
import { asMockedFunction } from '../../../common/testing/mocks'
import { makeSbUserId } from '../../../common/users/sb-user-id'
import { PageMetadataContext } from '../page-metadata/types'
import { findUserById } from '../users/user-model'
import { findSharedPlaylist, SharedPlaylist } from './shared-playlist-models'
import { sharedPlaylistPageMetadata } from './shared-playlist-page-meta'

vi.mock('./shared-playlist-models', () => ({ findSharedPlaylist: vi.fn() }))
vi.mock('../users/user-model', () => ({ findUserById: vi.fn() }))

const findSharedPlaylistMock = asMockedFunction(findSharedPlaylist)
const findUserByIdMock = asMockedFunction(findUserById)

const CONTEXT: PageMetadataContext = {
  canonicalHost: 'https://shieldbattery.net',
  publicAssetsUrl: 'https://cdn.example.com/public/',
}

const UUID = '5eed0000-0000-0000-0000-000000000099'
const PRETTY_ID = encodePrettyId(UUID)

const CREATOR = { id: makeSbUserId(1), name: 'creator', created: 0 }
const PLAYLIST: SharedPlaylist = {
  id: UUID,
  name: 'PvT examples',
  createdBy: CREATOR.id,
  createdAt: new Date(1000),
  updatedAt: new Date(2000),
  isPublic: true,
  hideResults: false,
  hasSeries: false,
}

describe('shared-playlists/shared-playlist-page-meta', () => {
  beforeEach(() => {
    findSharedPlaylistMock.mockReset().mockResolvedValue(PLAYLIST)
    findUserByIdMock.mockReset().mockResolvedValue(CREATOR)
  })

  test('returns undefined for a missing or malformed id without querying the model', async () => {
    for (const id of [undefined, UUID, 'nonsense', `${PRETTY_ID}X`]) {
      expect(await sharedPlaylistPageMetadata({ id }, CONTEXT)).toBeUndefined()
    }
    expect(findSharedPlaylistMock).not.toHaveBeenCalled()
  })

  test("returns undefined for a playlist that doesn't exist", async () => {
    findSharedPlaylistMock.mockResolvedValue(undefined)
    expect(await sharedPlaylistPageMetadata({ id: PRETTY_ID }, CONTEXT)).toBeUndefined()
  })

  test("describes a user's playlist", async () => {
    expect(await sharedPlaylistPageMetadata({ id: PRETTY_ID }, CONTEXT)).toEqual({
      url: `https://shieldbattery.net/playlists/${PRETTY_ID}`,
      type: 'website',
      title: 'PvT examples',
      description: 'A playlist of StarCraft: Brood War replays, shared by creator.',
      image: 'https://shieldbattery.net/images/logo-and-text-1200x630.png',
    })
  })

  test("describes a league's playlist", async () => {
    findSharedPlaylistMock.mockResolvedValue({
      ...PLAYLIST,
      name: 'Sample Cup',
      createdBy: undefined,
      leagueId: makeLeagueId('22222222-2222-4222-8222-222222222222'),
    })

    const result = await sharedPlaylistPageMetadata({ id: PRETTY_ID }, CONTEXT)
    expect(result?.title).toBe('Sample Cup')
    expect(result?.description).toBe(
      'The StarCraft: Brood War replays of this ShieldBattery league.',
    )
    expect(findUserByIdMock).not.toHaveBeenCalled()
  })

  test('keeps search engines away from a playlist that is only reachable by its link', async () => {
    findSharedPlaylistMock.mockResolvedValue({ ...PLAYLIST, isPublic: false })
    const result = await sharedPlaylistPageMetadata({ id: PRETTY_ID }, CONTEXT)
    expect(result?.noindex).toBe(true)
  })

  test("doesn't mention the page, which can give away hidden results", async () => {
    findSharedPlaylistMock.mockResolvedValue({
      ...PLAYLIST,
      hideResults: true,
      page: 'alice wins the final 4-3',
    })
    const result = await sharedPlaylistPageMetadata({ id: PRETTY_ID }, CONTEXT)
    expect(JSON.stringify(result)).not.toContain('alice')
  })
})
