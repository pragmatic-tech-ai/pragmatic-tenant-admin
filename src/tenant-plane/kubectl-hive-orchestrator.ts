import { EnvironmentWorkloadFactory, type EnvironmentWorkload } from './environment-workload.js'
import type { IHiveOrchestrator, WorkloadHealth } from './hive-orchestrator.js'
import type { IKubectl, OrchestratorPolling } from '@pragmatic-tech-ai/pragmatic-kube'
import { K8sManifestBuilder } from './k8s-manifest-builder.js'
import type { EffectiveRegistry } from './effective-registry.js'
import type { IImageVerifier } from '@pragmatic-tech-ai/pragmatic-release-toolkit'
import { EnvNamespaceGuard } from './env-namespace-guard.js'

/** Drives a workload on a cluster through kubectl. Teardown removes only the environment namespace. */
export class KubectlHiveOrchestrator implements IHiveOrchestrator
{
    public static readonly DefaultPolling: OrchestratorPolling = { attempts: 60, intervalMs: 2000 }

    private static readonly DeploymentPrefix = 'deployment/'
    private static readonly StatefulSetPrefix = 'statefulset/'
    private static readonly NamespacePrefix = 'namespace/'
    private static readonly StatusKey = 'status'
    private static readonly ReadyReplicasKey = 'readyReplicas'
    private static readonly SpecKey = 'spec'
    private static readonly TemplateKey = 'template'
    private static readonly ContainersKey = 'containers'
    private static readonly NameKey = 'name'
    private static readonly ImageKey = 'image'
    private static readonly DetailReady = 'ready replicas: '
    private static readonly DetailImage = '; image: '
    private static readonly DetailNoImage = 'unknown'
    private static readonly DatabaseNotReady = 'database not ready: '
    private static readonly MinReady = 1

    public get Kubectl(): IKubectl
    {
        return this.kubectl
    }

    public get Registry(): EffectiveRegistry
    {
        return this.registry
    }

    public constructor(
        private readonly kubectl: IKubectl,
        private readonly manifests: K8sManifestBuilder,
        private readonly registry: EffectiveRegistry,
        private readonly verifier: IImageVerifier,
        private readonly trustRootRef: string | undefined,
        private readonly polling: OrchestratorPolling = KubectlHiveOrchestrator.DefaultPolling)
    {
    }

    /** Refuses an existing environment namespace that is not labelled for the workload's hive (never adopts another hive's). */
    public async Apply(w: EnvironmentWorkload): Promise<void>
    {
        const rendered = await EnvironmentWorkloadFactory.WithImages(w, image => this.VerifiedImage(image, w.imageRegistry))
        const ns = K8sManifestBuilder.NamespaceOf(w.environmentName)
        const existing = await this.kubectl.Find(ns, KubectlHiveOrchestrator.NamespacePrefix + ns)
        EnvNamespaceGuard.AssertHiveOwns(existing === undefined ? undefined : JSON.parse(existing), ns, w.hiveId)
        await this.kubectl.Apply(this.manifests.Render(rendered))
    }

    public async WaitHealthy(w: EnvironmentWorkload): Promise<void>
    {
        const ns = K8sManifestBuilder.NamespaceOf(w.environmentName)
        await this.kubectl.RolloutStatus(ns, K8sManifestBuilder.ServerDeploymentOf(w.environmentName))
        if (w.database)
        {
            await this.WaitDatabase(ns, K8sManifestBuilder.DatabaseOf(w.environmentName))
        }
    }

    public async Health(w: EnvironmentWorkload): Promise<WorkloadHealth>
    {
        const ns = K8sManifestBuilder.NamespaceOf(w.environmentName)
        const resource = KubectlHiveOrchestrator.DeploymentPrefix + K8sManifestBuilder.ServerDeploymentOf(w.environmentName)
        const doc = JSON.parse(await this.kubectl.Get(ns, resource))
        const readyReplicas = KubectlHiveOrchestrator.ReadyCount(doc)
        const runningImage = KubectlHiveOrchestrator.ServerImage(doc)
        return {
            ready: readyReplicas >= KubectlHiveOrchestrator.MinReady,
            runningImage,
            detail: KubectlHiveOrchestrator.DetailReady + readyReplicas + KubectlHiveOrchestrator.DetailImage + (runningImage ?? KubectlHiveOrchestrator.DetailNoImage),
        }
    }

    public async Roll(w: EnvironmentWorkload, image: string): Promise<void>
    {
        const ns = K8sManifestBuilder.NamespaceOf(w.environmentName)
        const deployment = K8sManifestBuilder.ServerDeploymentOf(w.environmentName)
        const verified = await this.VerifiedImage(image)
        await this.kubectl.SetImage(ns, deployment, K8sManifestBuilder.ServerContainerName, verified)
        await this.kubectl.RolloutStatus(ns, deployment)
    }

    public async Scale(workload: EnvironmentWorkload, replicas: number): Promise<void>
    {
        const ns = K8sManifestBuilder.NamespaceOf(workload.environmentName)
        const deployment = K8sManifestBuilder.ServerDeploymentOf(workload.environmentName)
        await this.kubectl.Scale(ns, deployment, replicas)
    }

    public async ScaleDatabase(workload: EnvironmentWorkload, replicas: number): Promise<void>
    {
        const ns = K8sManifestBuilder.NamespaceOf(workload.environmentName)
        const statefulSet = K8sManifestBuilder.DatabaseOf(workload.environmentName)
        await this.kubectl.ScaleStatefulSet(ns, statefulSet, replicas)
        if (replicas > 0)
        {
            await this.WaitDatabase(ns, statefulSet)
        }
    }

    public Teardown(w: EnvironmentWorkload): Promise<void>
    {
        return this.kubectl.DeleteNamespace(K8sManifestBuilder.NamespaceOf(w.environmentName))
    }

    /** An attached cluster already exists and pulls the image itself: nothing to prepare. */
    public async PrepareAgent(_image: string): Promise<void>
    {
    }

    /** Rewrites to the effective registry, verifies the (pinned) ref, then reads it through the image proxy; a rejection propagates so the cluster is never touched. */
    private async VerifiedImage(baseImage: string, imageRegistry?: string): Promise<string>
    {
        const img = this.registry.ImageRef(baseImage)
        await this.verifier.Verify(img, this.trustRootRef)
        return EnvironmentWorkloadFactory.ThroughProxy(img, imageRegistry)
    }

    /** IKubectl.RolloutStatus is deployment-only, so the StatefulSet is polled via Get until a replica is ready. */
    private async WaitDatabase(ns: string, statefulSet: string): Promise<void>
    {
        for (let attempt = 0; attempt < this.polling.attempts; attempt++)
        {
            const doc = JSON.parse(await this.kubectl.Get(ns, KubectlHiveOrchestrator.StatefulSetPrefix + statefulSet))
            if (KubectlHiveOrchestrator.ReadyCount(doc) >= KubectlHiveOrchestrator.MinReady)
            {
                return
            }
            await new Promise(resolve => setTimeout(resolve, this.polling.intervalMs))
        }
        throw new Error(KubectlHiveOrchestrator.DatabaseNotReady + statefulSet)
    }

    private static ReadyCount(doc: any): number
    {
        const n = doc?.[KubectlHiveOrchestrator.StatusKey]?.[KubectlHiveOrchestrator.ReadyReplicasKey]
        return typeof n === 'number' ? n : 0
    }

    private static ServerImage(doc: any): string | undefined
    {
        const spec = KubectlHiveOrchestrator.SpecKey
        const containers: any[] = doc?.[spec]?.[KubectlHiveOrchestrator.TemplateKey]?.[spec]?.[KubectlHiveOrchestrator.ContainersKey] ?? []
        const server = containers.find(c => c?.[KubectlHiveOrchestrator.NameKey] === K8sManifestBuilder.ServerContainerName)
        const image = server?.[KubectlHiveOrchestrator.ImageKey]
        return typeof image === 'string' ? image : undefined
    }
}
