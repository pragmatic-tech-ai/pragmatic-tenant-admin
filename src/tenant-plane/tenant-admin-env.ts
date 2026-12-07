/** The environment contract of the standalone tenant-admin process, shared by the process (reads) and the manifest builder (writes). */
export class TenantAdminEnv
{
    public static readonly DataRoot = 'PRAGMATIC_TENANT_ADMIN_DATA_ROOT'
    /** Path of the secret file holding the console's Postgres URL (never an inline value; required). */
    public static readonly DatabaseUrlFile = 'PRAGMATIC_TENANT_ADMIN_DATABASE_URL_FILE'
    /** The tenant portal bundle folder; default the shipped admin/tenant-portal/dist. */
    public static readonly PortalDir = 'PRAGMATIC_TENANT_ADMIN_PORTAL_DIR'
    public static readonly Port = 'PRAGMATIC_TENANT_ADMIN_PORT'
    public static readonly Bind = 'PRAGMATIC_TENANT_ADMIN_BIND'
    public static readonly BaseDomain = 'PRAGMATIC_TENANT_ADMIN_BASE_DOMAIN'
    public static readonly Scheme = 'PRAGMATIC_TENANT_ADMIN_EXTERNAL_SCHEME'
    /** Optional externally visible port of the tenant origin (proxy-less local runs); omitted or the scheme default -> no port. */
    public static readonly ExternalPort = 'PRAGMATIC_TENANT_ADMIN_EXTERNAL_PORT'
    public static readonly SecureCookie = 'PRAGMATIC_TENANT_ADMIN_SECURE_COOKIE'
    /** Whether the TENANT listener sits behind a trusted proxy (x-forwarded-for is then the user's address); default off. */
    public static readonly TrustedProxy = 'PRAGMATIC_TENANT_ADMIN_TRUSTED_PROXY'
    /** Whether /desktop/console names the realm's desktop sign-in (`on` / `off`; E spec S4). The in-hive console defaults
     *  on; the platform's co-hosted tenant plane defaults off (TenantPlaneComposer.DesktopRealmSignInOf). */
    public static readonly DesktopRealmSignIn = 'PRAGMATIC_TENANT_ADMIN_DESKTOP_REALM_SIGN_IN'
    public static readonly SecretTtl = 'PRAGMATIC_TENANT_ADMIN_SECRET_TTL_HOURS'
    public static readonly HealthProbeMs = 'PRAGMATIC_TENANT_ADMIN_HEALTH_PROBE_MS'
    public static readonly HealthProbeTimeoutMs = 'PRAGMATIC_TENANT_ADMIN_HEALTH_PROBE_TIMEOUT_MS'
    /** Base URL of the platform agent channel; when set the process uses the HTTP rollout client. */
    public static readonly RolloutUrl = 'PRAGMATIC_TENANT_ADMIN_ROLLOUT_URL'
    /** Per-hive bearer for the agent channel (delivered by Secret reference; never logged). */
    public static readonly RolloutToken = 'PRAGMATIC_TENANT_ADMIN_ROLLOUT_TOKEN'
    /** Path of a file holding the agent-audience bearer (a projected service-account token that rotates); read afresh on every send, and preferred over RolloutToken when both are set. */
    public static readonly RolloutTokenFile = 'PRAGMATIC_TENANT_ADMIN_ROLLOUT_TOKEN_FILE'
    /** The hive the rollout client is bound to. */
    public static readonly RolloutHiveId = 'PRAGMATIC_TENANT_ADMIN_ROLLOUT_HIVE_ID'
    /** Browser-facing IdP origin (issuer); its presence selects the injected, connection-only IdP service. */
    public static readonly IdpBrowserBaseUrl = 'PRAGMATIC_IDP_BROWSER_BASE_URL'
    /** In-cluster (Service DNS) IdP origin for token / jwks / admin calls. */
    public static readonly IdpBaseUrl = 'PRAGMATIC_IDP_BASE_URL'
    /** Path of the Secret-mounted IdP CA certificate. */
    public static readonly IdpCaFile = 'PRAGMATIC_IDP_CA_FILE'
    /** Path of the Secret-mounted IdP admin-token file (never an inline value). */
    public static readonly IdpAdminTokenFile = 'PRAGMATIC_IDP_ADMIN_TOKEN_FILE'
    /** Ingress TLS choice for the environment and IdP Ingresses this process renders (see IngressTlsPolicy). */
    public static readonly IngressTlsSource = 'PRAGMATIC_TENANT_ADMIN_INGRESS_TLS_SOURCE'
    public static readonly IngressTlsSecret = 'PRAGMATIC_TENANT_ADMIN_INGRESS_TLS_SECRET'
    public static readonly IngressTlsIssuer = 'PRAGMATIC_TENANT_ADMIN_INGRESS_TLS_ISSUER'
    /** Browser host the console is served on through its Ingress (console-<tenant>.<baseDomain>). */
    public static readonly ConsoleHost = 'PRAGMATIC_TENANT_ADMIN_CONSOLE_HOST'
    /** Path of the Secret-mounted account-email fingerprint key file (never an inline value). */
    public static readonly FingerprintKeyFile = 'PRAGMATIC_TENANT_ADMIN_FINGERPRINT_KEY_FILE'
    /** The console's own Deployment (in pragmatic-system), so a start its own configuration refuses can put back what ran before. */
    public static readonly Deployment = 'PRAGMATIC_TENANT_ADMIN_DEPLOYMENT'
    // The approval email group (agentic identities Lane F): tenant-configured, optional as a group (TenantAdminApprovalMail).
    /** The SMTP relay's host. */
    public static readonly SmtpHost = 'PRAGMATIC_TENANT_ADMIN_SMTP_HOST'
    /** The SMTP relay's port. */
    public static readonly SmtpPort = 'PRAGMATIC_TENANT_ADMIN_SMTP_PORT'
    /** `implicit` (TLS from the first byte) or `starttls`; plaintext is not offered. */
    public static readonly SmtpTls = 'PRAGMATIC_TENANT_ADMIN_SMTP_TLS'
    /** The SMTP AUTH user. */
    public static readonly SmtpUser = 'PRAGMATIC_TENANT_ADMIN_SMTP_USER'
    /** Path of the secret file holding the SMTP password (never an inline value). */
    public static readonly SmtpPasswordFile = 'PRAGMATIC_TENANT_ADMIN_SMTP_PASSWORD_FILE'
    /** The from address (`noreply@x` or `Name <noreply@x>`). */
    public static readonly SmtpFrom = 'PRAGMATIC_TENANT_ADMIN_SMTP_FROM'
    /** Optional path of a PEM file of the CA that signs a private relay's certificate. */
    public static readonly SmtpCaFile = 'PRAGMATIC_TENANT_ADMIN_SMTP_CA_FILE'
    /** The approval email recipients: an explicit address list, comma or whitespace separated. */
    public static readonly ApprovalNotifyTo = 'PRAGMATIC_TENANT_ADMIN_APPROVAL_NOTIFY_TO'
}
