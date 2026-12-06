import { ProblemMapper } from '@pragmatic-tech-ai/pragmatic-app-host'
import { TokenVerifierUnavailableError } from '@pragmatic-tech-ai/pragmatic-identity-source-oidc'
import { RecordUnstorableError } from './record-map.js'

/**
 * The tenant admin console's domain error -> HTTP status table for the host's ProblemMapper. The tenant API maps its own
 * domain errors to fixed bodies inside its handlers (the engine's text never reaches the wire); what escapes them is a
 * record the store refused (400), a service token presented while the console tenant's realm cannot be reached (503:
 * TenantServiceBearer could not decide, which is never a sign-out), or a failure answered as the masked 500, whose detail
 * only reaches the log.
 */
export class TenantConsoleProblems extends ProblemMapper
{
    private static readonly CodeBadRequest = 400
    private static readonly CodeUnavailable = 503
    private static readonly LogPrefix = '[tenant-console] request failed:'

    public constructor(logError: (...items: unknown[]) => void = console.error)
    {
        super(err => logError(TenantConsoleProblems.LogPrefix, err))
        this.Register(RecordUnstorableError, TenantConsoleProblems.CodeBadRequest)
        this.Register(TokenVerifierUnavailableError, TenantConsoleProblems.CodeUnavailable)
    }
}
