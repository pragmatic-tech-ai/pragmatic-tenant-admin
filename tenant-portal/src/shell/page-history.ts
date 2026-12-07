// The browser page's address bar: a seam so the boot drops a consumed approval deep link (`?approval=<id>`) without a
// navigation, and a test records it instead.
export interface IPageHistory
{
    // Replaces the page's address with `path` (same document, no navigation, no new history entry).
    ReplacePath(path: string): void
}

// The browser's history (`history.replaceState`); outside a browser there is none and nothing happens.
export class BrowserPageHistory implements IPageHistory
{
    private static readonly NoTitle = ''

    public ReplacePath(path: string): void
    {
        (globalThis as { history?: History }).history?.replaceState(null, BrowserPageHistory.NoTitle, path)
    }
}
