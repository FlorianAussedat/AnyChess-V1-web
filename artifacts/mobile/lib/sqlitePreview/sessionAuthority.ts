/**
 * C2 session authority for SQLite Essai.
 * One coordinator owns admission, tickets, and the first external handoff.
 * A ticket is invalid before any effect once a transition has won.
 */

export type SessionIdentity = {
  installationId: string;
  launchId: string;
  owner: string;
  spaceId: string;
  generation: string;
  epoch: number;
};

export type HandoffTicket = {
  id: string;
  identity: SessionIdentity;
  artifactId: string;
  consumed: boolean;
};

export type SessionState = 'closed' | 'open' | 'transitioning';

export class SessionAuthority {
  private state: SessionState = 'closed';
  private identity: SessionIdentity | null = null;
  private epoch = 0;
  private tickets = new Map<string, HandoffTicket>();
  private handoffLease: string | null = null;
  private pending: SessionIdentity | null = null;
  private chain: Promise<void> = Promise.resolve();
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
    return { state: this.state, identity: this.identity, epoch: this.epoch };
  }

  open(identity: Omit<SessionIdentity, 'epoch'>): Promise<SessionIdentity> {
    return this.serialize(() => {
      this.epoch += 1;
      this.identity = { ...identity, epoch: this.epoch };
      this.state = 'open';
      this.tickets.clear();
      this.handoffLease = null;
      this.pending = null;
      return this.identity;
    });
  }

  issueTicket(artifactId: string): Promise<HandoffTicket> {
    return this.serialize(() => {
      if (this.state !== 'open' || !this.identity) throw new Error('sqlitepreview_session_closed');
      this.seq += 1;
      const ticket: HandoffTicket = {
        id: `ticket-${this.seq}`,
        identity: { ...this.identity },
        artifactId,
        consumed: false,
      };
      this.tickets.set(ticket.id, ticket);
      return ticket;
    });
  }

  /** First external effect. Refuses a stale ticket and holds the lease until release. */
  beginHandoff(ticketId: string): Promise<HandoffTicket> {
    return this.serialize(() => {
      const ticket = this.tickets.get(ticketId);
      if (!ticket || ticket.consumed || this.state !== 'open' || !this.identity) {
        throw new Error('sqlitepreview_ticket_refused');
      }
      if (
        ticket.identity.epoch !== this.identity.epoch ||
        ticket.identity.owner !== this.identity.owner ||
        ticket.identity.spaceId !== this.identity.spaceId ||
        ticket.identity.launchId !== this.identity.launchId ||
        ticket.identity.generation !== this.identity.generation
      ) {
        throw new Error('sqlitepreview_ticket_stale');
      }
      ticket.consumed = true;
      this.handoffLease = ticket.id;
      return ticket;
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
      return this.publishPending();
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
