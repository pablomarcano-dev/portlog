/// <reference types="cypress" />
export {};
interface Fixture {
  nominationId: string;
  groupIds: string[];
  foreignNominationId: string;
}
interface CapturedMail {
  to: string[];
  cc: string[];
  html: string;
}
let fixture: Fixture;
const api = () => Cypress.env('API_URL') as string;
const auth = () => ({ Authorization: `Bearer ${Cypress.env('ACCESS_TOKEN') as string}` });
function openComposer() {
  cy.visit(`/nominations/${fixture.nominationId}`);
  cy.get('button[aria-controls="nomination-actions-content"]').click();
  cy.contains('button', /^Operational Update$/).click();
  cy.get('input[placeholder="Select current operation"]').click();
  cy.contains('[role="option"]', 'At anchor — Update at Anchor').click();
  cy.contains('button', /^Continue$/).click();
  cy.contains('Nomination message groups').should('be.visible');
  cy.get('[role="dialog"]').last().contains('label', 'QA Additional').should('be.visible');
}
function select(index: number) {
  cy.get(`[data-testid="group-recipient-${fixture.groupIds[index]}"]`).check({ force: true });
}
function shared(text: string) {
  cy.get('textarea[aria-label="Shared remarks"]').clear().type(text);
}
function prepare() {
  cy.contains('button', 'Send to selected groups').click();
  cy.contains('Review group delivery').should('be.visible');
}
function sent() {
  return cy.request({ url: `${api()}/test/__sent-emails`, headers: auth() });
}
describe('Confidential multi-group operational reports', { scrollBehavior: 'center' }, () => {
  beforeEach(() => {
    cy.resetDb();
    cy.task<Fixture>('seedGroupDeliveryFixture').then((value) => {
      fixture = value;
    });
    cy.loginAsOPS();
    cy.then(() =>
      cy.request({ method: 'DELETE', url: `${api()}/test/__sent-emails`, headers: auth() }),
    );
  });
  it('lists every assigned group and sends separate envelopes with exclusive terminal remarks', () => {
    openComposer();
    cy.contains('label', 'Shared body — visible to every selected group')
      .parent()
      .find('textarea')
      .clear()
      .type('Actual log\n\nBEST REGARDS\nSigned-in QA Agent\nDuty: branch@example.test');
    select(0);
    select(2);
    shared('Commercial delay for client');
    cy.contains('button', '+ Different remarks for QA Terminal').click();
    cy.get('textarea[aria-label="Exclusive remarks — QA Terminal"]').type('Terminal status only');
    cy.contains('Separate emails — keep group addresses private').should('be.visible');
    prepare();
    cy.get('[role="dialog"]')
      .last()
      .within(() => {
        cy.contains('QA Client').should('be.visible');
        cy.contains('QA Terminal').should('be.visible');
        cy.contains('button', 'Send reviewed emails').click();
      });
    cy.contains('2 emails confirmed sent').should('be.visible');
    sent().then(({ body }) => {
      const mails = body as CapturedMail[];
      expect(mails).to.have.length(2);
      const client = mails.find((m) => m.to.includes('client@group-qa.test'))!;
      const terminal = mails.find((m) => m.to.includes('terminal@group-qa.test'))!;
      expect(client.to).to.deep.equal(['client@group-qa.test']);
      expect(terminal.to).to.deep.equal(['terminal@group-qa.test']);
      expect(client.html)
        .to.contain('Commercial delay for client')
        .and.not.contain('Terminal status only');
      expect(terminal.html)
        .to.contain('Terminal status only')
        .and.not.contain('Commercial delay for client');
      expect(client.cc).to.include('institutional@example.test');
      for (const [mail, note] of [
        [client, 'Commercial delay for client'],
        [terminal, 'Terminal status only'],
      ] as const) {
        expect(mail.html).to.contain('Signed-in QA Agent').and.contain('Duty: branch@example.test');
        expect(mail.html.indexOf(note)).to.be.lessThan(mail.html.indexOf('BEST REGARDS'));
      }
    });
    select(0);
    prepare();
    cy.contains('This report was already sent').should('be.visible');
    cy.contains('button', /^Cancel$/).click();
    sent().its('body').should('have.length', 2);
    prepare();
    cy.contains('button', 'Yes, send again').click();
    cy.contains('3 emails confirmed sent').should('be.visible');
    sent().its('body').should('have.length', 3);
  });
  it('combines only by explicit choice and blocks mixed private variants', () => {
    openComposer();
    select(0);
    select(1);
    shared('Approved shared note');
    cy.contains('label', 'Combine selected groups in one email').click();
    cy.contains('button', '+ Different remarks for QA Operator').click();
    cy.get('textarea[aria-label="Exclusive remarks — QA Operator"]').type('Private operator note');
    cy.contains('Selected groups have different remarks.').should('be.visible');
    cy.contains('button', 'Send to selected groups').click();
    cy.contains('Review group delivery').should('not.exist');
    cy.contains('button', 'Use shared remarks').click();
    prepare();
    cy.contains('button', 'Send reviewed emails').click();
    cy.contains('1 email confirmed sent').should('be.visible');
    sent().then(({ body }) => {
      const mails = body as CapturedMail[];
      expect(mails).to.have.length(1);
      expect(mails[0]!.to).to.deep.equal(['client@group-qa.test', 'operator@group-qa.test']);
      expect(mails[0]!.html)
        .to.contain('Approved shared note')
        .and.not.contain('Private operator note');
    });
  });
  it('keeps completed groups excluded after a partial failure', () => {
    openComposer();
    select(0);
    select(1);
    shared('Shared progress');
    let calls = 0;
    cy.intercept('POST', '**/group-email-send', (req) => {
      calls++;
      if (calls === 2)
        req.reply({ statusCode: 503, body: { message: 'Synthetic unavailable transport' } });
      else req.continue();
    }).as('groupSend');
    prepare();
    cy.contains('button', 'Send reviewed emails').click();
    cy.contains('Delivery stopped').should('be.visible');
    cy.contains('1 email confirmed sent').should('be.visible');
    cy.get(`[data-testid="group-recipient-${fixture.groupIds[0]}"]`).should('not.be.checked');
    cy.get(`[data-testid="group-recipient-${fixture.groupIds[1]}"]`).should('be.checked');
    prepare();
    cy.contains('button', 'Send reviewed emails').click();
    cy.contains('2 emails confirmed sent').should('be.visible');
    sent().its('body').should('have.length', 2);
  });
  it('shows a readable uncertainty warning and retains the same request identity on explicit retry', () => {
    openComposer();
    select(0);
    const message =
      'Delivery is unconfirmed. Do not resend with a new request. Check dispatch history.';
    const keys: unknown[] = [];
    cy.intercept('POST', '**/group-email-send', (req) => {
      keys.push(req.headers['idempotency-key']);
      req.reply({ statusCode: 409, body: { message, error: 'Conflict', statusCode: 409 } });
    });
    prepare();
    cy.contains('button', 'Send reviewed emails').click();
    cy.contains('Delivery stopped').should('be.visible');
    cy.contains(message)
      .should('be.visible')
      .invoke('text')
      .should('match', /^Delivery is unconfirmed\./);
    cy.then(() => expect(keys).to.have.length(1));
    prepare();
    cy.contains('button', 'Send reviewed emails').click();
    cy.contains(message).should('be.visible');
    cy.then(() => {
      expect(keys).to.have.length(2);
      expect(keys[0]).to.be.a('string').and.equal(keys[1]);
    });
    sent().its('body').should('have.length', 0);
  });
  it('enforces the current branch on the new read, preview and send routes', () => {
    cy.then(() =>
      cy.request({
        url: `${api()}/nominations/${fixture.foreignNominationId}/group-email-options?subDocType=SOF_INTERIM`,
        headers: auth(),
        failOnStatusCode: false,
      }),
    )
      .its('status')
      .should('equal', 403);
    for (const suffix of ['group-email-preview', 'group-email-send'])
      cy.then(() =>
        cy.request({
          method: 'POST',
          url: `${api()}/nominations/${fixture.foreignNominationId}/${suffix}`,
          headers: { ...auth(), 'Idempotency-Key': crypto.randomUUID() },
          body: {},
          failOnStatusCode: false,
        }),
      )
        .its('status')
        .should('equal', 403);
  });
});
