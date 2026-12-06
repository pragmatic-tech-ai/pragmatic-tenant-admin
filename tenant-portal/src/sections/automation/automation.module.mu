// AutomationModule - how agents act in this console, as a ShellModule (agentic identities, Lane C3b). One capability
// (rail entry) backed by AutomationSectionService, which presents the kill switch, the action catalogue (settings <=
// ceiling, per-principal overrides) and the approval lifetimes; its views merge in from AutomationResources. The rail
// hides this section from anyone but a tenant admin (AutomationSectionService.RequiresTenantAdmin).

import AutomationSectionService from "./automation-section-service.js"
import AutomationResources from "./automation.resources.mu.js"

shell module AutomationModule [ Name = "Automation" ] {
    .services: {
        AutomationSectionService
    }

    Capability [ Name = "Automation", Icon = @AutomationIcon, ServiceKey = AutomationSectionService ]

    resources: {
        merge AutomationResources
    }
}
