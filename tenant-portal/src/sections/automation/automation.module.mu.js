import { AutomationSectionService } from "./automation-section-service.js";
import { AutomationResources } from "./automation.resources.mu.js";
import { Capability, ShellModule } from "@pragmatic-tech-ai/mural/framework/shell/module.js";
import { DynamicResource, ServiceProvider } from "@pragmatic-tech-ai/mural/runtime";

export const AutomationModule = (() => {
    const _shellModule0 = new ShellModule();
    _shellModule0.set_property_value(ShellModule.NameKey, "Automation");
    _shellModule0.AddRegistration(ServiceProvider.tokenFor(AutomationSectionService), (p) => new AutomationSectionService(p), 'singleton');
    const _capability1 = new Capability();
    _capability1.set_property_value(Capability.NameKey, "Automation");
    _capability1.set_property_value(Capability.IconKey, DynamicResource(_capability1, "AutomationIcon"));
    _capability1.set_property_value(Capability.ServiceKeyKey, AutomationSectionService);
    _shellModule0.AddChild(_capability1);
    const _rd2 = _shellModule0.Resources;
    for (const [_k, _v] of AutomationResources.Clone().Entries()) _rd2.Set(_k, _v);
    return _shellModule0;
})();
