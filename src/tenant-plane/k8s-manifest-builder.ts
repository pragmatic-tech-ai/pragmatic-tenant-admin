import { createHash } from 'node:crypto'
import { ComponentTermination } from '@pragmatic-tech-ai/pragmatic-configuration'
import { ReleaseApp, UiArtifact } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import { ComponentConfigurationMounts, WorkloadRoll } from './component-configuration-mounts.js'
import { EnvConventions } from './seed/env-conventions.js'
import { EnvironmentHiveDatabase, type EnvironmentWorkload, type WorkloadAppDeployment, type WorkloadDatabase } from './environment-workload.js'
import { EnvServerSeedSource } from './env-server-seed.js'
import { HiveLabels } from './hive-labels.js'
import { EnvironmentRealmSecrets } from './environment-realm-secrets.js'
import { InClusterRegistry } from './in-cluster-registry.js'
import { IdpWorkloadNames } from './idp-workload-driver.js'
import { InvalidRecordIdError } from './platform-records.js'
import { KindClusterName } from './kind-cluster-name.js'
import { IngressTlsPolicy, type IngressTls } from './ingress-tls.js'

export type K8sObject = Record<string, unknown>

/** Renders an EnvironmentWorkload as a kubectl-appliable v1 List. Secrets are referenced by name only. */
export class K8sManifestBuilder
{
    // k8s external-contract keys and values.
    private static readonly ApiVersionKey = 'apiVersion'
    private static readonly KindKey = 'kind'
    private static readonly MetadataKey = 'metadata'
    private static readonly SpecKey = 'spec'
    private static readonly LabelsKey = 'labels'
    private static readonly NameKey = 'name'
    private static readonly NamespaceKey = 'namespace'
    private static readonly ItemsKey = 'items'
    private static readonly ReplicasKey = 'replicas'
    private static readonly SelectorKey = 'selector'
    private static readonly MatchLabelsKey = 'matchLabels'
    private static readonly TemplateKey = 'template'
    private static readonly ContainersKey = 'containers'
    private static readonly ImageKey = 'image'
    private static readonly ImagePullPolicyKey = 'imagePullPolicy'
    private static readonly PortsKey = 'ports'
    private static readonly ContainerPortKey = 'containerPort'
    private static readonly PortKey = 'port'
    private static readonly TargetPortKey = 'targetPort'
    private static readonly EnvKey = 'env'
    private static readonly ValueKey = 'value'
    private static readonly ValueFromKey = 'valueFrom'
    private static readonly SecretKeyRefKey = 'secretKeyRef'
    private static readonly KeyKey = 'key'
    private static readonly ReadinessProbeKey = 'readinessProbe'
    private static readonly TerminationGracePeriodKey = 'terminationGracePeriodSeconds'
    private static readonly HttpGetKey = 'httpGet'
    private static readonly PathKey = 'path'
    private static readonly TypeKey = 'type'
    private static readonly ClusterIpKey = 'clusterIP'
    private static readonly ServiceNameKey = 'serviceName'
    private static readonly VolumeMountsKey = 'volumeMounts'
    private static readonly MountPathKey = 'mountPath'
    private static readonly VolumeClaimTemplatesKey = 'volumeClaimTemplates'
    private static readonly AccessModesKey = 'accessModes'
    private static readonly ResourcesKey = 'resources'
    private static readonly RequestsKey = 'requests'
    private static readonly StorageKey = 'storage'
    private static readonly ServiceAccountNameKey = 'serviceAccountName'
    private static readonly CommandKey = 'command'
    private static readonly RulesKey = 'rules'
    private static readonly ApiGroupsKey = 'apiGroups'
    private static readonly VerbsKey = 'verbs'
    private static readonly ResourceNamesKey = 'resourceNames'
    private static readonly ApiVersionCore = 'v1'
    private static readonly ApiVersionApps = 'apps/v1'
    private static readonly ListKind = 'List'
    private static readonly NamespaceKind = 'Namespace'
    private static readonly DeploymentKind = 'Deployment'
    private static readonly ServiceKind = 'Service'
    private static readonly StatefulSetKind = 'StatefulSet'
    private static readonly RbacApiGroup = 'rbac.authorization.k8s.io'
    private static readonly ServiceAccountKind = 'ServiceAccount'
    private static readonly ClusterRoleKind = 'ClusterRole'
    private static readonly DeploymentsResource = 'deployments'
    private static readonly IfNotPresent = 'IfNotPresent'
    private static readonly ClusterIpType = 'ClusterIP'
    private static readonly HeadlessClusterIp = 'None'
    private static readonly ReadWriteOnce = 'ReadWriteOnce'

    // Pragmatic conventions.
    private static readonly EnvironmentLabel = 'pragmatic/environment'
    private static readonly HiveLabel = HiveLabels.Label
    private static readonly AppLabel = 'pragmatic/app'
    /** Every environment namespace starts with this; the console's guard fences its writes to it. */
    public static readonly EnvNamespacePrefix = 'pragmatic-env-'
    private static readonly ServerSuffix = 'server'
    private static readonly DatabaseSuffix = 'postgres'
    private static readonly PostgresPort = 5432
    private static readonly PostgresDataPath = '/var/lib/postgresql/data'
    private static readonly PostgresUserVar = 'POSTGRES_USER'
    private static readonly PostgresDbVar = 'POSTGRES_DB'
    private static readonly PostgresPasswordVar = 'POSTGRES_PASSWORD'
    private static readonly PasswordSecretKey = 'password'
    private static readonly Rfc1123Name = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/
    /** A label value's (and an RFC 1123 label's) maximum length. */
    private static readonly LabelValueMax = 63
    private static readonly NonNameChars = /[^a-z0-9]+/g
    private static readonly EdgeDashes = /^-+|-+$/g
    private static readonly NameDash = '-'
    private static readonly Empty = ''
    private static readonly NameFallback = 'secret'
    private static readonly NameBaseMax = 200
    private static readonly NameHashAlgorithm = 'sha256'
    private static readonly NameHashEncoding = 'hex'
    private static readonly NameHashLength = 10
    private static readonly DataVolumeName = 'data'
    private static readonly DataVolumeSize = '1Gi'
    private static readonly SingleReplica = 1

    // In-cluster registry conventions.
    private static readonly NodePortKey = 'nodePort'
    private static readonly NodePortType = 'NodePort'
    private static readonly RegistryDataPath = '/var/lib/registry'
    private static readonly RegistryDataVolume = 'registry-data'

    // Pull-agent conventions.
    private static readonly AgentSuffix = 'agent'
    public static readonly AgentTokenSecretKey = 'token'
    private static readonly AgentTokenMount = '/run/secrets/pragmatic-agent-token'
    private static readonly AgentTokenFile = `${K8sManifestBuilder.AgentTokenMount}/${K8sManifestBuilder.AgentTokenSecretKey}`
    /** Namespace hosting the per-hive agent's ServiceAccount + Deployment (cluster-scoped RBAC has none). The Namespace object itself is emitted by RenderHiveAgent. */
    public static readonly SystemNamespace = 'pragmatic-system'
    private static readonly HiveAgentNamespace = K8sManifestBuilder.SystemNamespace
    private static readonly HiveAgentPrefix = 'pragmatic-hive-'
    /**
     * The longest hive id every id-derived name and label still fits: the agent name (pragmatic-hive-ID-agent) is also its
     * app label value (<= 63), and a provisioned hive's kind cluster name has its own, tighter, cap. The portal mirrors it.
     */
    public static readonly HiveIdMaxLength = Math.min(
        K8sManifestBuilder.LabelValueMax - (K8sManifestBuilder.HiveAgentPrefix.length + 1 + K8sManifestBuilder.AgentSuffix.length),
        KindClusterName.MaxHiveIdLength)
    private static readonly InvalidHiveIdMessage = "hive id must be a lowercase Kubernetes name: letters a-z, digits and '-', starting and ending with a letter or digit, at most "
        + String(K8sManifestBuilder.HiveIdMaxLength) + ' characters'

    // IdP workload conventions.
    private static readonly IdpBrowserHostPrefix = 'idp-'
    private static readonly ApiVersionNetworking = 'networking.k8s.io/v1'
    private static readonly IngressKind = 'Ingress'
    private static readonly IngressClassNameKey = 'ingressClassName'
    private static readonly IngressClassNginx = 'nginx'
    private static readonly AnnotationsKey = 'annotations'
    private static readonly TlsKey = 'tls'
    private static readonly HostsKey = 'hosts'
    private static readonly NamespaceSeparator = '/'
    private static readonly HostKey = 'host'
    private static readonly HttpKey = 'http'
    private static readonly PathsKey = 'paths'
    private static readonly PathTypeKey = 'pathType'
    private static readonly PathTypePrefix = 'Prefix'
    private static readonly BackendKey = 'backend'
    private static readonly ServiceKey = 'service'
    private static readonly PortNumberKey = 'number'
    private static readonly IngressRootPath = '/'
    // Served-environment federation: ca.crt-only trust mount + per-env TLS-terminating Ingress.
    private static readonly EnvIdpCaVolume = 'idp-ca'
    private static readonly EnvIdpCaMount = '/etc/idp-ca'
    private static readonly EnvIdpCaFile = '/etc/idp-ca/ca.crt'
    private static readonly EnvIdpCaItemKey = 'ca.crt'
    private static readonly NodeExtraCaCertsVar = 'NODE_EXTRA_CA_CERTS'
    private static readonly HostDotSeparator = '.'
    private static readonly IdpPrefix = IdpWorkloadNames.NamePrefix
    private static readonly HttpsScheme = 'HTTPS'
    /** The realm's applied configuration (written by the tenant admin console; absent means defaults), at the service's default folder. */
    private static readonly OptionalKey = 'optional'
    private static readonly SecretFileMode = 0o440
    private static readonly PersistentVolumeClaimKind = 'PersistentVolumeClaim'
    private static readonly VolumesKey = 'volumes'
    private static readonly SecretKey = 'secret'
    private static readonly SecretNameKey = 'secretName'
    private static readonly DefaultModeKey = 'defaultMode'
    private static readonly PersistentVolumeClaimKey = 'persistentVolumeClaim'
    private static readonly ClaimNameKey = 'claimName'
    private static readonly EmptyDirKey = 'emptyDir'
    private static readonly ReadOnlyKey = 'readOnly'
    private static readonly SecurityContextKey = 'securityContext'
    private static readonly RunAsNonRootKey = 'runAsNonRoot'
    private static readonly RunAsUserKey = 'runAsUser'
    private static readonly FsGroupKey = 'fsGroup'
    private static readonly CapabilitiesKey = 'capabilities'
    private static readonly DropKey = 'drop'
    private static readonly AllCapabilities = 'ALL'
    private static readonly SeccompProfileKey = 'seccompProfile'
    private static readonly RuntimeDefault = 'RuntimeDefault'
    private static readonly AllowPrivilegeEscalationKey = 'allowPrivilegeEscalation'
    private static readonly ReadOnlyRootFilesystemKey = 'readOnlyRootFilesystem'
    // Tenant-admin workload conventions.
    private static readonly TenantAdminPrefix = 'pragmatic-tenant-admin-'
    /** Non-root uid the server image runs as (docker/Dockerfile `USER 10001`); also the pod fsGroup so the 0440 Secret files are readable and the data PVC is writable. */
    private static readonly ServerUid = 10001
    private static readonly HostHeader = 'Host'
    private static readonly InitContainersKey = 'initContainers'
    private static readonly ImagePullSecretsKey = 'imagePullSecrets'
    private static readonly HostSeparator = '.'
    private static readonly AgentTokenSecretSuffix = '-token'

    private static readonly TenantConsoleEnvRoleSuffix = '-env'
    private static readonly TenantConsoleDevTlsSuffix = '-dev-tls'
    /** Name of the RoleBinding the console creates in each environment namespace (binding its env ClusterRole there). */
    public static readonly TenantConsoleEnvBindingName = 'pragmatic-tenant-console'
    private static readonly SecretKind = 'Secret'
    private static readonly NamespacesResource = 'namespaces'
    private static readonly RoleBindingsResource = 'rolebindings'
    private static readonly PodSecurityEnforceLabel = 'pod-security.kubernetes.io/enforce'
    private static readonly PodSecurityEnforceVersionLabel = 'pod-security.kubernetes.io/enforce-version'
    private static readonly PodSecurityBaseline = 'baseline'
    private static readonly PodSecurityRestricted = 'restricted'
    private static readonly PodSecurityLatest = 'latest'
    /** Pod Security levels the console's admission fence accepts on a namespace it creates (never `privileged`). */
    private static readonly AdmittedPodSecurityLevels = [K8sManifestBuilder.PodSecurityBaseline, K8sManifestBuilder.PodSecurityRestricted]

    // In-cluster server boot wiring (env var names and file contract match the platform console's environments/seed/docker.ts).
    private static readonly ConfigMapKey = 'configMap'
    private static readonly BaseDirVar = 'PRAGMATIC_BASE_DIR'
    private static readonly EnvironmentsFileVar = 'PRAGMATIC_ENVIRONMENTS_FILE'
    private static readonly MasterKeyFileVar = 'PRAGMATIC_MASTER_KEY_FILE'
    private static readonly SecretsFileVar = 'PRAGMATIC_PROVISIONED_SECRETS_FILE'
    private static readonly DeploymentModeVar = 'PRAGMATIC_DEPLOYMENT_MODE'
    private static readonly DeploymentModeLocal = 'local'
    private static readonly ServerDataMount = '/pragmatic/data'
    private static readonly ServerConfigMount = '/pragmatic/config'
    private static readonly ServerSecretsMount = '/pragmatic/secrets'
    private static readonly ServerConfigVolume = 'config'
    private static readonly ServerSecretsVolume = 'secrets'
    private static readonly ServerDataVolume = 'data'
    private static readonly ServerDataClaimSuffix = '-data'
    private static readonly PathSeparator = '/'
    private static readonly ServerSeedMount = '/pragmatic/seed'
    private static readonly ServerSeedVolume = 'seed'
    private static readonly ServerSeedContainerName = 'seed'
    private static readonly NodeBinary = 'node'
    private static readonly NodeEvalFlag = '-e'
    private static readonly UiUnpackContainerName = 'ui-unpack'
    private static readonly UiTrustVolume = 'ui-trust'
    private static readonly UiTrustMount = '/pragmatic/ui-trust'
    private static readonly UiPubSuffix = '.pub'
    private static readonly UiRegistryBaseVar = 'PRAGMATIC_UI_REGISTRY_BASE'
    private static readonly UiRepoVar = 'PRAGMATIC_UI_REPO'
    private static readonly UiArtifactTagVar = 'PRAGMATIC_UI_ARTIFACT_TAG'
    private static readonly UiSigTagVar = 'PRAGMATIC_UI_SIG_TAG'
    private static readonly UiManifestDigestVar = 'PRAGMATIC_UI_MANIFEST_DIGEST'
    private static readonly UiAppNameVar = 'PRAGMATIC_UI_APP_NAME'
    private static readonly UiAppVersionVar = 'PRAGMATIC_UI_APP_VERSION'
    private static readonly UiTrustRootRefVar = 'PRAGMATIC_UI_TRUST_ROOT_REF'
    private static readonly UiDataDirVar = 'PRAGMATIC_UI_DATA_DIR'
    /** The env server reads its apps from `<base dir>/<environment id>/applications` (TenantRegistry.OptionsFor), so the unpack writes there. */
    private static readonly ApplicationsDir = 'applications'
    private static readonly UiTrustDirVar = 'PRAGMATIC_UI_TRUST_DIR'
    private static readonly StrategyKey = 'strategy'
    /** The data claim is ReadWriteOnce: a rolling update would start a second pod on the same volume. */
    private static readonly RecreateStrategy = 'Recreate'
    private static readonly EnvServerDatabaseUrlVar = 'PRAGMATIC_ENV_SERVER_DATABASE_URL_FILE'
    private static readonly EnvServerDatabaseVolume = 'database-url'
    private static readonly EnvServerDatabaseMount = '/run/secrets/pragmatic-env-server'
    /** The mounted URL file (the mount plus the one projected item, EnvironmentHiveDatabase.UrlKey). */
    public static readonly EnvServerDatabaseUrlFile = '/run/secrets/pragmatic-env-server/database-url'
    /**
     * Unpacks seed.json ({ relpath: base64 }) into the env data dir (argv[1]) unless the marker exists. Idempotent: a restart never clobbers live state.
     * Rejects relpaths that escape the data dir.
     */
    private static readonly ServerSeedMarkerFile = '.env-seeded'
    private static readonly ServerSeedFile = 'seed.json'
    private static readonly ServerSeedEscapeMessage = 'seed path escapes data dir: '
    public static readonly ServerSeedScript = [
        "const fs=require('fs'),p=require('path');",
        `const d=p.resolve(process.argv[1]);const m=p.join(d,'${K8sManifestBuilder.ServerSeedMarkerFile}');`,
        'if(!fs.existsSync(m)){',
        "const s=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));",
        'for(const [r,b] of Object.entries(s)){',
        'const t=p.resolve(d,r);',
        `if(t!==d&&!t.startsWith(d+p.sep))throw new Error('${K8sManifestBuilder.ServerSeedEscapeMessage}'+r);`,
        'fs.mkdirSync(p.dirname(t),{recursive:true});',
        "fs.writeFileSync(t,Buffer.from(b,'base64'));}",
        "fs.mkdirSync(d,{recursive:true});fs.writeFileSync(m,'');}",
    ].join('')

    public static readonly ServerContainerName = 'server'

    public static ServerDataClaimNameOf(environmentName: string): string
    {
        return `${K8sManifestBuilder.ServerDeploymentOf(environmentName)}${K8sManifestBuilder.ServerDataClaimSuffix}`
    }

    public static NamespaceOf(environmentName: string): string
    {
        return K8sManifestBuilder.EnvNamespacePrefix + environmentName
    }

    public static ServerDeploymentOf(environmentName: string): string
    {
        return `${K8sManifestBuilder.NamespaceOf(environmentName)}-${K8sManifestBuilder.ServerSuffix}`
    }

    public Render(workload: EnvironmentWorkload): string
    {
        const items: K8sObject[] = [this.Namespace(workload)]
        if (workload.realmSecrets !== undefined)
        {
            // The server's own account: the identity a cloud binds (never the namespace's default account).
            items.push(workload.realmSecrets.ServiceAccount(K8sManifestBuilder.NamespaceOf(workload.environmentName), workload.hiveId))
        }
        items.push(
            this.ServerDeployment(workload),
            this.ServerService(workload),
        )
        if (workload.database)
        {
            items.push(this.DatabaseStatefulSet(workload, workload.database))
            items.push(this.DatabaseService(workload))
        }
        items.push(this.ServerDataClaim(workload))
        if (workload.federation)
        {
            items.push(this.ServerIngress(workload, workload.federation.baseDomain))
        }
        return JSON.stringify({
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.ListKind,
            [K8sManifestBuilder.ItemsKey]: items,
        })
    }

    public static DatabaseOf(environmentName: string): string
    {
        return `${K8sManifestBuilder.NamespaceOf(environmentName)}-${K8sManifestBuilder.DatabaseSuffix}`
    }

    public static HiveAgentNameOf(hiveId: string): string
    {
        return `${K8sManifestBuilder.HiveAgentPrefix}${hiveId}-${K8sManifestBuilder.AgentSuffix}`
    }

    /** Renders the in-cluster OCI registry (registry:2): Namespace, Deployment, NodePort Service, PVC. Addressing is cluster-fixed; the objects are unlabeled by hive (shared infra). */
    public RenderRegistry(_hiveId: string): string
    {
        const items: K8sObject[] = [
            this.HiveAgentNamespaceObject(),
            this.RegistryDeployment(),
            this.RegistryService(),
            this.RegistryClaim(),
        ]
        return JSON.stringify({
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.ListKind,
            [K8sManifestBuilder.ItemsKey]: items,
        })
    }

    private RegistryMeta(name: string): K8sObject
    {
        return {
            [K8sManifestBuilder.NameKey]: name,
            [K8sManifestBuilder.NamespaceKey]: InClusterRegistry.Namespace,
            [K8sManifestBuilder.LabelsKey]: this.Selector(InClusterRegistry.RegistryName),
        }
    }

    private RegistryDeployment(): K8sObject
    {
        const selector = this.Selector(InClusterRegistry.RegistryName)
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionApps,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.DeploymentKind,
            [K8sManifestBuilder.MetadataKey]: this.RegistryMeta(InClusterRegistry.RegistryName),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.ReplicasKey]: K8sManifestBuilder.SingleReplica,
                [K8sManifestBuilder.SelectorKey]: { [K8sManifestBuilder.MatchLabelsKey]: selector },
                [K8sManifestBuilder.TemplateKey]: {
                    [K8sManifestBuilder.MetadataKey]: { [K8sManifestBuilder.LabelsKey]: selector },
                    [K8sManifestBuilder.SpecKey]: {
                        // Dev infra: registry:2 is not hardened here, so no strict non-root securityContext is imposed.
                        [K8sManifestBuilder.ContainersKey]: [{
                            [K8sManifestBuilder.NameKey]: InClusterRegistry.RegistryName,
                            [K8sManifestBuilder.ImageKey]: InClusterRegistry.Image,
                            [K8sManifestBuilder.ImagePullPolicyKey]: K8sManifestBuilder.IfNotPresent,
                            [K8sManifestBuilder.PortsKey]: [{ [K8sManifestBuilder.ContainerPortKey]: InClusterRegistry.ServicePort }],
                            [K8sManifestBuilder.VolumeMountsKey]: [
                                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.RegistryDataVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.RegistryDataPath },
                            ],
                            [K8sManifestBuilder.ReadinessProbeKey]: {
                                [K8sManifestBuilder.HttpGetKey]: {
                                    [K8sManifestBuilder.PathKey]: InClusterRegistry.V2Path,
                                    [K8sManifestBuilder.PortKey]: InClusterRegistry.ServicePort,
                                },
                            },
                        }],
                        [K8sManifestBuilder.VolumesKey]: [{
                            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.RegistryDataVolume,
                            [K8sManifestBuilder.PersistentVolumeClaimKey]: { [K8sManifestBuilder.ClaimNameKey]: InClusterRegistry.DataClaimName },
                        }],
                    },
                },
            },
        }
    }

    private RegistryService(): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.ServiceKind,
            [K8sManifestBuilder.MetadataKey]: this.RegistryMeta(InClusterRegistry.RegistryName),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.TypeKey]: K8sManifestBuilder.NodePortType,
                [K8sManifestBuilder.SelectorKey]: this.Selector(InClusterRegistry.RegistryName),
                [K8sManifestBuilder.PortsKey]: [{
                    [K8sManifestBuilder.PortKey]: InClusterRegistry.ServicePort,
                    [K8sManifestBuilder.TargetPortKey]: InClusterRegistry.ServicePort,
                    [K8sManifestBuilder.NodePortKey]: InClusterRegistry.NodePort,
                }],
            },
        }
    }

    private RegistryClaim(): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.PersistentVolumeClaimKind,
            [K8sManifestBuilder.MetadataKey]: this.RegistryMeta(InClusterRegistry.DataClaimName),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.AccessModesKey]: [K8sManifestBuilder.ReadWriteOnce],
                [K8sManifestBuilder.ResourcesKey]: {
                    [K8sManifestBuilder.RequestsKey]: { [K8sManifestBuilder.StorageKey]: InClusterRegistry.DataSize },
                },
            },
        }
    }

    /** Shared across hives, so deliberately NOT hive-labeled: a label-scoped delete of one hive must not drop it. */
    private HiveAgentNamespaceObject(): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.NamespaceKind,
            [K8sManifestBuilder.MetadataKey]: { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.HiveAgentNamespace },
        }
    }

    private HiveLabels(hiveId: string): Record<string, string>
    {
        return K8sManifestBuilder.HiveLabelsOf(hiveId)
    }

    /** The hive an object (as kubectl returns it) is labelled for; undefined when unlabelled. */
    public static HiveOf(doc: unknown): string | undefined
    {
        const labels = (doc as { [k: string]: { [k: string]: Record<string, unknown> | undefined } | undefined } | null)?.[K8sManifestBuilder.MetadataKey]?.[K8sManifestBuilder.LabelsKey]
        const hive = labels?.[K8sManifestBuilder.HiveLabel]
        return typeof hive === 'string' ? hive : undefined
    }

    /** Whether a Namespace (as the API returns it) enforces a Pod Security level the console's admission fence admits. */
    public static EnforcesAdmittedPodSecurity(doc: unknown): boolean
    {
        const labels = (doc as { [k: string]: { [k: string]: Record<string, unknown> | undefined } | undefined } | null)?.[K8sManifestBuilder.MetadataKey]?.[K8sManifestBuilder.LabelsKey]
        const level = labels?.[K8sManifestBuilder.PodSecurityEnforceLabel]
        return typeof level === 'string' && K8sManifestBuilder.AdmittedPodSecurityLevels.includes(level)
    }

    /** The labels that mark an object as the hive's (selected by HiveLabelSelectorOf). */
    public static HiveLabelsOf(hiveId: string): Record<string, string>
    {
        return HiveLabels.Of(hiveId)
    }

    /** Labels on an environment server deployment: the hive plus the environment marker the in-cluster agent's selector requires (agent objects deliberately lack it). */
    private EnvironmentDeploymentLabels(workload: EnvironmentWorkload): Record<string, string>
    {
        return {
            [K8sManifestBuilder.EnvironmentLabel]: workload.environmentName,
            [K8sManifestBuilder.HiveLabel]: workload.hiveId,
        }
    }

    public static IdpNameOf(tenantId: string): string
    {
        return `${K8sManifestBuilder.IdpPrefix}${tenantId}`
    }

    /** Browser-facing hostname idp-<tenant>.<baseDomain> (the second SAN on the IdP cert). */
    public static IdpBrowserHostOf(tenantId: string, baseDomain: string): string
    {
        return `${K8sManifestBuilder.IdpBrowserHostPrefix}${tenantId}.${baseDomain}`
    }

    private SecretVolume(volumeName: string, secretName: string, items?: ReadonlyArray<{ key: string; path: string }>): K8sObject
    {
        return {
            [K8sManifestBuilder.NameKey]: volumeName,
            [K8sManifestBuilder.SecretKey]: {
                [K8sManifestBuilder.SecretNameKey]: secretName,
                [K8sManifestBuilder.DefaultModeKey]: K8sManifestBuilder.SecretFileMode,
                // When items is given, project ONLY those keys so a Secret that also carries sensitive keys
                // (e.g. an IdP TLS Secret's server.key) can never surface in the mount (SERVER-KEY SAFETY).
                ...(items === undefined ? {} : { [K8sManifestBuilder.ItemsKey]: items.map(i => ({ [K8sManifestBuilder.KeyKey]: i.key, [K8sManifestBuilder.PathKey]: i.path })) }),
            },
        }
    }

    public static TenantAdminNameOf(tenantId: string): string
    {
        return `${K8sManifestBuilder.TenantAdminPrefix}${tenantId}`
    }

    /** The console's environment ClusterRole: never bound cluster-wide, only per environment namespace by the console itself. */
    public static TenantConsoleEnvRoleNameOf(tenantId: string): string
    {
        return `${K8sManifestBuilder.TenantAdminNameOf(tenantId)}${K8sManifestBuilder.TenantConsoleEnvRoleSuffix}`
    }

    /**
     * This tenant's own copy of the development TLS Secret in pragmatic-system (never the cluster-shared pragmatic-dev-tls,
     * so removing one console cannot break another): the console Ingress serves it and the console copies it on.
     */
    public static TenantConsoleDevTlsSecretNameOf(tenantId: string): string
    {
        return `${K8sManifestBuilder.TenantAdminNameOf(tenantId)}${K8sManifestBuilder.TenantConsoleDevTlsSuffix}`
    }

    /**
     * Selects every workload labelled for the hive (in pragmatic-system: its agent and, when installed, its tenant-admin pod).
     * Refuses an id that is not a valid label value: `pragmatic/hive==b` would also select hive `b`.
     */
    public static HiveLabelSelectorOf(hiveId: string): string
    {
        K8sManifestBuilder.AssertValidHiveId(hiveId)
        return `${K8sManifestBuilder.HiveLabel}=${hiveId}`
    }

    /** Whether a hive id is a lowercase RFC 1123 label (so also a valid label value and name component): selectors built from it match only that hive. */
    public static IsValidHiveId(hiveId: string): boolean
    {
        return hiveId.length <= K8sManifestBuilder.HiveIdMaxLength && K8sManifestBuilder.Rfc1123Name.test(hiveId)
    }

    /** Throws InvalidRecordIdError (a 400) with the operator-facing rule when the hive id is not valid. */
    public static AssertValidHiveId(hiveId: string): void
    {
        if (!K8sManifestBuilder.IsValidHiveId(hiveId))
        {
            throw new InvalidRecordIdError(K8sManifestBuilder.InvalidHiveIdMessage)
        }
    }

    /** Name of the Secret holding a hive's one-time agent bearer (key `token`). */
    public static AgentTokenSecretNameOf(hiveId: string): string
    {
        return `${K8sManifestBuilder.HiveAgentNameOf(hiveId)}${K8sManifestBuilder.AgentTokenSecretSuffix}`
    }

    /** A delete-by-name identity: apiVersion, kind and metadata { name, namespace? } only. */
    private Identity(apiVersion: string, kind: string, name: string, namespace?: string): K8sObject
    {
        const metadata: K8sObject = { [K8sManifestBuilder.NameKey]: name }
        if (namespace !== undefined)
        {
            metadata[K8sManifestBuilder.NamespaceKey] = namespace
        }
        return {
            [K8sManifestBuilder.ApiVersionKey]: apiVersion,
            [K8sManifestBuilder.KindKey]: kind,
            [K8sManifestBuilder.MetadataKey]: metadata,
        }
    }

    /**
     * TLS-terminating nginx Ingress (environment server and console): the TLS choice's annotations (when any) on `meta`, one
     * tls entry for the host (secretName only when given: none means the controller's default certificate), host -> Service.
     */
    private TerminatingIngress(meta: K8sObject, host: string, serviceName: string, port: number, tls: IngressTls | undefined, secretName: string | undefined): K8sObject
    {
        if (tls !== undefined)
        {
            const annotations = IngressTlsPolicy.AnnotationsFor(tls)
            if (Object.keys(annotations).length > 0)
            {
                meta[K8sManifestBuilder.AnnotationsKey] = annotations
            }
        }
        return this.IngressOf(meta, host, serviceName, port, this.IngressTlsEntry(host, secretName))
    }

    private IngressTlsEntry(host: string, secretName: string | undefined): K8sObject
    {
        const entry: K8sObject = { [K8sManifestBuilder.HostsKey]: [host] }
        if (secretName !== undefined)
        {
            entry[K8sManifestBuilder.SecretNameKey] = secretName
        }
        return entry
    }

    /** The one nginx Ingress shape: class nginx, an optional single tls entry, and `/` (Prefix) on the host -> Service:port. */
    private IngressOf(meta: K8sObject, host: string, serviceName: string, port: number, tlsEntry: K8sObject | undefined): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionNetworking,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.IngressKind,
            [K8sManifestBuilder.MetadataKey]: meta,
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.IngressClassNameKey]: K8sManifestBuilder.IngressClassNginx,
                ...(tlsEntry === undefined ? {} : { [K8sManifestBuilder.TlsKey]: [tlsEntry] }),
                [K8sManifestBuilder.RulesKey]: [{
                    [K8sManifestBuilder.HostKey]: host,
                    [K8sManifestBuilder.HttpKey]: {
                        [K8sManifestBuilder.PathsKey]: [{
                            [K8sManifestBuilder.PathKey]: K8sManifestBuilder.IngressRootPath,
                            [K8sManifestBuilder.PathTypeKey]: K8sManifestBuilder.PathTypePrefix,
                            [K8sManifestBuilder.BackendKey]: {
                                [K8sManifestBuilder.ServiceKey]: {
                                    [K8sManifestBuilder.NameKey]: serviceName,
                                    [K8sManifestBuilder.PortKey]: { [K8sManifestBuilder.PortNumberKey]: port },
                                },
                            },
                        }],
                    },
                }],
            },
        }
    }

    private Rule(apiGroup: string, resources: ReadonlyArray<string>, verbs: ReadonlyArray<string>, resourceNames?: ReadonlyArray<string>): K8sObject
    {
        const rule: K8sObject = {
            [K8sManifestBuilder.ApiGroupsKey]: [apiGroup],
            [K8sManifestBuilder.ResourcesKey]: [...resources],
            [K8sManifestBuilder.VerbsKey]: [...verbs],
        }
        if (resourceNames !== undefined)
        {
            rule[K8sManifestBuilder.ResourceNamesKey] = [...resourceNames]
        }
        return rule
    }

    private EnvLiteral(key: string, value: string): K8sObject
    {
        return {
            [K8sManifestBuilder.NameKey]: key,
            [K8sManifestBuilder.ValueKey]: value,
        }
    }

    /**
     * Maps a secret ref (which may carry a store path such as `<tenant>/appdb/password`) to a valid
     * RFC-1123 object name. A ref that is already valid is kept verbatim; otherwise the sanitised
     * form gets a hash of the ORIGINAL ref appended so distinct refs never collapse to one name.
     */
    public static SecretNameOf(ref: string): string
    {
        if (K8sManifestBuilder.Rfc1123Name.test(ref) && ref.length <= K8sManifestBuilder.NameBaseMax)
        {
            return ref
        }
        const base = ref.toLowerCase()
            .replace(K8sManifestBuilder.NonNameChars, K8sManifestBuilder.NameDash)
            .replace(K8sManifestBuilder.EdgeDashes, K8sManifestBuilder.Empty)
            .slice(0, K8sManifestBuilder.NameBaseMax)
            .replace(K8sManifestBuilder.EdgeDashes, K8sManifestBuilder.Empty)
        const hash = createHash(K8sManifestBuilder.NameHashAlgorithm).update(ref).digest(K8sManifestBuilder.NameHashEncoding).slice(0, K8sManifestBuilder.NameHashLength)
        return (base.length > 0 ? base : K8sManifestBuilder.NameFallback) + K8sManifestBuilder.NameDash + hash
    }

    private DatabaseNameOf(workload: EnvironmentWorkload): string
    {
        return K8sManifestBuilder.DatabaseOf(workload.environmentName)
    }

    private Selector(name: string): Record<string, string>
    {
        return { [K8sManifestBuilder.AppLabel]: name }
    }

    private Meta(workload: EnvironmentWorkload, name: string): K8sObject
    {
        return {
            [K8sManifestBuilder.NameKey]: name,
            [K8sManifestBuilder.NamespaceKey]: K8sManifestBuilder.NamespaceOf(workload.environmentName),
        }
    }

    private Namespace(workload: EnvironmentWorkload): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.NamespaceKind,
            [K8sManifestBuilder.MetadataKey]: {
                [K8sManifestBuilder.NameKey]: K8sManifestBuilder.NamespaceOf(workload.environmentName),
                // Pod Security Admission: every environment namespace enforces `baseline` (no privileged / host access), so the
                // console's env role cannot run a node-escaping pod there; the console's admission fence requires this label.
                [K8sManifestBuilder.LabelsKey]: {
                    [K8sManifestBuilder.EnvironmentLabel]: workload.environmentName,
                    [K8sManifestBuilder.HiveLabel]: workload.hiveId,
                    [K8sManifestBuilder.PodSecurityEnforceLabel]: K8sManifestBuilder.PodSecurityBaseline,
                    [K8sManifestBuilder.PodSecurityEnforceVersionLabel]: K8sManifestBuilder.PodSecurityLatest,
                },
            },
        }
    }

    private ServerDeployment(workload: EnvironmentWorkload): K8sObject
    {
        const name = K8sManifestBuilder.ServerDeploymentOf(workload.environmentName)
        const env: K8sObject[] = Object.entries(workload.env).map(([k, v]) => ({
            [K8sManifestBuilder.NameKey]: k,
            [K8sManifestBuilder.ValueKey]: v,
        }))
        env.push(
            this.EnvLiteral(K8sManifestBuilder.BaseDirVar, K8sManifestBuilder.ServerDataMount),
            this.EnvLiteral(K8sManifestBuilder.EnvironmentsFileVar, this.MountedFile(K8sManifestBuilder.ServerConfigMount, EnvServerSeedSource.EnvironmentsFile)),
            this.EnvLiteral(K8sManifestBuilder.MasterKeyFileVar, this.MountedFile(K8sManifestBuilder.ServerSecretsMount, EnvServerSeedSource.MasterKeyFile)),
            this.EnvLiteral(K8sManifestBuilder.SecretsFileVar, this.MountedFile(K8sManifestBuilder.ServerSecretsMount, EnvServerSeedSource.SecretsFile)),
            this.EnvLiteral(K8sManifestBuilder.DeploymentModeVar, K8sManifestBuilder.DeploymentModeLocal),
            this.EnvLiteral(K8sManifestBuilder.EnvServerDatabaseUrlVar, K8sManifestBuilder.EnvServerDatabaseUrlFile),
        )
        const volumeMounts: K8sObject[] = [
            { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerConfigVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerConfigMount, [K8sManifestBuilder.ReadOnlyKey]: true },
            { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerSecretsVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerSecretsMount, [K8sManifestBuilder.ReadOnlyKey]: true },
            { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerDataVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerDataMount },
            { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.EnvServerDatabaseVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.EnvServerDatabaseMount, [K8sManifestBuilder.ReadOnlyKey]: true },
        ]
        const volumes: K8sObject[] = [
            {
                [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerConfigVolume,
                [K8sManifestBuilder.ConfigMapKey]: { [K8sManifestBuilder.NameKey]: EnvServerSeedSource.ConfigMapNameOf(workload.environmentName) },
            },
            this.SecretVolume(K8sManifestBuilder.ServerSecretsVolume, EnvServerSeedSource.SecretNameOf(workload.environmentName)),
            {
                [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerDataVolume,
                [K8sManifestBuilder.PersistentVolumeClaimKey]: { [K8sManifestBuilder.ClaimNameKey]: K8sManifestBuilder.ServerDataClaimNameOf(workload.environmentName) },
            },
            this.SecretVolume(K8sManifestBuilder.ServerSeedVolume, EnvServerSeedSource.SeedSecretNameOf(workload.environmentName)),
            this.SecretVolume(K8sManifestBuilder.EnvServerDatabaseVolume, workload.serverDatabase.UrlSecretName, [{ key: EnvironmentHiveDatabase.UrlKey, path: EnvironmentHiveDatabase.UrlKey }]),
        ]
        if (workload.federation)
        {
            // The served app uses the default fetch client with no ca: plumb, so it trusts the IdP via NODE_EXTRA_CA_CERTS.
            // Only the public ca.crt is projected (items selector): the IdP server key can never surface in this pod.
            env.push(this.EnvLiteral(K8sManifestBuilder.NodeExtraCaCertsVar, K8sManifestBuilder.EnvIdpCaFile))
            volumeMounts.push({ [K8sManifestBuilder.NameKey]: K8sManifestBuilder.EnvIdpCaVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.EnvIdpCaMount, [K8sManifestBuilder.ReadOnlyKey]: true })
            volumes.push(this.SecretVolume(K8sManifestBuilder.EnvIdpCaVolume, workload.federation.caSecretName, [{ key: K8sManifestBuilder.EnvIdpCaItemKey, path: K8sManifestBuilder.EnvIdpCaItemKey }]))
        }
        if (workload.realmSecrets !== undefined)
        {
            // The realm's secrets home (2.5): its option and identifiers, the realm, and a projected token (cloud) or the
            // custom home's reader mounts.
            env.push(...workload.realmSecrets.EnvVars())
            volumeMounts.push(...workload.realmSecrets.VolumeMounts())
            volumes.push(...workload.realmSecrets.Volumes())
        }
        const initContainers: K8sObject[] = [this.ServerSeedContainer(workload)]
        const components = [{ Container: K8sManifestBuilder.ServerContainerName, Component: ReleaseApp.EnvServer }]
        if (workload.appDeployment)
        {
            components.push({ Container: K8sManifestBuilder.UiUnpackContainerName, Component: ReleaseApp.UiUnpack })
            // Only the public <trustKeyRef>.pub is projected (items selector); the unpacker verifies the app artifact against it.
            const pubFile = `${workload.appDeployment.trustKeyRef}${K8sManifestBuilder.UiPubSuffix}`
            initContainers.push(this.UiUnpackContainer(workload, workload.appDeployment))
            volumes.push(this.SecretVolume(K8sManifestBuilder.UiTrustVolume, workload.appDeployment.trustSecretName, [{ key: pubFile, path: pubFile }]))
        }
        return ComponentConfigurationMounts.Attach({
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionApps,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.DeploymentKind,
            [K8sManifestBuilder.MetadataKey]: {
                ...this.Meta(workload, name),
                [K8sManifestBuilder.LabelsKey]: this.EnvironmentDeploymentLabels(workload),
            },
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.ReplicasKey]: K8sManifestBuilder.SingleReplica,
                [K8sManifestBuilder.StrategyKey]: { [K8sManifestBuilder.TypeKey]: K8sManifestBuilder.RecreateStrategy },
                [K8sManifestBuilder.SelectorKey]: { [K8sManifestBuilder.MatchLabelsKey]: this.Selector(name) },
                [K8sManifestBuilder.TemplateKey]: {
                    [K8sManifestBuilder.MetadataKey]: { [K8sManifestBuilder.LabelsKey]: this.Selector(name) },
                    [K8sManifestBuilder.SpecKey]: {
                        ...(workload.realmSecrets === undefined ? {} : { [K8sManifestBuilder.ServiceAccountNameKey]: EnvironmentRealmSecrets.ServiceAccountName }),
                        ...(workload.imagePullSecretName === undefined ? {} : { [K8sManifestBuilder.ImagePullSecretsKey]: [{ [K8sManifestBuilder.NameKey]: workload.imagePullSecretName }] }),
                        [K8sManifestBuilder.SecurityContextKey]: { [K8sManifestBuilder.FsGroupKey]: K8sManifestBuilder.ServerUid },
                        // The env server's longest configurable drain is declared from the same constant (ComponentTermination).
                        [K8sManifestBuilder.TerminationGracePeriodKey]: ComponentTermination.GracePeriodSeconds,
                        [K8sManifestBuilder.InitContainersKey]: initContainers,
                        [K8sManifestBuilder.ContainersKey]: [{
                            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerContainerName,
                            [K8sManifestBuilder.ImageKey]: workload.image,
                            [K8sManifestBuilder.ImagePullPolicyKey]: K8sManifestBuilder.IfNotPresent,
                            [K8sManifestBuilder.PortsKey]: [{ [K8sManifestBuilder.ContainerPortKey]: workload.serverPort }],
                            [K8sManifestBuilder.EnvKey]: env,
                            [K8sManifestBuilder.VolumeMountsKey]: volumeMounts,
                            [K8sManifestBuilder.ReadinessProbeKey]: {
                                [K8sManifestBuilder.HttpGetKey]: {
                                    [K8sManifestBuilder.PathKey]: EnvConventions.HealthPath,
                                    [K8sManifestBuilder.PortKey]: workload.serverPort,
                                },
                            },
                        }],
                        [K8sManifestBuilder.VolumesKey]: volumes,
                    },
                },
            },
        }, components, WorkloadRoll.Recreate)
    }

    /** Unpacks the projected env seed tree into data/<environmentId>/ (NOT environmentName: the server reads by id). Hardened like the tenant-admin seed. */
    private ServerSeedContainer(workload: EnvironmentWorkload): K8sObject
    {
        const dest = this.MountedFile(K8sManifestBuilder.ServerDataMount, workload.environmentId)
        return {
            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerSeedContainerName,
            [K8sManifestBuilder.ImageKey]: workload.image,
            [K8sManifestBuilder.ImagePullPolicyKey]: K8sManifestBuilder.IfNotPresent,
            [K8sManifestBuilder.CommandKey]: [K8sManifestBuilder.NodeBinary, K8sManifestBuilder.NodeEvalFlag, K8sManifestBuilder.ServerSeedScript, dest, this.MountedFile(K8sManifestBuilder.ServerSeedMount, K8sManifestBuilder.ServerSeedFile)],
            [K8sManifestBuilder.SecurityContextKey]: this.ServerSeedSecurityContext(),
            [K8sManifestBuilder.VolumeMountsKey]: [
                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerSeedVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerSeedMount, [K8sManifestBuilder.ReadOnlyKey]: true },
                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerDataVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerDataMount },
            ],
        }
    }

    /**
     * Pulls, verifies and unpacks the app UI artifact into the shared data dir, run from the pragmatic-ui-unpack image by its
     * own ENTRYPOINT. Same hardened context as the seed container; the data PVC (fsGroup) stays writable.
     */
    private UiUnpackContainer(workload: EnvironmentWorkload, app: WorkloadAppDeployment): K8sObject
    {
        return {
            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.UiUnpackContainerName,
            [K8sManifestBuilder.ImageKey]: app.unpackImage,
            [K8sManifestBuilder.ImagePullPolicyKey]: K8sManifestBuilder.IfNotPresent,
            [K8sManifestBuilder.SecurityContextKey]: this.ServerSeedSecurityContext(),
            [K8sManifestBuilder.EnvKey]: [
                this.EnvLiteral(K8sManifestBuilder.UiRegistryBaseVar, app.registryPullBase),
                this.EnvLiteral(K8sManifestBuilder.UiRepoVar, app.repo),
                this.EnvLiteral(K8sManifestBuilder.UiArtifactTagVar, app.artifactTag),
                this.EnvLiteral(K8sManifestBuilder.UiSigTagVar, `${app.artifactTag}${UiArtifact.SignatureTagSuffix}`),
                this.EnvLiteral(K8sManifestBuilder.UiManifestDigestVar, app.manifestDigest),
                this.EnvLiteral(K8sManifestBuilder.UiAppNameVar, app.appName),
                this.EnvLiteral(K8sManifestBuilder.UiAppVersionVar, app.appVersion),
                this.EnvLiteral(K8sManifestBuilder.UiTrustRootRefVar, app.trustKeyRef),
                this.EnvLiteral(K8sManifestBuilder.UiDataDirVar, this.MountedFile(this.MountedFile(K8sManifestBuilder.ServerDataMount, workload.environmentId), K8sManifestBuilder.ApplicationsDir)),
                this.EnvLiteral(K8sManifestBuilder.UiTrustDirVar, K8sManifestBuilder.UiTrustMount),
            ],
            [K8sManifestBuilder.VolumeMountsKey]: [
                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.ServerDataVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.ServerDataMount },
                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.UiTrustVolume, [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.UiTrustMount, [K8sManifestBuilder.ReadOnlyKey]: true },
            ],
        }
    }

    private ServerSeedSecurityContext(): K8sObject
    {
        return {
            [K8sManifestBuilder.RunAsNonRootKey]: true,
            [K8sManifestBuilder.RunAsUserKey]: K8sManifestBuilder.ServerUid,
            [K8sManifestBuilder.AllowPrivilegeEscalationKey]: false,
            [K8sManifestBuilder.CapabilitiesKey]: { [K8sManifestBuilder.DropKey]: [K8sManifestBuilder.AllCapabilities] },
            [K8sManifestBuilder.SeccompProfileKey]: { [K8sManifestBuilder.TypeKey]: K8sManifestBuilder.RuntimeDefault },
            [K8sManifestBuilder.ReadOnlyRootFilesystemKey]: true,
        }
    }

    private MountedFile(dir: string, file: string): string
    {
        return `${dir}${K8sManifestBuilder.PathSeparator}${file}`
    }

    /** Standalone PVC for the server base dir (a Deployment cannot use volumeClaimTemplates). */
    private ServerDataClaim(workload: EnvironmentWorkload): K8sObject
    {
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.PersistentVolumeClaimKind,
            [K8sManifestBuilder.MetadataKey]: this.Meta(workload, K8sManifestBuilder.ServerDataClaimNameOf(workload.environmentName)),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.AccessModesKey]: [K8sManifestBuilder.ReadWriteOnce],
                [K8sManifestBuilder.ResourcesKey]: {
                    [K8sManifestBuilder.RequestsKey]: { [K8sManifestBuilder.StorageKey]: K8sManifestBuilder.DataVolumeSize },
                },
            },
        }
    }

    private ServerService(workload: EnvironmentWorkload): K8sObject
    {
        const name = K8sManifestBuilder.ServerDeploymentOf(workload.environmentName)
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.ServiceKind,
            [K8sManifestBuilder.MetadataKey]: this.Meta(workload, name),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.TypeKey]: K8sManifestBuilder.ClusterIpType,
                [K8sManifestBuilder.SelectorKey]: this.Selector(name),
                [K8sManifestBuilder.PortsKey]: [{
                    [K8sManifestBuilder.PortKey]: workload.serverPort,
                    [K8sManifestBuilder.TargetPortKey]: workload.serverPort,
                }],
            },
        }
    }

    /**
     * Per-env TLS-TERMINATING Ingress: <environmentId>.<baseDomain> → the env Service. The env server speaks plain
     * HTTP (pragmatic-server-host serves node:http in-cluster), so — unlike the IdP, which serves its own HTTPS and
     * uses ssl-passthrough — the ingress controller terminates TLS here and proxies HTTP to the backend. With a
     * federation.ingressTls choice the host serves the Secret from IngressTlsPolicy.SecretNameFor (plus the cert-manager
     * annotation for that source); with none, ingress-nginx serves its default self-signed cert (the Playwright smoke
     * uses ignoreHTTPSErrors). NEVER passthrough (that would hand raw TLS to an HTTP server).
     */
    private ServerIngress(workload: EnvironmentWorkload, baseDomain: string): K8sObject
    {
        const name = K8sManifestBuilder.ServerDeploymentOf(workload.environmentName)
        const host = K8sManifestBuilder.EnvBrowserHostOf(workload.environmentId, baseDomain)
        const tls = workload.federation?.ingressTls
        const meta = this.Meta(workload, name)
        // TLS section (no secretName without an Ingress TLS choice -> controller default cert) makes nginx terminate TLS for the host.
        const secretName = tls === undefined ? undefined : IngressTlsPolicy.SecretNameFor(tls, name)
        const ingress = this.TerminatingIngress(meta, host, name, workload.serverPort, tls, secretName)
        const choice = workload.federation?.ingressClass
        if (choice !== undefined)
        {
            // A chart-installed engine names the chart's IngressClass, or none so the cluster's default class serves it.
            const spec = ingress[K8sManifestBuilder.SpecKey] as K8sObject
            if (choice.Name === undefined)
            {
                delete spec[K8sManifestBuilder.IngressClassNameKey]
            }
            else
            {
                spec[K8sManifestBuilder.IngressClassNameKey] = choice.Name
            }
        }
        return ingress
    }

    /** Browser-facing hostname <environmentId>.<baseDomain> of a federated in-cluster environment. */
    public static EnvBrowserHostOf(environmentId: string, baseDomain: string): string
    {
        return `${environmentId}${K8sManifestBuilder.HostDotSeparator}${baseDomain}`
    }

    private DatabaseStatefulSet(workload: EnvironmentWorkload, db: WorkloadDatabase): K8sObject
    {
        const name = this.DatabaseNameOf(workload)
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionApps,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.StatefulSetKind,
            [K8sManifestBuilder.MetadataKey]: this.Meta(workload, name),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.ServiceNameKey]: name,
                [K8sManifestBuilder.ReplicasKey]: K8sManifestBuilder.SingleReplica,
                [K8sManifestBuilder.SelectorKey]: { [K8sManifestBuilder.MatchLabelsKey]: this.Selector(name) },
                [K8sManifestBuilder.TemplateKey]: {
                    [K8sManifestBuilder.MetadataKey]: { [K8sManifestBuilder.LabelsKey]: this.Selector(name) },
                    [K8sManifestBuilder.SpecKey]: {
                        [K8sManifestBuilder.ContainersKey]: [{
                            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.DatabaseSuffix,
                            [K8sManifestBuilder.ImageKey]: db.image,
                            [K8sManifestBuilder.ImagePullPolicyKey]: K8sManifestBuilder.IfNotPresent,
                            [K8sManifestBuilder.PortsKey]: [{ [K8sManifestBuilder.ContainerPortKey]: K8sManifestBuilder.PostgresPort }],
                            [K8sManifestBuilder.EnvKey]: [
                                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.PostgresUserVar, [K8sManifestBuilder.ValueKey]: db.user },
                                { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.PostgresDbVar, [K8sManifestBuilder.ValueKey]: db.database },
                                {
                                    [K8sManifestBuilder.NameKey]: K8sManifestBuilder.PostgresPasswordVar,
                                    [K8sManifestBuilder.ValueFromKey]: {
                                        [K8sManifestBuilder.SecretKeyRefKey]: {
                                            [K8sManifestBuilder.NameKey]: K8sManifestBuilder.SecretNameOf(db.passwordRef),
                                            [K8sManifestBuilder.KeyKey]: K8sManifestBuilder.PasswordSecretKey,
                                        },
                                    },
                                },
                            ],
                            [K8sManifestBuilder.VolumeMountsKey]: [{
                                [K8sManifestBuilder.NameKey]: K8sManifestBuilder.DataVolumeName,
                                [K8sManifestBuilder.MountPathKey]: K8sManifestBuilder.PostgresDataPath,
                            }],
                        }],
                    },
                },
                [K8sManifestBuilder.VolumeClaimTemplatesKey]: [{
                    [K8sManifestBuilder.MetadataKey]: { [K8sManifestBuilder.NameKey]: K8sManifestBuilder.DataVolumeName },
                    [K8sManifestBuilder.SpecKey]: {
                        [K8sManifestBuilder.AccessModesKey]: [K8sManifestBuilder.ReadWriteOnce],
                        [K8sManifestBuilder.ResourcesKey]: {
                            [K8sManifestBuilder.RequestsKey]: { [K8sManifestBuilder.StorageKey]: K8sManifestBuilder.DataVolumeSize },
                        },
                    },
                }],
            },
        }
    }

    private DatabaseService(workload: EnvironmentWorkload): K8sObject
    {
        const name = this.DatabaseNameOf(workload)
        return {
            [K8sManifestBuilder.ApiVersionKey]: K8sManifestBuilder.ApiVersionCore,
            [K8sManifestBuilder.KindKey]: K8sManifestBuilder.ServiceKind,
            [K8sManifestBuilder.MetadataKey]: this.Meta(workload, name),
            [K8sManifestBuilder.SpecKey]: {
                [K8sManifestBuilder.ClusterIpKey]: K8sManifestBuilder.HeadlessClusterIp,
                [K8sManifestBuilder.SelectorKey]: this.Selector(name),
                [K8sManifestBuilder.PortsKey]: [{ [K8sManifestBuilder.PortKey]: K8sManifestBuilder.PostgresPort }],
            },
        }
    }
}
