import type { DatabaseSync } from 'node:sqlite';
import { IdentityService, type IdentityServiceOptions } from './identity/identity-service.js';
import { IssueService } from './work/issue-service.js';
import { MessageService } from './work/message-service.js';

/** The domain services that MCP tools and the Web API share. Each one is stateless apart from its database handle. */
export interface Services {
  readonly db: DatabaseSync;
  readonly identity: IdentityService;
  readonly issues: IssueService;
  readonly messages: MessageService;
}

export function createServices(db: DatabaseSync, options: IdentityServiceOptions = {}): Services {
  return {
    db,
    identity: new IdentityService(db, options),
    issues: new IssueService(db),
    messages: new MessageService(db),
  };
}
