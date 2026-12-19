/**
 * C2 session authority for SQLite Essai.
 * One coordinator owns admission, tickets, and the first external handoff.
 * A ticket is invalid before any effect once a transition has won.
 * This module stays off the guest probe startup graph.
 */

import { randomBytes } from 'node:crypto';

export type SessionIdentity = {
  installationId: string;
  launchId: string;
  owner: string;
  spaceId: string;
  generation: string;
  epoch: number;
};

export type ArtifactRef = {
  artifactId: string;
  channel: string;
  bytes: number;
  sha256: string;
};

export type HandoffTicket = {
  readonly id: string;
  readonly identity: Readonly<SessionIdentity>;
  readonly artifact: Readonly<ArtifactRef>;
  readonly consumed: boolean;
};

export type SessionState = 'closed' | 'open' | 'transitioning';

function freezeTicket(ticket: {
  id: string;
  identity: SessionIdentity;
  artifact: ArtifactRef;
  consumed: boolean;
}): HandoffTicket {
  return Object.freeze({
    id: ticket.id,
    identity: Object.freeze({ ...ticket.identity }),
    artifact: Object.freeze({ ...ticket.artifact }),
    consumed: ticket.consumed,
  });
}

function assertArtifact(artifact: ArtifactRef): void {
  if (!artifact.artifactId || !artifact.channel) throw new Error('sqlitepreview_ticket_artifact');
  if (!Number.isInteger(artifact.bytes) || artifact.bytes < 0) throw new Error('sqlitepreview_ticket_artifact');
  if (!/^[0-9a-f]{64}$/.test(artifact.sha256)) throw new Error('sqlitepreview_ticket_artifact');
}

export class SessionAuthority {
  private state: SessionState = 'closed';
  private identity: SessionIdentity | null = null;
  private epoch = 0;
  private tickets = new Map<string, { id: string; identity: SessionIdentity; artifact: ArtifactRef; consumed: boolean }>();
  private handoffLease: string | null = null;
  private pending: SessionIdentity | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly launchNonce = randomBytes(8).toString('hex');
  private seq = 0;

  private serialize<T>(work: () => Promise<T> | T): Promise<T> {
    const run = this.chain.then(work);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  snapshot(): { state: SessionState; identity: SessionIdentity | null; epoch: number } {
    return {
      state: this.state,
      identity: this.identity ? { ...this.identity } : null,
      epoch: this.epoch,
    };
  }

  open(identity: Omit<SessionIdentity, 'epoch'>): Promise<SessionIdentity> {
    return this.serialize(() => {
      if (this.handoffLease || this.state === 'transitioning' || this.state === 'open') {
        throw new Error('sqlitepreview_session_barrier');
      }
      this.epoch += 1;
      this.identity = { ...identity, epoch: this.epoch };
      this.state = 'open';
      this.tickets.clear();
      this.pending = null;
      return { ...this.identity };
    });
  }

  close(): Promise<void> {
    return this.serialize(() => {
      if (this.handoffLease || this.state === 'transitioning') {
        throw new Error('sqlitepreview_session_barrier');
      }
      this.state = 'closed';
      this.identity = null;
      this.tickets.clear();
      this.pending = null;
    });
  }

  issueTicket(artifact: ArtifactRef): Promise<HandoffTicket> {
    return this.serialize(() => {
      if (this.state !== 'open' || !this.identity) throw new Error('sqlitepreview_session_closed');
      assertArtifact(artifact);
      this.seq += 1;
      const ticket = {
        id: `ticket-${this.launchNonce}-${this.seq}`,
        identity: { ...this.identity },
        artifact: { ...artifact },
        consumed: false,
      };
      this.tickets.set(ticket.id, ticket);
      return freezeTicket(ticket);
    });
  }

  /** First external effect. Refuses a stale ticket and holds the only lease until release. */
  beginHandoff(ticketId: string): Promise<HandoffTicket> {
    return this.serialize(() => {
      if (this.handoffLease) throw new Error('sqlitepreview_handoff_busy');
      const ticket = this.tickets.get(ticketId);
      if (!ticket || ticket.consumed || this.state !== 'open' || !this.identity) {
        throw new Error('sqlitepreview_ticket_refused');
      }
      if (
        ticket.identity.epoch !== this.identity.epoch ||
        ticket.identity.owner !== this.identity.owner ||
        ticket.identity.spaceId !== this.identity.spaceId ||
        ticket.identity.launchId !== this.identity.launchId ||
        ticket.identity.generation !== this.identity.generation ||
        ticket.identity.installationId !== this.identity.installationId
      ) {
        throw new Error('sqlitepreview_ticket_stale');
      }
      ticket.consumed = true;
      this.handoffLease = ticket.id;
      return freezeTicket(ticket);
    });
  }

  releaseHandoff(ticketId: string): Promise<void> {
    return this.serialize(() => {
      if (this.handoffLease !== ticketId) throw new Error('sqlitepreview_handoff_mismatch');
      this.handoffLease = null;
      if (this.pending) this.publishPending();
    });
  }

  requestTransition(next: Omit<SessionIdentity, 'epoch'> & { launchId?: string }): Promise<SessionIdentity | null> {
    return this.serialize(() => {
      if (!this.identity) throw new Error('sqlitepreview_session_closed');
      if (this.state === 'transitioning') throw new Error('sqlitepreview_transition_pending');
      this.state = 'transitioning';
      for (const ticket of this.tickets.values()) ticket.consumed = true;
      this.epoch += 1;
      this.pending = {
        installationId: next.installationId,
        launchId: next.launchId ?? this.identity.launchId,
        owner: next.owner,
        spaceId: next.spaceId,
        generation: next.generation,
        epoch: this.epoch,
      };
      if (this.handoffLease) return null;
      const published = this.publishPending();
      return { ...published };
    });
  }

  private publishPending(): SessionIdentity {
    if (!this.pending) throw new Error('sqlitepreview_transition_missing');
    this.identity = this.pending;
    this.pending = null;
    this.tickets.clear();
    this.state = 'open';
    return this.identity;
  }
}
