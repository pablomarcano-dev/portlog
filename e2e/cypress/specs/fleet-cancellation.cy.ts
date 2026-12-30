/// <reference types="cypress" />

export {};

describe('Fleet Manager cancellation', () => {
  it('denies the agent and lets Fleet Manager cancel with an audited reason', () => {
    cy.resetDb();
    cy.task<{ nominationId: string }>('seedNiPreviewFixture').then(({ nominationId }) => {
      const url = `${Cypress.env('API_URL') as string}/nominations/${nominationId}`;
      cy.loginAsOPS();
      cy.visit(`/nominations/${nominationId}`);
      cy.contains('h1', 'MV E2E Nomination').should('be.visible');
      cy.contains('button', /^Cancel Nomination$/).should('not.exist');
      cy.then(() =>
        cy.request({
          method: 'POST',
          url: `${url}/transition`,
          headers: { Authorization: `Bearer ${Cypress.env('ACCESS_TOKEN') as string}` },
          body: { toStatus: 'CANCELLED', reason: 'Forbidden agent attempt' },
          failOnStatusCode: false,
        }),
      )
        .its('status')
        .should('equal', 403);

      cy.login('fleet@portlog.local', 'portlog_admin_dev');
      cy.visit(`/nominations/${nominationId}`);
      cy.contains('button', /^Cancel Nomination$/).click();
      cy.contains('button', 'Confirm Cancellation').click();
      cy.contains('A reason is required when cancelling.').should('be.visible');
      cy.get('textarea[placeholder="Provide a reason..."]').type('Synthetic duplicate voyage');
      cy.intercept('POST', `**/nominations/${nominationId}/transition`).as('cancel');
      cy.contains('button', 'Confirm Cancellation').click();
      cy.wait('@cancel').its('response.statusCode').should('equal', 201);
      cy.contains('button', /^Cancel Nomination$/).should('not.exist');
      cy.then(() =>
        cy.request({
          url,
          headers: { Authorization: `Bearer ${Cypress.env('ACCESS_TOKEN') as string}` },
        }),
      ).then(({ body }) => {
        const nomination = body as {
          status: string;
          statusHistory: { toStatus: string; reason: string }[];
        };
        expect(nomination.status).to.equal('CANCELLED');
        expect(
          nomination.statusHistory.filter((row) => row.toStatus === 'CANCELLED'),
        ).to.have.length(1);
        expect(
          nomination.statusHistory.some((row) => row.reason === 'Synthetic duplicate voyage'),
        ).to.equal(true);
        expect(
          nomination.statusHistory.some((row) => row.reason === 'Forbidden agent attempt'),
        ).to.equal(false);
      });
    });
  });
});
