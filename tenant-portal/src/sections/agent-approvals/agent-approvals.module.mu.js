import { AgentApprovalsSectionService } from "./agent-approvals-section-service.js";
import { AgentApprovalsResources } from "./agent-approvals.resources.mu.js";
import { Capability, ShellModule } from "@pragmatic-tech-ai/mural/framework/shell/module.js";
import { DynamicResource, ServiceProvider } from "@pragmatic-tech-ai/mural/runtime";

export const AgentApprovalsModule = (() => {
    const _shellModule0 = new ShellModule();
    _shellModule0.set_property_value(ShellModule.NameKey, "Agent approvals");
    _shellModule0.AddRegistration(ServiceProvider.tokenFor(AgentApprovalsSectionService), (p) => new AgentApprovalsSectionService(p), 'singleton');
    const _capability1 = new Capability();
    _capability1.set_property_value(Capability.NameKey, "Agent approvals");
    _capability1.set_property_value(Capability.IconKey, DynamicResource(_capability1, "AgentApprovalsIcon"));
    _capability1.set_property_value(Capability.ServiceKeyKey, AgentApprovalsSectionService);
    _shellModule0.AddChild(_capability1);
    const _rd2 = _shellModule0.Resources;
    for (const [_k, _v] of AgentApprovalsResources.Clone().Entries()) _rd2.Set(_k, _v);
    return _shellModule0;
})();
