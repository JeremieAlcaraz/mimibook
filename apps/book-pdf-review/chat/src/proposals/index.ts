export {
  PROPOSAL_SCHEMA_VERSION,
  proposalActionNameSchema,
  proposalActionSchema,
  proposalApprovalSchema,
  proposalPreviewSchema,
  proposalProblemSchema,
  proposalPublicationSchema,
  proposalSchema,
  proposalStatusSchema,
  proposalTransitionSchema,
  type Proposal,
  type ProposalAction,
  type ProposalPreview,
  type ProposalStatus,
  type ProposalTransition,
} from "./schema.js";

export {
  ProposalConflictError,
  ProposalNotFoundError,
  ProposalPermissionError,
  ProposalService,
  ProposalServiceError,
  type CreateProposalInput,
  type ProposalCreationOutcome,
  type ProposalServiceOptions,
  type ProposalStorePort,
  type ProposalTransitionOutcome,
} from "./service.js";

export {
  ProposalExecutionCoordinator,
  type ProposalExecution,
  type ProposalExecutionCoordinatorOptions,
  type ProposalToolLifecycle,
} from "./execution.js";

export {
  ProposalPublicationCoordinator,
  type AcceptProposalInput,
  type ProposalPublicationOutcome,
} from "./publication.js";

export {
  ProposalPreviewError,
  ProposalPreviewService,
  type ProposalPreviewArtifact,
  type ProposalPreviewView,
} from "./preview.js";

export {
  FakeProposalWorkspace,
  MAX_PROPOSAL_DIFF_BYTES,
  ProposalWorkspaceError,
  UnixProposalWorkspace,
  proposalWorkspaceRevisionSchema,
  type PrepareProposalWorkspaceInput,
  type PublishProposalWorkspaceInput,
  type ProposalWorkspaceContext,
  type ProposalWorkspacePublication,
  type ProposalWorkspacePort,
  type ProposalWorkspaceRevision,
  type UnixProposalWorkspaceOptions,
} from "./workspace.js";
