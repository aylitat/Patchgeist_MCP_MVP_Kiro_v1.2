import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/client';
import { IdentityService } from '../src/identity/identity-service.js';
import { startHttpHost, type RunningHttpHost } from '../src/mcp/http-host.js';
import { createServices } from '../src/services.js';
import { callTool, connectHttpClient, createTestWorkspace, errorCodeOf, type TestWorkspace, type ToolOutcome } from './helpers/workspace.js';

/**
 * End-to-end through the MCP tool surface. Each chat is its own real SDK client
 * over its own HTTP connection and holds only its own session_capability. None
 * of them shares state with the others, except through the server's database.
 */
describe('T06 MCP collaboration between independent chats', () => {
  let ws: TestWorkspace;
  let host: RunningHttpHost;
  const clients: Client[] = [];

  async function chat(name: string): Promise<Client> {
    const { client } = await connectHttpClient(host.url, name);
    clients.push(client);
    return client;
  }

  before(async () => {
    ws = createTestWorkspace();
    host = await startHttpHost({ db: ws.db });
  });

  after(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    await host.close();
    ws.close();
  });

  it('exposes every T06 tool with strict schemas', async () => {
    const client = await chat('probe');
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'inbox.ack', 'issue.add_dependency', 'issue.create', 'issue.get', 'issue.reply', 'issue.update',
      'proposal.claim', 'proposal.decide', 'proposal.list', 'proposal.request',
      'topic.create', 'topic.get', 'topic.reply', 'workspace.join', 'workspace.members', 'workspace.sync', 'workspace.whoami',
    ]);
    for (const tool of tools) assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
  });

  it('runs the same-model two-chat flow: assign, notice, reply, submit, approve, with history kept per Actor', async () => {
    const leadRole = ws.admin.createRole(ws.projectId, 'Lead', 'Files dispatch proposals.', ['propose']);
    const approverRole = ws.admin.createRole(ws.projectId, 'Approver', 'Approves proposals.', ['approve']);
    const dana = ws.admin.createHumanActor({ projectId: ws.projectId, roleId: approverRole, displayName: 'Dana' });
    const chatA = await chat('chat-A-backend');
    const chatB = await chat('chat-B-frontend');
    const joinA = await callTool(chatA, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: leadRole }).code, mode: 'new', display_name: 'Alice' });
    const joinB = await callTool(chatB, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId }).code, mode: 'new', display_name: 'Bob' });
    assert.equal(joinA.isError, false, joinA.rawText);
    assert.equal(joinB.isError, false, joinB.rawText);
    const capA = joinA.data['session_capability'] as string;
    const capB = joinB.data['session_capability'] as string;
    const actorA = joinA.data['actor_id'] as string;
    const actorB = joinB.data['actor_id'] as string;

    // Assigning work to another Actor is refused by issue.create and goes through an approved proposal.
    const direct = await callTool(chatA, 'issue.create', {
      session_capability: capA,
      owner_actor_id: actorB,
      title: 'Expose /items endpoint',
      goal: 'Frontend needs a paged list of items',
      acceptance: 'GET /items returns 200 with items and next_cursor',
    });
    assert.equal(errorCodeOf(direct), 'scope_denied', 'issue.create cannot assign to another Actor');

    const filed = await callTool(chatA, 'proposal.request', {
      session_capability: capA,
      kind: 'task.dispatch',
      owner_actor_id: actorB,
      title: 'Expose /items endpoint',
      goal: 'Frontend needs a paged list of items',
      acceptance: 'GET /items returns 200 with items and next_cursor',
    });
    assert.equal(filed.isError, false, filed.rawText);
    const deciderOverMcp = await callTool(chatA, 'proposal.decide', { session_capability: capA, proposal_id: filed.data['proposal_id'] as string, decision: 'approve' });
    assert.equal(errorCodeOf(deciderOverMcp), 'scope_denied', 'the requester cannot approve its own proposal');

    const dispatched = createServices(ws.db).proposals.decide({ actorId: dana, proposalId: filed.data['proposal_id'] as string, decision: 'approve' });
    assert.equal(dispatched.status, 'executed');
    const issueId = dispatched.result?.['issue_id'] as string;
    const created = await callTool(chatB, 'issue.get', { session_capability: capB, issue_id: issueId });
    assert.equal(created.isError, false, created.rawText);
    assert.equal(created.data['owner_actor_id'], actorB);
    assert.equal(created.data['created_by_actor_id'], actorA, 'the requester is the creator of the dispatched issue');
    assert.equal(created.data['version'], 1);

    const bobSync = await callTool(chatB, 'workspace.sync', { session_capability: capB });
    const bobInbox = (bobSync.data['inbox'] as { items: { issue_id: string; kind: string }[] }).items;
    assert.ok(bobInbox.some((item) => item.issue_id === issueId && item.kind === 'issue.assigned'), 'the owner receives the assignment');
    assert.ok((bobSync.data['owned_issues'] as { issue_id: string }[]).some((i) => i.issue_id === issueId));

    const aliceSync = await callTool(chatA, 'workspace.sync', { session_capability: capA });
    const aliceInbox = (aliceSync.data['inbox'] as { items: { issue_id: string }[] }).items;
    assert.equal(aliceInbox.some((item) => item.issue_id === issueId), false, 'the creator never sees the owner inbox');

    const bobAcceptsWithoutAssignment = await callTool(chatB, 'issue.update', {
      session_capability: capB,
      issue_id: issueId,
      action: 'accept',
      expected_version: 1,
    });
    assert.equal(bobAcceptsWithoutAssignment.isError, true);
    assert.equal(errorCodeOf(bobAcceptsWithoutAssignment), 'invalid_input', 'owner actions must carry expected_assignment_version');

    const aliceTriesToAccept = await callTool(chatA, 'issue.update', {
      session_capability: capA,
      issue_id: issueId,
      action: 'accept',
      expected_version: 1,
      expected_assignment_version: 1,
    });
    assert.equal(errorCodeOf(aliceTriesToAccept), 'scope_denied', 'only the owner may accept');

    const accepted = await callTool(chatB, 'issue.update', {
      session_capability: capB,
      issue_id: issueId,
      action: 'accept',
      expected_version: 1,
      expected_assignment_version: 1,
    });
    assert.equal(accepted.data['status'], 'in_progress');
    assert.equal(accepted.data['version'], 2);

    const question = await callTool(chatB, 'issue.reply', {
      session_capability: capB,
      issue_id: issueId,
      body: 'Is the cursor opaque or a number?',
      mentions: [actorA],
      requires_response: true,
    });
    assert.equal(question.isError, false, question.rawText);
    const aliceAfterQuestion = await callTool(chatA, 'workspace.sync', { session_capability: capA });
    assert.ok((aliceAfterQuestion.data['pending_responses'] as { message_id: number }[]).some((m) => m.message_id === question.data['message_id']));

    const answer = await callTool(chatA, 'issue.reply', {
      session_capability: capA,
      issue_id: issueId,
      body: 'Opaque string.',
      reply_to_message_id: question.data['message_id'] as number,
    });
    assert.equal(answer.isError, false, answer.rawText);
    const aliceAfterAnswer = await callTool(chatA, 'workspace.sync', { session_capability: capA });
    assert.equal((aliceAfterAnswer.data['pending_responses'] as unknown[]).length, 0, 'the reply closes the request');

    const submitted = await callTool(chatB, 'issue.update', {
      session_capability: capB,
      issue_id: issueId,
      action: 'submit',
      expected_version: accepted.data['version'] as number,
      expected_assignment_version: 1,
    });
    assert.equal(submitted.data['status'], 'review', 'submit is not done');

    const approved = await callTool(chatA, 'issue.update', {
      session_capability: capA,
      issue_id: issueId,
      action: 'approve',
      expected_version: submitted.data['version'] as number,
    });
    assert.equal(approved.data['status'], 'done');

    const view = await callTool(chatB, 'issue.get', { session_capability: capB, issue_id: issueId });
    const thread = view.data['messages'] as { items: { author_actor_id: string }[] };
    assert.deepEqual(thread.items.map((m) => m.author_actor_id), [actorB, actorA], 'each message keeps its author');

    const members = await callTool(chatA, 'workspace.members', { session_capability: capA });
    const names = (members.data['members'] as { display_name: string }[]).map((m) => m.display_name).sort();
    assert.deepEqual(names, ['Alice', 'Bob'], 'the MCP member list shows agents only');
  });

  it('gives a clear error for a stale version, a forged actor field, and a missing capability', async () => {
    const chatA = await chat('chat-A-errors');
    const joinA = await callTool(chatA, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, mode: 'new', display_name: 'Errors' });
    const capA = joinA.data['session_capability'] as string;
    const actorA = joinA.data['actor_id'] as string;
    const issue = await callTool(chatA, 'issue.create', { session_capability: capA, owner_actor_id: actorA, title: 'Mine', goal: 'g', acceptance: 'a' });

    const stale = await callTool(chatA, 'issue.update', { session_capability: capA, issue_id: issue.data['issue_id'] as string, action: 'cancel', expected_version: 99 });
    assert.equal(errorCodeOf(stale), 'version_conflict');

    const forged: ToolOutcome = await callTool(chatA, 'issue.update', {
      session_capability: capA,
      issue_id: issue.data['issue_id'] as string,
      action: 'cancel',
      expected_version: 1,
      actor_id: 'someone-else',
    });
    assert.equal(forged.isError, true, 'an extra actor_id field is refused by the schema');

    const anonymous = await callTool(chatA, 'issue.get', { issue_id: issue.data['issue_id'] as string });
    assert.equal(errorCodeOf(anonymous), 'session_required');

    const unknownCapability = await callTool(chatA, 'workspace.sync', { session_capability: 'pgs_this_capability_was_never_issued' });
    assert.equal(errorCodeOf(unknownCapability), 'unauthorized');
  });

  it('moves an issue to a successor over MCP: the predecessor is refused, the successor can act, and history stays attributed', async () => {
    const chatB = await chat('chat-B-takeover-source');
    const chatC = await chat('chat-C-successor');
    const joinB = await callTool(chatB, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId }).code, mode: 'new', display_name: 'Predecessor' });
    const capB = joinB.data['session_capability'] as string;
    const actorB = joinB.data['actor_id'] as string;
    const creator = ws.admin.join({ inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, displayName: 'Creator' }).actorId;

    const issue = createServices(ws.db).issues.createDispatchedIssue({ actorId: creator, ownerActorId: actorB, title: 'Handover me', goal: 'Goal H', acceptance: 'Acceptance H' });
    const before = await callTool(chatB, 'issue.reply', { session_capability: capB, issue_id: issue.id, body: 'Here is my note before leaving' });
    assert.equal(before.isError, false, before.rawText);

    const invite = ws.admin.createTakeoverInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId, fromActorId: actorB, issueIds: [issue.id] });
    const joinC = await callTool(chatC, 'workspace.join', { invite_code: invite.code, mode: 'takeover', display_name: 'Successor' });
    assert.equal(joinC.isError, false, joinC.rawText);
    const capC = joinC.data['session_capability'] as string;
    const actorC = joinC.data['actor_id'] as string;
    assert.notEqual(actorC, actorB);
    const handoff = (joinC.data['handoff'] as { issues: { issue_id: string; from_actor_id: string; assignment_version: number }[] }).issues;
    assert.deepEqual(handoff.map((h) => [h.issue_id, h.from_actor_id, h.assignment_version]), [[issue.id, actorB, 2]]);

    const predecessorTries = await callTool(chatB, 'issue.update', {
      session_capability: capB,
      issue_id: issue.id,
      action: 'accept',
      expected_version: 2,
      expected_assignment_version: 2,
    });
    assert.equal(errorCodeOf(predecessorTries), 'scope_denied', 'the predecessor cannot act, even with the new number');

    const successorAccepts = await callTool(chatC, 'issue.update', {
      session_capability: capC,
      issue_id: issue.id,
      action: 'accept',
      expected_version: 2,
      expected_assignment_version: 2,
    });
    assert.equal(successorAccepts.isError, false, successorAccepts.rawText);
    assert.equal(successorAccepts.data['owner_actor_id'], actorC);

    const viewForSuccessor = await callTool(chatC, 'issue.get', { session_capability: capC, issue_id: issue.id });
    const items = (viewForSuccessor.data['messages'] as { items: { author_actor_id: string; body: string }[] }).items;
    assert.equal(items[0]?.author_actor_id, actorB, 'the predecessor note keeps its original author');
    assert.equal(items[0]?.body, 'Here is my note before leaving');
  });

  it('keeps topics and their messages usable over MCP, with mentions and response requests', async () => {
    const chatA = await chat('chat-A-topic');
    const chatB = await chat('chat-B-topic');
    const capA = (await callTool(chatA, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code, mode: 'new', display_name: 'TopicA' })).data['session_capability'] as string;
    const joinB = await callTool(chatB, 'workspace.join', { invite_code: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.frontendRoleId }).code, mode: 'new', display_name: 'TopicB' });
    const capB = joinB.data['session_capability'] as string;
    const actorA = (await callTool(chatA, 'workspace.whoami', { session_capability: capA })).data['actor_id'] as string;

    const topic = await callTool(chatA, 'topic.create', { session_capability: capA, title: 'Pagination shape', channel: 'api' });
    assert.equal(topic.isError, false, topic.rawText);
    const topicId = topic.data['topic_id'] as string;

    for (let i = 0; i < 3; i += 1) {
      await callTool(chatB, 'topic.reply', { session_capability: capB, topic_id: topicId, body: `Note ${i}` });
    }
    const asked = await callTool(chatB, 'topic.reply', {
      session_capability: capB,
      topic_id: topicId,
      body: 'Which one do you prefer?',
      mentions: [actorA],
      requires_response: true,
    });
    assert.equal(asked.isError, false, asked.rawText);

    const page1 = await callTool(chatA, 'topic.get', { session_capability: capA, topic_id: topicId, limit: 2 });
    const page1Data = page1.data['messages'] as { items: unknown[]; next_cursor: string | null };
    assert.equal(page1Data.items.length, 2);
    assert.notEqual(page1Data.next_cursor, null);
    const page2 = await callTool(chatA, 'topic.get', { session_capability: capA, topic_id: topicId, limit: 5, cursor: page1Data.next_cursor ?? undefined });
    assert.equal((page2.data['messages'] as { items: unknown[] }).items.length, 2);

    const sync = await callTool(chatA, 'workspace.sync', { session_capability: capA });
    assert.ok((sync.data['pending_responses'] as { message_id: number }[]).some((m) => m.message_id === asked.data['message_id']));

    const outsider = await callTool(chatA, 'topic.get', { session_capability: capA, topic_id: 'no-such-topic' });
    assert.equal(errorCodeOf(outsider), 'not_found');
  });
});
