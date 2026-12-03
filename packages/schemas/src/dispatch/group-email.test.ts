import { appendGroupRemarks, groupEmailPlanSchema, groupEmailSendSchema } from './group-email.js';
const draft = {
  subDocType: 'SOF_INTERIM',
  groupIds: ['group-a'],
  reportKey: 'a'.repeat(64),
  routingKey: 'b'.repeat(64),
  subject: 'Interim SOF',
  bodyText: 'Actual log\n\nBest Regards,\nAgent',
};
describe('group delivery contract', () => {
  it('defaults to isolated emails and shared remarks', () => {
    expect(groupEmailPlanSchema.parse(draft)).toMatchObject({
      mode: 'separate',
      sharedRemarks: '',
      groupRemarks: [],
    });
  });
  it.each([
    { groupIds: [] },
    { bodyText: '' },
    { groupIds: ['group-a', 'group-a'] },
    { toAddresses: ['injected@example.test'] },
    { groupRemarks: [{ groupId: 'another-nomination', remarks: 'private' }] },
    {
      groupRemarks: [
        { groupId: 'group-a', remarks: 'one' },
        { groupId: 'group-a', remarks: 'two' },
      ],
    },
    { reportKey: 'unverified' },
  ])('rejects invalid or injected routing %j', (change) => {
    expect(groupEmailPlanSchema.safeParse({ ...draft, ...change }).success).toBe(false);
  });
  it('requires a separate request for each independent email', () => {
    expect(
      groupEmailSendSchema.safeParse({ ...draft, groupIds: ['group-a', 'group-b'] }).success,
    ).toBe(false);
    expect(
      groupEmailSendSchema.parse({ ...draft, groupIds: ['group-a', 'group-b'], mode: 'combined' })
        .groupIds,
    ).toHaveLength(2);
  });
  it('inserts the audience note before the institutional signature', () => {
    expect(appendGroupRemarks(draft.bodyText, 'Terminal only')).toBe(
      'Actual log\n\nRemarks:\nTerminal only\n\nBest Regards,\nAgent',
    );
  });
  it('retains the operational status remark without duplicating its heading', () => {
    const body =
      'Log-.\nActual event\n\nRemarks:\nAs at Nov-30th 16:05 Hrs local time, the vessel is at anchor.\n\nBest Regards,\nAgent';
    const result = appendGroupRemarks(body, 'Terminal note');
    expect(result.match(/^Remarks:/gm)).toHaveLength(1);
    expect(result).toContain('the vessel is at anchor.\n\nTerminal note\n\nBest Regards,');
  });
  it.each(['BEST REGARDS', 'Best regards,', '  BEST REGARDS  ', 'Best Regards ,'])(
    'places notes above the institutional signature %j without changing it',
    (greeting) => {
      const signature = `${greeting}\nSigned-in Agent\nPLC branch\nDuty contact: branch@example.test`;
      expect(appendGroupRemarks(`Actual log\n\n${signature}`, 'Audience note')).toBe(
        `Actual log\n\nRemarks:\nAudience note\n\n${signature}`,
      );
    },
  );
  it('recognizes a CRLF signature and retains its identity and contact lines', () => {
    const signature = 'BEST REGARDS\r\nSigned-in Agent\r\nDuty: branch@example.test';
    const result = appendGroupRemarks(`Log\r\n\r\n${signature}`, 'Private note');
    expect(result.indexOf('Private note')).toBeLessThan(result.indexOf('BEST REGARDS'));
    expect(result.endsWith(signature)).toBe(true);
  });
  it('retains the shared body unchanged when the exclusive note is deliberately empty', () => {
    expect(appendGroupRemarks(draft.bodyText, '')).toBe(draft.bodyText);
  });
});
