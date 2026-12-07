import { ServiceKey } from '@pragmatic-tech-ai/mural/runtime'
import type { IDisposable } from '@pragmatic-tech-ai/todl-runtime'

// Whether the browser page is visible (its tab in front), and when that changes. A seam so view-model tests flip it by
// hand; something that polls for the whole page (the header's badge) stops while the page is hidden.
export interface IPageVisibility
{
    readonly IsVisible: boolean
    OnChange(listener: () => void): IDisposable
}

// Where a service finds the page visibility: registered at the app root only to replace the document's (tests); absent
// means the browser document's.
export class PageVisibilityService
{
    public static readonly Key = new ServiceKey<IPageVisibility>('PageVisibility')

    private constructor()
    {
    }
}

// The browser document's visibility (`document.visibilityState`, `visibilitychange`). Without a document (outside a
// browser) the page counts as always visible and never changes.
export class DocumentPageVisibility implements IPageVisibility
{
    private static readonly ChangeEvent = 'visibilitychange'
    private static readonly Hidden = 'hidden'

    public get IsVisible(): boolean
    {
        const document = DocumentPageVisibility.Document
        return document === undefined || document.visibilityState !== DocumentPageVisibility.Hidden
    }

    public OnChange(listener: () => void): IDisposable
    {
        const document = DocumentPageVisibility.Document
        if (document === undefined)
        {
            return { dispose: () => undefined }
        }
        document.addEventListener(DocumentPageVisibility.ChangeEvent, listener)
        return { dispose: () => document.removeEventListener(DocumentPageVisibility.ChangeEvent, listener) }
    }

    private static get Document(): Document | undefined
    {
        return (globalThis as { document?: Document }).document
    }
}
