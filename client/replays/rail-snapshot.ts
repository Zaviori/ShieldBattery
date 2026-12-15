import {
  ReplayBackfillProgress,
  ReplayLibraryStatus,
  ReplayPlaylist,
} from '../../common/replays-library'

export interface RailSnapshot {
  status: ReplayLibraryStatus | undefined
  backfill: ReplayBackfillProgress | undefined
  playlists: ReadonlyArray<ReplayPlaylist>
}

// The rail's data (index counts, backfill progress, playlists) is library-wide, but it's fetched by
// whichever page shows the rail, and those remount on navigation. Seeding each mount from the
// previous page's latest values keeps the rail stable across that -- without it, the rail would
// blank (counts at zero, playlist rows gone) until the mount-time fetches answer. The fetches still
// run and replace the seed.
let railSnapshot: RailSnapshot = { status: undefined, backfill: undefined, playlists: [] }

export function getRailSnapshot(): RailSnapshot {
  return railSnapshot
}

export function setRailSnapshot(snapshot: RailSnapshot): void {
  railSnapshot = snapshot
}
