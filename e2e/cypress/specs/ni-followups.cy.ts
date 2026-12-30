/// <reference types="cypress" />
export {};

const expectedActions = [
  'Acknowledgement',
  'Prearrival',
  'E.T.A.',
  'NOR',
  "ETA's Recaps",
  'Statement of Facts',
  'Operational Update',
];
const niValues = {
  instructions: 'OPS CUSTOMER ONLY',
  operationalSpecialRequirements: 'OPS SPECIAL ONLY',
  operationalPortCostsBilling: 'OPS PORT ONLY',
  operationalCommercialOperatorBilling: 'OPS COMMERCIAL ONLY',
  operationalTechnicalManagementBilling: 'OPS TECH ONLY',
  administrativePortCostInstructions: 'ADM PORT INSTRUCTIONS ONLY',
  administrativeOwnerExpensesInstructions: 'ADM OWNER INSTRUCTIONS ONLY',
  administrativeTechnicalManagementInstructions: 'ADM TECH INSTRUCTIONS ONLY',
  administrativePortCostsBilling: 'ADM PORT BILLING ONLY',
  administrativeOwnerExpensesBilling: 'ADM OWNER BILLING ONLY',
  administrativeTechnicalManagementBilling: 'ADM TECH BILLING ONLY',
};

describe('December NI follow-ups', () => {
  beforeEach(() => cy.resetDb());

  it('keeps seven chronological actions visible outside the side rail and cargo inside Operational Update', () => {
    cy.task<{ nominationId: string }>('seedGroupDeliveryFixture').then(({ nominationId }) => {
      cy.loginAsOPS();
      cy.visit(`/nominations/${nominationId}`);
      cy.get('[role="toolbar"][aria-label="Nomination actions"]')
        .should('be.visible')
        .within(() => {
          cy.get('button').then(($buttons) => {
            expect([...$buttons].map((button) => button.textContent?.trim())).to.deep.equal(
              expectedActions,
            );
          });
          cy.contains('button', /^Cargo Update$/).should('not.exist');
        });
      cy.contains('[role="tab"]', 'Nomination Details').should(
        'have.attr',
        'aria-selected',
        'true',
      );
      cy.get('[role="toolbar"][aria-label="Nomination actions"]').then(($toolbar) => {
        cy.get('[role="tablist"][aria-label="Nomination sections"]').then(($tabs) => {
          expect($toolbar[0]!.getBoundingClientRect().bottom).to.be.at.most(
            $tabs[0]!.getBoundingClientRect().top,
          );
        });
      });
      cy.contains('[role="tab"]', 'Messages').click().should('have.attr', 'aria-selected', 'true');
      cy.contains('[role="tab"]', 'Nomination Details').click();
      cy.contains('button', /^Operational Update$/).click();
      cy.get('input[placeholder="Select current operation"]').click();
      cy.contains('[role="option"]', 'Alongside, in operations — Cargo Update').click();
      cy.contains('button', /^Continue$/).click();
      cy.get('[role="dialog"]').last().should('contain.text', 'Cargo Update');
    });
  });

  it('loads and saves independent OPS and ADM textareas without crossing values', () => {
    cy.loginAsADM();
    const api = Cypress.env('API_URL') as string;
    cy.then(() => {
      const headers = { Authorization: `Bearer ${Cypress.env('ACCESS_TOKEN') as string}` };
      return cy
        .request({
          method: 'POST',
          url: `${api}/master-data/clients`,
          headers,
          body: { name: 'Synthetic Independent NI', ...niValues },
        })
        .then(({ body }) => {
          const clientId = (body as { id: string }).id;
          cy.visit('/master-data/clients');
          cy.contains('Synthetic Independent NI').click();
          cy.contains('legend', 'Instrucciones Operativas')
            .parent()
            .within(() => {
              cy.contains('label', 'CUSTOMER REQUIREMENTS').should('exist');
              cy.contains('label', 'COMMERCIAL OPERATOR COST TO BE BILLED').should('exist');
              cy.get('[name="administrativePortCostInstructions"]').should('not.exist');
            });
          cy.contains('legend', 'Instrucciones Administrativas')
            .parent()
            .within(() => {
              cy.contains('label', 'OWNER EXPENSES TO BE BILLED').should('exist');
              cy.get('[name="operationalSpecialRequirements"]').should('not.exist');
            });
          Object.entries(niValues).forEach(([name, value]) =>
            cy.get(`[name="${name}"]`).should('have.value', value),
          );
          cy.get('[name="operationalSpecialRequirements"]').clear().type('OPS SPECIAL CHANGED');
          cy.get('button[title="Accept / Save"]').click();
          cy.contains('Record saved successfully.').should('be.visible');
          cy.request({ url: `${api}/master-data/clients/${clientId}`, headers })
            .its('body')
            .should('include', {
              ...niValues,
              operationalSpecialRequirements: 'OPS SPECIAL CHANGED',
            });
        });
    });
  });
});
