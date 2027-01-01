/**
 * The hive-tier mirror of the platform's capability reconcile contract. The frontdoor control plane (platform-admin)
 * runs the same shape for the capabilities it can reach directly (ingress, org identity); this console runs the
 * sibling loop for the capabilities whose backend is in-cluster (persistence, and tenant-realm identity later). The
 * contract is mirrored here rather than imported because platform-admin's copy is not a shared package — promote it
 * to a shared package only once a third consumer needs it.
 */

/** The capabilities reconciled at the hive tier (in the console), keyed for the loop and the status surface. */
export enum HiveCapabilityKind
{
    Persistence = 'persistence',
    Identity = 'identity',
}

/** What one reconcile pass did, as counts — the same four the frontdoor loop reports. */
export interface CapabilityReconciliation
{
    readonly Created: number
    readonly Updated: number
    readonly Deleted: number
    readonly Failed: number
}

/**
 * A capability's reconcile pass at the hive tier: drives the live in-cluster state toward the declared desired set,
 * idempotently. The driving loop (a later increment) runs registered reconcilers periodically, beside the console's
 * existing health monitor; it never rejects.
 */
export interface ICapabilityReconciler
{
    readonly Kind: HiveCapabilityKind
    Reconcile(): Promise<CapabilityReconciliation>
}
