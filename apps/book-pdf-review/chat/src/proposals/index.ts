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
  FakeProposalWorkspace,
  proposalWorkspaceRevisionSchema,
  type PrepareProposalWorkspaceInput,
  type ProposalWorkspacePort,
  type ProposalWorkspaceRevision,
} from "./workspace.js";
