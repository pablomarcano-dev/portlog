/// <reference types="cypress" />
export {};

describe('Fleet Manager nomination visibility across branches', () => {
  it('keeps another branch SN visible after refresh and login, and explains an explicit branch filter', () => {
    cy.resetDb();
    cy.task<{ shipParticularId: string; primaryBranchId: string; otherBranchId: string }>(
      'seedFleetBranchFixture',
    ).then(({ shipParticularId, primaryBranchId, otherBranchId }) => {
      const api = Cypress.env('API_URL') as string;
      const headers = () => ({ Authorization: `Bearer ${Cypress.env('ACCESS_TOKEN') as string}` });
      let nominationId: string;
      cy.login('fleet@portlog.local', 'portlog_admin_dev');
      cy.get('input[aria-label="Current branch"]:visible').should('have.value', 'All branches');
      cy.then(() =>
        cy.request({
          method: 'POST',
          url: `${api}/nominations`,
          headers: headers(),
          body: {
            shipParticularId,
            branchId: otherBranchId,
            voyageNumber: 'QA-CROSS-BRANCH',
            dateNominated: new Date().toISOString(),
            nominationType: 'FULL_AGENCY',
          },
        }),
      ).then(({ body }) => {
        nominationId = (body as { id: string }).id;
      });
      cy.visit('/nominations');
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('be.visible');
      cy.reload();
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('be.visible');
      cy.login('fleet@portlog.local', 'portlog_admin_dev');
      cy.visit('/nominations');
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('be.visible');

      cy.get('input[aria-label="Current branch"]:visible').click();
      cy.contains('[role="option"]', 'E2E — E2E Branch').click();
      cy.contains('Branch filter is active').should('be.visible');
      cy.contains('Showing E2E nominations only.').should('be.visible');
      cy.screenshot('fleet-selected-branch');
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('not.exist');
      cy.reload();
      cy.contains('Branch filter is active').should('be.visible');
      cy.contains('button', 'Show all branches').click();
      cy.contains('Branch filter is active').should('not.exist');
      cy.screenshot('fleet-national-recovered');
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('be.visible');

      cy.loginAsOPS();
      cy.visit('/nominations');
      cy.contains('button', 'Show all branches').should('not.exist');
      cy.contains('[data-cy="nomination-row"]', 'QA-CROSS-BRANCH').should('not.exist');
      cy.then(() =>
        cy.request({
          url: `${api}/nominations/${nominationId}`,
          headers: headers(),
          failOnStatusCode: false,
        }),
      )
        .its('status')
        .should('equal', 403);
      cy.then(() =>
        cy.request({
          method: 'POST',
          url: `${api}/auth/branch`,
          headers: headers(),
          body: { branchId: null },
          failOnStatusCode: false,
        }),
      )
        .its('status')
        .should('equal', 403);
      expect(primaryBranchId).not.to.equal(otherBranchId);
    });
  });
});
