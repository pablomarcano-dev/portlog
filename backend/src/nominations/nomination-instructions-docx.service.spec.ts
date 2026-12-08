import PizZip from 'pizzip';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { NominationInstructionsDocxService } from './nomination-instructions-docx.service.js';

const SAMPLE = {
  snOt: 'SN-26/0042 / 42/PLC',
  vessel: 'MV Exact Template',
  owner: 'Template Owner Ltd.',
  operator: 'Template Operator Ltd.',
  charterer: 'Template Charterer Ltd.',
  lastPort: 'Previous Port',
  nextPort: 'Next Port',
  operationPort: 'Operating Port — Main Berth',
  operations: 'LOAD 2,000 MT PRODUCT A\nDISCHARGE 500 MT PRODUCT B',
  laycan: 'SEP 12, 2026 — SEP 15, 2026',
  firstMessage: 'first@example.com\ncontact@example.com',
  secondMessage: 'second@example.com',
  thirdMessage: 'third@example.com',
  ccMessage: 'copy@example.com',
  nominationInstructions: 'Use the client nomination procedure.\nConfirm every ETA update.',
  nominationNotes: 'ETA: SEP 11, 2026\nReference: QA-42',
  portCosts: 'Template Client\nBilling address\nReference: QA-42',
  commercialOperator: 'Template Charterer Ltd.\nReference: CO-42',
  technicalManager: 'Template Operator Ltd.\nReference: TM-42',
};

describe('NominationInstructionsDocxService', () => {
  it('displays dashes for explicitly blank fields without changing the source data', () => {
    const data = {
      ...SAMPLE,
      owner: '',
      operator: '   ',
      secondMessage: '\n',
      thirdMessage: '\t',
      commercialOperator: '',
      technicalManager: ' \n ',
    };
    const original = { ...data };
    const xml = new PizZip(new NominationInstructionsDocxService().render(data))
      .file('word/document.xml')!
      .asText();
    const text = xml.replace(/<[^>]+>/g, '');
    expect(text).toContain('OWNER:—');
    expect(text).toContain('OPERATOR:—');
    expect(xml.match(/>—<\/w:t>/g)?.length).toBeGreaterThanOrEqual(6);
    expect(text).toContain('first@example.com');
    expect(text).toContain('Template Client');
    expect(data).toEqual(original);
  });

  it('retains nonblank scalar values including zero and uses dashes for absent fields', () => {
    const xml = new PizZip(
      new NominationInstructionsDocxService().render({
        vessel: 'SYNTHETIC EMPTY FIELD QA',
        operations: '0',
      }),
    )
      .file('word/document.xml')!
      .asText();
    expect(xml).toContain('SYNTHETIC EMPTY FIELD QA');
    expect(xml).toContain('>0</w:t>');
    expect(xml.match(/>—<\/w:t>/g)?.length).toBeGreaterThan(10);
    expect(xml).not.toMatch(/\{[A-Za-z]+\}/);
  });

  it('fills the supplied Word template and preserves its embedded document furniture', () => {
    const service = new NominationInstructionsDocxService();
    const output = service.render(SAMPLE);
    const generated = new PizZip(output);
    const template = new PizZip(
      fs.readFileSync(path.join(__dirname, 'templates', 'nomination-instructions.docx')),
    );

    const documentXml = generated.file('word/document.xml')?.asText() ?? '';
    for (const value of Object.values(SAMPLE)) {
      expect(documentXml).toContain(value.split('\n')[0]);
    }
    expect(documentXml).not.toMatch(/\{[A-Za-z]+\}/);
    expect(documentXml.match(/@/g)).toHaveLength(5);
    expect(documentXml).not.toContain('<w:tblpPr');

    const documentRelationships = generated.file('word/_rels/document.xml.rels')?.asText() ?? '';
    expect(documentRelationships).not.toContain('mailto:');

    for (const preservedPart of [
      'word/header1.xml',
      'word/header2.xml',
      'word/footer1.xml',
      'word/media/image1.jpeg',
      'word/media/image2.png',
    ]) {
      expect(generated.file(preservedPart)?.asBinary()).toBe(
        template.file(preservedPart)?.asBinary(),
      );
    }
  });

  it('fits body and header table grids inside the printable page with matching edges', () => {
    const generated = new PizZip(new NominationInstructionsDocxService().render(SAMPLE));
    const xml = generated.file('word/document.xml')!.asText();
    const width = Number(xml.match(/<w:pgSz[^>]*w:w="(\d+)"/)![1]);
    const margins = xml.match(/<w:pgMar[^>]*>/)![0];
    const printable =
      width -
      Number(margins.match(/w:left="(\d+)"/)![1]) -
      Number(margins.match(/w:right="(\d+)"/)![1]);
    for (const part of [xml, generated.file('word/header2.xml')!.asText()]) {
      for (const table of part.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g)) {
        const tableWidth = Number(table[0].match(/<w:tblW[^>]*w:w="(\d+)"/)![1]);
        const grid = [...table[0].matchAll(/<w:gridCol w:w="(\d+)"/g)].reduce(
          (sum, match) => sum + Number(match[1]),
          0,
        );
        expect(tableWidth).toBe(printable);
        expect(grid).toBe(tableWidth);
      }
    }
    expect(xml).toContain('CUSTOMER REQUIREMENTS');
    expect(xml).not.toContain('COSTUMER REQUIREMENTS');
  });

  it('keeps the logo inline in its own header cell so it cannot cross the document title', () => {
    const generated = new PizZip(new NominationInstructionsDocxService().render(SAMPLE));
    const header = generated.file('word/header2.xml')?.asText() ?? '';
    const logoCell = header.match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/)?.[0] ?? '';
    expect(logoCell).toContain('<wp:inline');
    expect(logoCell).not.toContain('<wp:anchor');
    expect(header.replace(/<[^>]*>/g, '')).toContain('SNCA-RG-AGN-001');
    expect(header).toContain('NOMINATION INSTRUCTIONS');
  });
});
