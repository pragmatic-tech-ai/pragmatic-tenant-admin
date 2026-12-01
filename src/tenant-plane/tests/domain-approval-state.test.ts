import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DomainApprovalState } from '../domain-verification-record.js'

/**
 * Pins DomainApprovalState's wire string values. They travel on the signed console-advert round-trip and are mirrored by
 * DomainVerificationState in pragmatic-hive-protocol; this package does not depend on that one, so each side pins its own copy
 * and a drift here (or there) breaks its pin. Keep this map identical to the protocol's DomainVerificationState pin.
 */
class StatePins
{
    public static readonly Wire: Record<string, string> = {
        Approved: 'approved',
        Verified: 'verified',
        VerifiedContested: 'verified-contested',
        Revoked: 'revoked',
        Pending: 'pending',
    }
}

describe('DomainApprovalState', () =>
{
    it('pins the wire string values mirrored by the protocol\'s DomainVerificationState', () =>
    {
        assert.deepEqual({ ...DomainApprovalState }, StatePins.Wire)
    })
})
