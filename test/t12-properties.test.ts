import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { DomainError } from '../src/identity/errors.js';
import { assertExecutionRight } from '../src/work/assignment.js';
import { createServices, type Services } from '../src/services.js';
import { createTestWorkspace, type TestWorkspace } from './helpers/workspace.js';

/**
 * Property-based checks for the ownership gate. Every write that depends on ownership
 * calls assertExecutionRight inside its transaction, so its rule must hold for every
 * combination of caller and assignment version, not only for the cases we thought of.
 */
describe('T12 properties: ownership gate grants execution only to the current owner at the current assignment version', () => {
  let ws: TestWorkspace;
  let s: Services;
  let owner: string;
  let other: string;
  let issueId: string;
  let currentVersion: number;

  before(() => {
    ws = createTestWorkspace();
    s = createServices(ws.db);
    owner = ws.admin.join({
      inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code,
      displayName: 'Owner',
    }).actorId;
    other = ws.admin.join({
      inviteCode: ws.admin.createInvitation({ projectId: ws.projectId, roleId: ws.backendRoleId }).code,
      displayName: 'Other',
    }).actorId;
    issueId = s.issues.createIssue({ actorId: owner, ownerActorId: owner, title: 'Gate', goal: 'g', acceptance: 'a' }).id;
    currentVersion = (ws.db.prepare('SELECT assignment_version AS v FROM issues WHERE id = ?').get(issueId) as { v: number }).v;
  });

  after(() => {
    ws.close();
  });

  it('for any caller and any presented version, the gate matches the model', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('owner', 'other', 'nobody'),
        fc.integer({ min: 0, max: 5 }),
        (who, presented) => {
          const actorId = who === 'owner' ? owner : who === 'other' ? other : 'no-such-actor';
          const expected: 'ok' | 'scope_denied' | 'stale_assignment' =
            actorId !== owner ? 'scope_denied' : presented !== currentVersion ? 'stale_assignment' : 'ok';
          let actual: 'ok' | 'scope_denied' | 'stale_assignment';
          try {
            assertExecutionRight(ws.db, issueId, actorId, presented);
            actual = 'ok';
          } catch (error) {
            assert.ok(error instanceof DomainError, 'only domain errors are expected');
            assert.ok(error.code === 'scope_denied' || error.code === 'stale_assignment', `unexpected code ${error.code}`);
            actual = error.code;
          }
          assert.equal(actual, expected, `who=${who} presented=${presented} current=${currentVersion}`);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('an unknown issue is never granted, whatever the caller and version', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), fc.integer({ min: 0, max: 5 }), (unknownId, presented) => {
        fc.pre(unknownId !== issueId);
        assert.throws(
          () => assertExecutionRight(ws.db, unknownId, owner, presented),
          (error: unknown) => error instanceof DomainError && error.code === 'not_found',
        );
      }),
      { numRuns: 100 },
    );
  });
});
