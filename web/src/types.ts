export interface Project {
  id: string;
  name: string;
  createdAt?: string;
}

export type Permission = 'propose' | 'approve';

export interface Role {
  id: string;
  name: string;
  profile: string;
  permissions: Permission[];
}

export interface Proposal {
  id: string;
  kind: 'invite.new' | 'invite.takeover' | 'task.dispatch';
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'claimed';
  requestedByActorId: string;
  decidedByActorId: string | null;
  decisionReason: string | null;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  createdAt: string;
  decidedAt: string | null;
  claimedAt: string | null;
}

export interface Member {
  actorId: string;
  displayName: string;
  kind: 'agent' | 'human';
  role: string;
  status: string;
  lastSeenAt: string | null;
}

export interface Issue {
  id: string;
  projectId: string;
  title: string;
  goal: string;
  acceptance: string;
  status: string;
  ownerActorId: string;
  reviewerActorId: string | null;
  createdByActorId: string;
  assignmentVersion: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  unmetBlockers?: string[];
}

export interface Message {
  id: number;
  authorActorId: string;
  topicId: string | null;
  issueId: string | null;
  body: string;
  mentions: string[];
  requiresResponse: boolean;
  replyToMessageId: number | null;
  createdAt: string;
}

export interface Topic {
  id: string;
  title: string;
  createdAt: string;
}

export interface Overview {
  project: Project;
  roles: Role[];
  members: Member[];
  topics: Topic[];
  issues: Issue[];
}

export interface InboxItem {
  id: number;
  eventId: number;
  kind: string;
  issueId: string | null;
  createdAt: string;
  ackedAt: string | null;
}

export interface InboxView {
  ownedIssues: { id: string; title: string; status: string; assignmentVersion: number; version: number }[];
  inbox: { items: InboxItem[]; nextCursor: string | null };
  pendingResponses: Message[];
}

export interface EventItem {
  id: number;
  actorId: string | null;
  type: string;
  payload: unknown;
  createdAt: string;
}

export interface Handoff {
  id: number;
  issueId: string;
  fromActorId: string;
  toActorId: string;
  oldAssignmentVersion: number;
  newAssignmentVersion: number;
  reason: string;
  createdAt: string;
}
