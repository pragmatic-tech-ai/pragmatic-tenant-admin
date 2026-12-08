// agent-approvals.resources.mu - the Agent approvals section's views (Lane C3b).
//
// AgentApprovalsPageViewModel (the requests agents queued for a Supervised action) and
// AgentApprovalDetailPageViewModel are presented full-width in the shell's content region, matched implicitly by type.
// The tenant admin approves (one click, confirmed) or refuses (with a reason) from the list rows; a status filter
// narrows the list. The detail is read-only. The two dialogs render inside the shell's dialog surface.

import AgentApprovalsPageViewModel from "./agent-approvals-page-view-model.js"
import AgentApprovalRowViewModel from "./agent-approvals-page-view-model.js"
import AgentApprovalDetailPageViewModel from "./agent-approval-detail-page-view-model.js"
import ApproveAgentApprovalDialogViewModel from "./approve-agent-approval-dialog-view-model.js"
import RefuseAgentApprovalDialogViewModel from "./refuse-agent-approval-dialog-view-model.js"

resources AgentApprovalsResources {
    DataTemplate [ DataType = AgentApprovalsPageViewModel ] {
        DockPanel [ Margin = (24,20,24,20) ] {
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Margin = (0,0,0,16) ] {
                TextBlock [ Text = "Agent approvals", Style = @H3, Foreground = @Fg0 ]
                TextBlock [ Text = "Requests your agents queued for a supervised action in this console. Review each one, then approve or refuse it; an approved request runs once, when the agent sends it again.",
                            Style = @Body, Foreground = @Fg2, TextWrapping = Wrap, Margin = (0,4,0,0) ]
            }

            StackPanel [ DockPanel.Dock = Top, Orientation = Horizontal, Margin = (0,0,0,12) ] {
                TextBlock [ Text = "Status", Style = @UiCaption, Foreground = @Fg2, VerticalAlignment = Center, Margin = (0,0,8,0) ]
                ComboBox [ ItemsSource = $StatusOptions, SelectedItem = $SelectedStatusOption, Width = 180 ]
            }

            TextBlock [ DockPanel.Dock = Top, Text = $NoticeText, Foreground = @StateWarningInk, TextWrapping = Wrap,
                        Margin = (0,0,0,8), Visibility = $NoticeText << ToVisibility ]
            TextBlock [ DockPanel.Dock = Top, Text = $CommandErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap,
                        Margin = (0,0,0,8), Visibility = $CommandErrorText << ToVisibility ]

            TextBlock [ DockPanel.Dock = Top, Text = "Loading the agent requests...", Foreground = @Fg2,
                        Visibility = $IsLoading << ToVisibility ]
            TextBlock [ DockPanel.Dock = Top, Text = "No agent requests match this filter. A supervised action an agent asks for appears here.",
                        Foreground = @Fg2, TextWrapping = Wrap, Visibility = $IsEmpty << ToVisibility ]
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Visibility = $IsError << ToVisibility ] {
                TextBlock [ Text = "Could not load the agent requests.", Foreground = @StateDangerInk ]
                TextBlock [ Text = $ErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap ]
            }
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Visibility = $IsDenied << ToVisibility ] {
                TextBlock [ Text = "You don't have access to agent approvals", Style = @UiLabel, Foreground = @Fg0 ]
                StackPanel [ Orientation = Horizontal, Margin = (0,4,0,0) ] {
                    TextBlock [ Text = "Only a tenant admin resolves them. Ask", Foreground = @Fg2, Margin = (0,0,4,0) ]
                    TextBlock [ Text = $OwnerContact, Foreground = @Fg1 ]
                }
            }

            ScrollViewer [ HorizontalScrollEnabled = false, Visibility = $IsPopulated << ToVisibility ] {
                DataGrid [ HorizontalAlignment = Stretch, ItemsSource = $Rows ] {
                    Columns {
                        DataGridTemplateColumn [ Header = "Action",    MinWidth = 160, CellTemplate = @AgentApprovalActionCell ]
                        DataGridTextColumn     [ Header = "Request",   MinWidth = 220, BindingPath = "MethodPathLabel" ]
                        DataGridTextColumn     [ Header = "Submitted", MinWidth = 140, BindingPath = "SubmittedLabel" ]
                        DataGridTextColumn     [ Header = "Expires",   MinWidth = 140, BindingPath = "ExpiresLabel" ]
                        DataGridTextColumn     [ Header = "Status",    MinWidth = 90,  BindingPath = "StatusLabel" ]
                        DataGridTemplateColumn [ Header = "",          MinWidth = 180, CellTemplate = @AgentApprovalResolveCell ]
                    }
                }
            }
        }
    }

    // The action opens the approval's detail.
    DataTemplate x:key="AgentApprovalActionCell" [ DataType = AgentApprovalRowViewModel ] {
        Button [ Variant = Ghost, Command = $OpenCommand, HorizontalAlignment = Left ] {
            TextBlock [ Text = $ActionLabel, Style = @UiLabel ]
        }
    }

    // Approve / Refuse, offered only while the approval is pending.
    DataTemplate x:key="AgentApprovalResolveCell" [ DataType = AgentApprovalRowViewModel ] {
        StackPanel [ Orientation = Horizontal, HorizontalAlignment = Right, Visibility = $IsPending << ToVisibility ] {
            Button [ Variant = Primary, Command = $ApproveCommand, Margin = (0,0,8,0) ] {
                TextBlock [ Text = "Approve" ]
            }
            Button [ Variant = Danger, Command = $RefuseCommand ] {
                TextBlock [ Text = "Refuse" ]
            }
        }
    }

    DataTemplate [ DataType = AgentApprovalDetailPageViewModel ] {
        DockPanel [ Margin = (24,20,24,20) ] {
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Margin = (0,0,0,16) ] {
                Button [ Variant = Ghost, Command = $BackCommand, HorizontalAlignment = Left, Margin = (0,0,0,8) ] {
                    TextBlock [ Text = "Back" ]
                }
                TextBlock [ Text = $ActionLabel, Style = @H3, Foreground = @Fg0 ]
                TextBlock [ Text = $StatusLabel, Foreground = @Fg1, Margin = (0,4,0,0) ]
            }

            TextBlock [ DockPanel.Dock = Top, Text = "Loading the agent request...", Foreground = @Fg2,
                        Visibility = $IsLoading << ToVisibility ]
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Visibility = $IsError << ToVisibility ] {
                TextBlock [ Text = "Could not load the agent request.", Foreground = @StateDangerInk ]
                TextBlock [ Text = $ErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap ]
            }
            StackPanel [ DockPanel.Dock = Top, Orientation = Vertical, Visibility = $IsDenied << ToVisibility ] {
                TextBlock [ Text = "You don't have access to agent approvals", Style = @UiLabel, Foreground = @Fg0 ]
            }

            TextBlock [ DockPanel.Dock = Top, Text = $NoticeText, Foreground = @StateWarningInk, TextWrapping = Wrap, Margin = (0,0,0,12),
                        Visibility = $NoticeText << ToVisibility ]
            TextBlock [ DockPanel.Dock = Top, Text = $CommandErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap, Margin = (0,0,0,12),
                        Visibility = $CommandErrorText << ToVisibility ]
            StackPanel [ DockPanel.Dock = Top, Orientation = Horizontal, Margin = (0,0,0,12), Visibility = $ShowsDecision << ToVisibility ] {
                Button [ Variant = Primary, Command = $ApproveCommand, Margin = (0,0,8,0) ] {
                    TextBlock [ Text = "Approve" ]
                }
                Button [ Variant = Danger, Command = $RefuseCommand ] {
                    TextBlock [ Text = "Refuse" ]
                }
            }

            Border [ DockPanel.Dock = Top, Style = @TenantPanel, Visibility = $HasApproval << ToVisibility ] {
                StackPanel [ Orientation = Vertical ] {
                    TextBlock [ Text = "Request", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $MethodPathLabel, Style = @Code, Foreground = @Fg0, TextWrapping = Wrap, Margin = (0,0,0,10) ]
                    TextBlock [ Text = "Preview (secrets redacted)", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $Preview, Style = @Code, Foreground = @Fg0, TextWrapping = Wrap, Margin = (0,0,0,10) ]
                    TextBlock [ Text = "Submitted", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $SubmittedLabel, Style = @Code, Foreground = @Fg0, Margin = (0,0,0,10) ]
                    TextBlock [ Text = "Expires", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $ExpiresLabel, Style = @Code, Foreground = @Fg0 ]
                }
            }

            Border [ DockPanel.Dock = Top, Style = @TenantPanel, Margin = (0,12,0,0), Visibility = $IsResolved << ToVisibility ] {
                StackPanel [ Orientation = Vertical ] {
                    TextBlock [ Text = "Resolved by", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $ResolvedByLabel, Foreground = @Fg0, Margin = (0,0,0,10) ]
                    TextBlock [ Text = "Resolved at", Style = @UiCaption, Foreground = @Fg2 ]
                    TextBlock [ Text = $ResolvedAtLabel, Style = @Code, Foreground = @Fg0 ]
                    TextBlock [ Text = "Reason", Style = @UiCaption, Foreground = @Fg2, Margin = (0,10,0,0), Visibility = $HasReason << ToVisibility ]
                    TextBlock [ Text = $ReasonLabel, Foreground = @Fg0, TextWrapping = Wrap, Visibility = $HasReason << ToVisibility ]
                }
            }
        }
    }

    DataTemplate [ DataType = ApproveAgentApprovalDialogViewModel ] {
        StackPanel [ Orientation = Vertical, Margin = (0,4,0,0) ] {
            TextBlock [ Text = "Approve this request? The agent then runs exactly this request, once.",
                        TextWrapping = Wrap, Foreground = @Fg1, Margin = (0,0,0,12) ]
            TextBlock [ Text = $ErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap, Margin = (0,0,0,12),
                        Visibility = $ErrorText << ToVisibility ]
            StackPanel [ Orientation = Horizontal, HorizontalAlignment = Right ] {
                Button [ Variant = Secondary, Command = $CancelCommand, Margin = (0,0,8,0) ] {
                    TextBlock [ Text = "Cancel" ]
                }
                Button [ Variant = Primary, Command = $ConfirmCommand ] {
                    TextBlock [ Text = "Approve" ]
                }
            }
        }
    }

    DataTemplate [ DataType = RefuseAgentApprovalDialogViewModel ] {
        StackPanel [ Orientation = Vertical, Margin = (0,4,0,0) ] {
            TextBlock [ Text = "Say why you refuse this request (1-500 characters). The agent sees that it was refused.",
                        TextWrapping = Wrap, Foreground = @Fg2, Margin = (0,0,0,12) ]
            TextBlock [ Text = "Reason", Style = @UiCaption, Foreground = @Fg2, Margin = (0,0,0,4) ]
            TextBox [ UsesNativeInput = true, Text = $Reason, Placeholder = "e.g. not during the release freeze", Margin = (0,0,0,12) ]
            TextBlock [ Text = $ErrorText, Foreground = @StateDangerInk, TextWrapping = Wrap, Margin = (0,0,0,12),
                        Visibility = $ErrorText << ToVisibility ]
            StackPanel [ Orientation = Horizontal, HorizontalAlignment = Right ] {
                Button [ Variant = Secondary, Command = $CancelCommand, Margin = (0,0,8,0) ] {
                    TextBlock [ Text = "Cancel" ]
                }
                Button [ Variant = Danger, Command = $ConfirmCommand ] {
                    TextBlock [ Text = "Refuse" ]
                }
            }
        }
    }
}
