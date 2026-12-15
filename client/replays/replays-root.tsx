import { lazy, useLayoutEffect } from 'react'
import { useLocation, useRoute } from 'wouter'
import { OnlyInAppPage } from '../download/only-in-app'
import { replace } from '../navigation/routing'
import { BROWSE_PLAYLISTS_PATH, encodeViewPathname, parseViewPathname } from './replay-library-urls'

const LoadableReplayLibrary = lazy(async () => ({
  default: (await import('./replay-library')).ReplayLibrary,
}))

const LoadableBrowsePlaylists = lazy(async () => ({
  default: (await import('./browse-playlists-page')).BrowsePlaylistsPage,
}))
const LoadablePublicPlaylists = lazy(async () => ({
  default: (await import('../shared-playlists/public-playlists-page')).PublicPlaylistsPage,
}))

export function ReplaysRoot() {
  const [pathname] = useLocation()
  const normalizedPathname = pathname.replace(/\/+$/, '')
  const [isBrowsing, browseParams] = useRoute(`${BROWSE_PLAYLISTS_PATH}/:playlistId?`)

  if (IS_ELECTRON && isBrowsing) {
    return <LoadableBrowsePlaylists openPlaylistId={browseParams.playlistId} />
  }
  // The library only exists in the app, so browsing is what the web has to show for `/replays`.
  if (!IS_ELECTRON && (isBrowsing || normalizedPathname === '/replays')) {
    return <LoadablePublicPlaylists />
  }
  return <ReplayLibraryRoot />
}

function ReplayLibraryRoot() {
  const [pathname] = useLocation()
  const view = parseViewPathname(pathname)
  const canonicalPathname = encodeViewPathname(view)

  useLayoutEffect(() => {
    // Malformed subpaths parse as a coarser view than they spell, so the URL is corrected in place
    // to the canonical pathname of what's actually rendered. A bare trailing slash is tolerated
    // as-is: the strip-compare makes `/replays/` equal to its canonical form, so e.g. the app-bar
    // link's trailing-slash URL isn't churned.
    if (pathname.replace(/\/+$/, '') !== canonicalPathname) {
      replace(canonicalPathname + window.location.search)
    }
  }, [pathname, canonicalPathname])

  return IS_ELECTRON ? (
    // Each view is its own place: a view change pushes a different pathname, which mints a new
    // history entry and visit key (see `history-entry-key.ts`), and this key remounts the library
    // with it, so all of its once-per-mount per-visit state (restored entry window, scroll
    // snapshot, focused row) saves for the outgoing visit in unmount cleanups and starts fresh for
    // the new one. Filter/sort changes replace the URL under the same pathname and visit, so they
    // keep the instance.
    <LoadableReplayLibrary key={canonicalPathname} view={view} />
  ) : (
    <OnlyInAppPage />
  )
}
