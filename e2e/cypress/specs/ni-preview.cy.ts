/// <reference types="cypress" />

export {};

const region = '[role="region"][aria-label="Instruction document preview"]';
const page = (number: number) => `canvas[aria-label="Instruction document page ${number}"]`;

// A momentary visibility assertion can pass between frames of a resize loop.
// Observe a settled page continuously, with the classic scrollbars used in the
// reported Windows video, to catch disappearing pages and width oscillation.
function expectStablePage(number = 1) {
  // Allow a requested viewport change to repaint once, then observe long enough
  // to distinguish that repaint from the repeating scrollbar/render loop.
  cy.wait(250);
  cy.get(page(number)).should('be.visible');
  cy.window()
    .then(
      (win) =>
        new Cypress.Promise<{ hidden: number; widths: number[] }>((resolve) => {
          let hidden = 0;
          const widths = new Set<number>();
          const timer = win.setInterval(() => {
            const canvas = win.document.querySelector<HTMLCanvasElement>(page(number));
            if (!canvas) {
              hidden++;
              return;
            }
            const style = win.getComputedStyle(canvas);
            if (style.display === 'none' || style.visibility === 'hidden') hidden++;
            widths.add(canvas.parentElement!.clientWidth);
          }, 25);
          win.setTimeout(() => {
            win.clearInterval(timer);
            resolve({ hidden, widths: [...widths] });
          }, 1000);
        }),
    )
    .then(({ hidden, widths }) => {
      expect(hidden, 'page stays visible between observations').to.equal(0);
      expect(widths, 'preview width settles').to.have.length(1);
    });
  cy.get('[aria-label="Rendering document page"]').should('not.exist');
}

function openPreview(kind: 'operational' | 'administrative', invalid = false) {
  const filename = kind === 'operational' ? 'ni-preview-2-page.pdf' : 'ni-preview-1-page.pdf';
  const title =
    kind === 'operational'
      ? 'Nomination Instructions — SNCA-RG-AGN-001'
      : 'Nomination Instructions Administrativo — SNCA-RG-AGN-002';
  cy.task<{ nominationId: string }>('seedNiPreviewFixture').then(({ nominationId }) => {
    cy.fixture<Buffer>(filename, null).then((body) => {
      cy.intercept(
        'GET',
        `**/nominations/${nominationId}/${kind === 'administrative' ? 'administrative-' : ''}nomination-instructions.pdf`,
        {
          statusCode: 200,
          headers: { 'Content-Type': 'application/pdf' },
          body: invalid ? 'Invalid PDF fixture' : body,
        },
      ).as('preview');
    });
    cy.visit(`/nominations/${nominationId}`);
    cy.document().then((doc) => {
      const style = doc.createElement('style');
      style.textContent =
        '::-webkit-scrollbar{width:17px;height:17px}::-webkit-scrollbar-thumb{background:#888}';
      doc.head.appendChild(style);
    });
    cy.get('button[aria-controls="nomination-actions-content"]').click();
    cy.get(`[aria-label="Preview ${title}"]`).click();
    cy.wait('@preview');
  });
}

describe('NI PDF preview — classic scrollbar regression', () => {
  beforeEach(() => {
    cy.resetDb();
    cy.loginAsADM();
  });

  for (const kind of ['operational', 'administrative'] as const) {
    it(`${kind}: stays visible and scrollable on desktop`, () => {
      cy.viewport(1280, 720);
      openPreview(kind);
      expectStablePage();
      cy.get(region).then(($region) => {
        expect($region[0]!.scrollHeight).to.be.greaterThan($region[0]!.clientHeight);
      });
      cy.get(region).scrollTo('bottom');
      cy.contains('button', 'Previous page').should('be.visible').and('be.disabled');
      if (kind === 'operational') {
        cy.contains('button', 'Next page').should('be.visible').click();
        expectStablePage(2);
        cy.get(region).should('have.prop', 'scrollTop', 0);
        cy.contains('button', 'Next page').should('be.disabled');
        cy.contains('button', 'Previous page').click();
        expectStablePage();
      } else {
        cy.contains('button', 'Next page').should('be.disabled');
        expectStablePage();
      }
    });

    it(`${kind}: settles after phone and desktop resizing`, () => {
      cy.viewport(390, 844);
      openPreview(kind);
      expectStablePage();
      cy.contains('button', 'Next page').should('be.visible');
      cy.viewport(1280, 720);
      expectStablePage();
      cy.viewport(390, 844);
      expectStablePage();
      cy.get(region).then(($region) => {
        expect($region[0]!.scrollWidth).to.be.at.most($region[0]!.clientWidth + 1);
      });
    });
  }

  it('explains an unreadable document without an endless loader', () => {
    openPreview('administrative', true);
    cy.get('[role="alert"]').should('be.visible').and('contain.text', 'download the Word document');
    cy.get('[aria-label="Rendering document page"]').should('not.exist');
  });
});
