import { EmailTemplateService } from './email-template.service.js';
import { COMPOSE_TEMPLATE_PATHS } from '../nominations/nominations.service.js';
import { wrapPlainTextEmailBody } from '../email/email-body.util.js';

// These specs render the real files under backend/templates, so they fail if a
// template stops including {{> signature}} or grows a second sign-off. The
// service resolves templates from process.cwd(); jest runs with rootDir=backend,
// which is where templates/ lives.

const VARS = {
  agent_name: 'Franklin Graterol',
  agent_title: 'Fleet Manager',
  agent_email: 'ops@navieramar.com',
  agent_phones: '+1 (786) 834-9963 / +58 414-7883108',
  company_website: 'www.navieramar.com',
  current_year: '2026',
};

const SIGNATURE_ANCHOR = 'Servicios Navieramar (As Agent Only)';
const CONFIDENTIALITY_ANCHOR = 'The content of this email is confidential';

const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe('EmailTemplateService', () => {
  let service: EmailTemplateService;
  let templates: string[];

  beforeAll(async () => {
    service = new EmailTemplateService();
    templates = await EmailTemplateService.listTemplates();
  });

  it('finds the email templates and excludes the partials directory', () => {
    expect(templates.length).toBeGreaterThan(0);
    expect(templates.every((t) => t.endsWith('.hbs'))).toBe(true);
    expect(templates.some((t) => t.includes('_partials'))).toBe(false);
  });

  it('uses the generated subject-only stamp in cargo and anchorage templates', async () => {
    for (const path of [
      '02_statement_of_facts/07_cargo_update.hbs',
      '01_prearrival/09_update_at_anchorage.hbs',
    ]) {
      const rendered = await service.render(path, {
        ...VARS,
        ref_line: 'FOREVER SN3092/26/MBO',
        update_subject_stamp: '01.01.2027 00:00 Hrs',
        update_date: 'Dec-31st, 2026',
        update_time: '23:55',
      });
      expect(rendered.subject).toContain('01.01.2027 00:00 Hrs');
      expect(rendered.subject).not.toContain('23:55');
    }
  });

  describe('every template', () => {
    it('renders the shared signature exactly once', async () => {
      const offenders: { template: string; anchors: number; confidentiality: number }[] = [];

      for (const relPath of templates) {
        const { bodyText } = await service.render(relPath, VARS);
        const anchors = occurrences(bodyText, SIGNATURE_ANCHOR);
        const confidentiality = occurrences(bodyText, CONFIDENTIALITY_ANCHOR);
        if (anchors !== 1 || confidentiality !== 1) {
          offenders.push({ template: relPath, anchors, confidentiality });
        }
      }

      expect(offenders).toEqual([]);
    });

    it('signs off exactly once as the agency', async () => {
      const offenders: { template: string; signOffs: number }[] = [];

      for (const relPath of templates) {
        const { bodyText } = await service.render(relPath, VARS);
        // The agency sign-off is "Best Regards," — a quoted master's message may
        // still contain its own lowercase "Best regards," and is left alone.
        const signOffs = occurrences(bodyText, 'Best Regards,');
        if (signOffs !== 1) offenders.push({ template: relPath, signOffs });
      }

      expect(offenders).toEqual([]);
    });

    it('never renders a header label with nothing after it', async () => {
      // to_recipients / cc_recipients were referenced by three templates before
      // anything supplied them, leaving a bare "To:" in the sent email. The
      // laycan/cargo labels went the same way on a nomination with no laydays
      // or parcels yet, so they are guarded and asserted here too.
      //
      // "Lay Days  :" (the SOF-family spelling) is deliberately not covered —
      // those ~20 templates still render it unguarded.
      const offenders: { template: string; line: string }[] = [];

      for (const relPath of templates) {
        const { bodyText } = await service.render(relPath, VARS);
        for (const line of bodyText.split('\n')) {
          if (/^(TO|To|CC|Cc|FM|Fm|Laydays|Laycan|Load|To Load):\s*$/.test(line)) {
            offenders.push({ template: relPath, line });
          }
        }
      }

      expect(offenders).toEqual([]);
    });

    it('leaves no unresolved partial or stale signature markup', async () => {
      const offenders: { template: string; found: string }[] = [];

      for (const relPath of templates) {
        const { bodyText } = await service.render(relPath, VARS);
        for (const stale of ['{{>', 'MAIN OFFICE', 'Covering/Attending', 'Contact Person:']) {
          if (bodyText.includes(stale)) offenders.push({ template: relPath, found: stale });
        }
      }

      expect(offenders).toEqual([]);
    });
  });

  it('keeps cargo updates separate from the Statement of Facts log', async () => {
    const { bodyText } = await service.render('02_statement_of_facts/07_cargo_update.hbs', {
      ...VARS,
      vessel_name: 'M/T HAKKAISAN',
      parcels: [],
      t_etd: 'Sep-03rd, 2026 18:00',
      cargo_estimates: 'Sep-03rd, 2026 18:00 ETD (Subject to Change)',
      statement_of_facts_log: 'THIS SOF LOG MUST NOT APPEAR',
    });

    expect(bodyText).toContain('Sep-03rd, 2026 18:00 ETD');
    expect(bodyText).not.toContain('Log-.');
    expect(bodyText).not.toContain('THIS SOF LOG MUST NOT APPEAR');
    expect(bodyText.indexOf('ETD')).toBeLessThan(bodyText.indexOf('Best Regards,'));
  });

  describe('signature partial', () => {
    const ACK = '01_prearrival/00_nomination_acceptance.hbs';

    it('renders the agreed block', async () => {
      const { bodyText } = await service.render(ACK, VARS);

      expect(bodyText).toContain(
        [
          'Best Regards,',
          '',
          'Franklin Graterol',
          'Fleet Manager',
          'Servicios Navieramar (As Agent Only)',
          '✉️ ops@navieramar.com',
          '💬 +1 (786) 834-9963 / +58 414-7883108',
          'OPERATIONAL MATTERS: ops@navieramar.com | www.navieramar.com',
          '✓ 30 Years of Excellence | © 2026 Servicios Navieramar',
        ].join('\n'),
      );
    });

    it('omits the title line when the user has no job title', async () => {
      const { bodyText } = await service.render(ACK, { ...VARS, agent_title: '' });

      expect(bodyText).toContain('Franklin Graterol\nServicios Navieramar (As Agent Only)');
      expect(bodyText).not.toContain('Fleet Manager');
    });

    it('omits the phone line rather than leaving a bare marker', async () => {
      const { bodyText } = await service.render(ACK, { ...VARS, agent_phones: '' });

      expect(bodyText).not.toContain('💬');
    });

    it('uses the same institutional PLC signature in every notice', async () => {
      for (const relPath of templates) {
        const { bodyText } = await service.render(relPath, {
          ...VARS,
          institutional_plc_signature: true,
        });
        expect(occurrences(bodyText, 'BEST REGARDS')).toBe(1);
        expect(occurrences(bodyText, 'SERVICIOS NAVIERAMAR, C.A. (As Agents Only)')).toBe(1);
        expect(bodyText).toContain('Franklin Graterol\nAGENT');
        expect(bodyText).toContain('Email: plc@navieramar.com, plcmgr@navieramar.com');
        expect(bodyText).not.toContain(VARS.agent_title);
        expect(bodyText).not.toContain(VARS.agent_phones);
      }
    });
  });

  it.each([
    ['Update at Anchor', 'at anchor'],
    ['Update at Alongside', 'alongside without cargo operations'],
  ])('renders an honest %s operational notice', async (label, status) => {
    const { subject, bodyText } = await service.render('01_prearrival/operational_update.hbs', {
      ...VARS,
      operational_update_subject: `REF - ${label} 24.11.2026 06:10 Hrs`,
      operational_update_status: status,
      vessel_name: 'QA vessel',
      oper_port: 'QA terminal',
      update_date: '24.11.2026',
      update_time: '06:05',
      flag: 'QA flag',
      last_port: 'QA last port',
      next_port: 'QA next port',
      operation: 'Load 1,000 BBLS crude',
      lay_days: 'Nov. 30th, 2026',
      statement_of_facts_log: 'Nov-30th, 2026 01:00 All Fast — QA comment',
    });
    expect(subject).toBe(`REF - ${label} 24.11.2026 06:10 Hrs`);
    expect(bodyText).toContain(`06:05 Hrs local time, the vessel is ${status}`);
    expect(bodyText).not.toContain('berthing schedule');
    expect(bodyText).not.toContain('Final Statement');
    expect(bodyText).toContain('Flag: QA flag');
    expect(bodyText).toContain('Last Port: QA last port');
    expect(bodyText).toContain('Log-.');
    expect(bodyText).toContain('All Fast — QA comment');
  });

  describe('subject header', () => {
    it('compiles the {{!-- Subject: --}} header and strips it from the body', async () => {
      const { subject, bodyText } = await service.render(
        '01_prearrival/00_nomination_acceptance.hbs',
        { ...VARS, ref_line: 'MV Test - Calling to Montevideo SN1/26/MVD' },
      );

      expect(subject).toBe(
        'MV Test - Calling to Montevideo SN1/26/MVD - Agency Appointment Acceptance',
      );
      expect(bodyText).not.toContain('Subject:');
    });

    it('every template declares a subject, so no email silently falls back', async () => {
      const withoutSubject: string[] = [];

      for (const relPath of templates) {
        const { subject } = await service.render(relPath, VARS);
        if (subject === null || subject.trim() === '') withoutSubject.push(relPath);
      }

      expect(withoutSubject).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // The compose drawer renders whatever COMPOSE_TEMPLATE_PATHS points at. A
  // missing entry (or a renamed file) fails the whole compose request, and the
  // drawer then opens with no subject, no recipients and no body — the way NOR
  // behaved until 02 Aug 2026. Stat every mapping instead of waiting for a user
  // to report a blank form.
  // -------------------------------------------------------------------------
  describe('compose template mapping', () => {
    it('points every action type at a template that exists', async () => {
      const missing: string[] = [];

      for (const [actionType, relPath] of Object.entries(COMPOSE_TEMPLATE_PATHS)) {
        if (!templates.includes(relPath)) missing.push(`${actionType} → ${relPath}`);
      }

      expect(missing).toEqual([]);
    });

    it('maps every action the compose drawer can open', () => {
      // Mirrors EmailActionsPanel's buttons plus the ETA modal's three sends.
      const composable = [
        'ACKNOWLEDGEMENT',
        'PREARRIVAL',
        'ETA_REQUEST',
        'ETA_TERMINAL',
        'ETA_REPLY',
        'ETA_RECAP',
        'NOR',
        'SOF',
        'CARGO_UPDATE',
      ];

      expect(composable.filter((type) => !COMPOSE_TEMPLATE_PATHS[type])).toEqual([]);
    });

    it('renders the supplied ETA recap template with the nomination reference', async () => {
      const rendered = await service.render(COMPOSE_TEMPLATE_PATHS['ETA_RECAP']!, {
        ...VARS,
        ref_line: 'MV Test - Calling to Jose SN1/26/JSE',
        vessel_name: 'MV Test',
        oper_port: 'Jose',
      });
      expect(rendered.subject).toBe(
        "MV Test - Calling to Jose SN1/26/JSE - E.T.A's Recaps & N.O.R. Tendered",
      );
      expect(rendered.bodyText).toContain("Please find attached the E.T.A's Recaps & N.O.R.");
      expect(rendered.bodyText).not.toContain('{{');
    });

    it('renders a subject and a body for the NOR tendered to the terminal', async () => {
      const { subject, bodyText } = await service.render(COMPOSE_TEMPLATE_PATHS['NOR']!, {
        ...VARS,
        ref_line: 'MV Test - Calling to Jose SN1/26/JSE',
        vessel_name: 'MV Test',
        oper_port: 'Jose',
      });

      expect(subject).toBe('MV Test - Calling to Jose SN1/26/JSE - N.O.R Tendered');
      expect(bodyText).toContain('NOTICE OF READINESS');
    });

    it('marks the NOR times the agent has to fill in rather than leaving a gap', async () => {
      const { bodyText } = await service.render(COMPOSE_TEMPLATE_PATHS['NOR']!, {
        ...VARS,
        vessel_name: 'MV Test',
        oper_port: 'Jose',
      });

      expect(bodyText).toContain('from __/__/____ at __:__ Lt Hrs');
      expect(bodyText).toContain('Charter Party dated __/__/____.');
    });

    it('uses the Master’s times when they are supplied', async () => {
      const { bodyText } = await service.render(COMPOSE_TEMPLATE_PATHS['NOR']!, {
        ...VARS,
        vessel_name: 'MV Test',
        oper_port: 'Jose',
        nor_date: '02/08/2026',
        nor_time: '14:30',
        cp_date: '10/07/2026',
      });

      expect(bodyText).toContain('from 02/08/2026 at 14:30 Lt Hrs');
      expect(bodyText).toContain('Charter Party dated 10/07/2026.');
    });
  });

  describe('render output', () => {
    it('returns the letter as plain text, unwrapped — the mail-client <pre> is added at send time', async () => {
      const { bodyText } = await service.render('01_prearrival/00_nomination_acceptance.hbs', VARS);

      expect(bodyText).not.toContain('<pre');
    });
  });

  // -------------------------------------------------------------------------
  // These templates are plain text. Handlebars escapes for HTML by default,
  // which mangled ordinary punctuation in company and cargo names — and then
  // wrapPlainTextEmailBody escaped it a second time on the way out.
  // -------------------------------------------------------------------------
  describe('escaping', () => {
    const PUNCTUATED = {
      ...VARS,
      vessel_name: `MARAN APHRODITE 2X16"`,
      operation: `Ship's cargo — PDVSA PETROLEO, S.A. C&S`,
    };

    it('leaves punctuation in interpolated values alone', async () => {
      const { bodyText } = await service.render(
        '02_statement_of_facts/15_final_sof.hbs',
        PUNCTUATED,
      );

      expect(bodyText).toContain(`Ship's cargo — PDVSA PETROLEO, S.A. C&S`);
      expect(bodyText).toContain(`2X16"`);
      expect(bodyText).not.toContain('&#x27;');
      expect(bodyText).not.toContain('&amp;');
      expect(bodyText).not.toContain('&quot;');
    });

    it('escapes exactly once, when wrapping for the mail client', async () => {
      // Rendering no longer escapes at all — the send path does, once. This
      // composes the two the way a send does, which is where a second pass
      // would show up.
      const { bodyText } = await service.render(
        '02_statement_of_facts/15_final_sof.hbs',
        PUNCTUATED,
      );
      const bodyHtml = wrapPlainTextEmailBody(bodyText);

      // "C&S" must arrive as "C&amp;S", never the double-escaped "C&amp;amp;S".
      expect(bodyHtml).toContain('C&amp;S');
      expect(bodyHtml).not.toContain('&amp;amp;');
    });
  });

  // -------------------------------------------------------------------------
  // The pre-arrival notification is the letter the Master reads on approach, so
  // its header block is pinned line by line.
  // -------------------------------------------------------------------------
  describe('pre-arrival notification', () => {
    const PREARRIVAL = '01_prearrival/10_prearrival_notification.hbs';

    const FULL = {
      ...VARS,
      vessel_name: 'MT Maran Leo',
      operator_name: 'Maran Tankers Management INC Ops Dpt',
      voyage_no: '031',
      ref_no: 'RIL CP Dec 02nd-24',
      terminal_name: 'PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE',
      sn_ot_ref: 'SN1522/24/JSE',
      lay_days_long: 'Jul. 06th-10th, 2026',
      cargo_quantity: '1,900,000',
      cargo_unit: 'BBLS',
      cargo_grade: 'MEREY 16 CRUDE OIL',
      master_name: 'Anjan Saini',
      charterer_name: 'Reliance Industries Limited',
    };

    it('renders the agreed header block', async () => {
      const { bodyText } = await service.render(PREARRIVAL, FULL);

      expect(bodyText.split('-----')[0].trimEnd()).toBe(
        [
          'To: MT Maran Leo',
          'Cc: Maran Tankers Management INC Ops Dpt',
          'Fm: Servicios Navieramar, C.A. (as Agent Only)',
          'Ref: MT Maran Leo Voy. 031/ RIL CP Dec 02nd-24 Calling to PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE SN1522/24/JSE',
          'Laydays: Jul. 06th-10th, 2026',
          'Load: 1,900,000 BBLS MEREY 16 CRUDE OIL +/- 10%',
        ].join('\n'),
      );
    });

    it('states the cargo quantity with its unit', async () => {
      // The unit was missing from the Load line, so a 1,900,000 BBLS fixture
      // read as a bare "1900000".
      const { bodyText } = await service.render(PREARRIVAL, FULL);

      expect(bodyText).toContain('Load: 1,900,000 BBLS MEREY 16 CRUDE OIL +/- 10%');
    });

    it('drops the optional header lines rather than leaving bare labels', async () => {
      const { bodyText } = await service.render(PREARRIVAL, {
        ...FULL,
        operator_name: '',
        lay_days_long: '',
        cargo_quantity: '',
      });

      expect(bodyText).not.toMatch(/^Cc:/m);
      expect(bodyText).not.toMatch(/^Laydays:/m);
      expect(bodyText).not.toMatch(/^Load:/m);
      expect(bodyText).toContain('To: MT Maran Leo');
    });

    it('omits the charter-party reference when none is recorded', async () => {
      const { bodyText } = await service.render(PREARRIVAL, { ...FULL, ref_no: '' });

      expect(bodyText).toContain(
        'Ref: MT Maran Leo Voy. 031 Calling to PDVSA TAECJAA OFF-SHORE PLATFORM, JOSE SN1522/24/JSE',
      );
    });

    it('greets the Master without a dangling space when no name is recorded', async () => {
      const { bodyText } = await service.render(PREARRIVAL, { ...FULL, master_name: '' });

      expect(bodyText).toContain('Dear Master, good day!');
    });

    it('drops the charterer clause rather than stranding "on behalf of"', async () => {
      const { bodyText } = await service.render(PREARRIVAL, { ...FULL, charterer_name: '' });

      expect(bodyText).toContain('We have been appointed to attend your vessel');
      expect(bodyText).not.toContain('on behalf of Charterers');
    });

    it('asks for the documents the port authorities require on board', async () => {
      const { bodyText } = await service.render(PREARRIVAL, FULL);

      for (const doc of [
        'Crew List',
        'Maritime Declaration of Health',
        'Ship Sanitation Control Exemption Certificate',
        'MARPOL Certificate 78-73 (IOPP & IAPP)',
        'Declaration of Security',
      ]) {
        expect(bodyText).toContain(doc);
      }
    });
  });
});
