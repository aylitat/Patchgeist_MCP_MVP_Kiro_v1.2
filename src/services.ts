import type { DatabaseSync } from 'node:sqlite';
import { IdentityService, type IdentityServiceOptions } from './identity/identity-service.js';
import { IssueService } from './work/issue-service.js';
import { MessageService } from './work/message-service.js';
import { ProposalService } from './work/proposal-service.js';

/** The domain services that MCP tools and the Web API share. Each one is stateless apart from its database handle. */
export interface Services {
  readonly db: DatabaseSync;
  readonly identity: IdentityService;
  readonly issues: IssueService;
  readonly messages: MessageService;
  readonly proposals: ProposalService;
}

export function createServices(db: DatabaseSync, options: IdentityServiceOptions = {}): Services {
  const identity = new IdentityService(db, options);
  const issues = new IssueService(db);
  return {
    db,
    identity,
    issues,
    messages: new MessageService(db),
    proposals: new ProposalService(db, identity, issues),
  };
}
