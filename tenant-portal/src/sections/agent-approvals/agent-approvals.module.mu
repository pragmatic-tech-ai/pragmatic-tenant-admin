// AgentApprovalsModule - the requests this console's agents queued, as a ShellModule (agentic identities, Lane C3b).
// One capability (rail entry) backed by AgentApprovalsSectionService, which presents the agent approval list and one
// approval's detail; its views merge in from AgentApprovalsResources. Not the Approvals section (the platform's
// intents for this hive). The rail hides this section from anyone but a tenant admin
// (AgentApprovalsSectionService.RequiresTenantAdmin).

import AgentApprovalsSectionService from "./agent-approvals-section-service.js"
import AgentApprovalsResources from "./agent-approvals.resources.mu.js"

shell module AgentApprovalsModule [ Name = "Agent approvals" ] {
    .services: {
        AgentApprovalsSectionService
    }

    Capability [ Name = "Agent approvals", Icon = @AgentApprovalsIcon, ServiceKey = AgentApprovalsSectionService ]

    resources: {
        merge AgentApprovalsResources
    }
}
