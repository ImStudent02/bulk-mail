import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { parseEmailBodyFile } from '../server/parsers/bodyParser';
import { parseRecipientListInput } from '../server/parsers/listParser';

test('parses Excel .xlsx buffer with auto-detected columns and deduplication', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Customer Name', 'Email Address', 'Company', 'Promo'],
    ['Alice', 'alice@example.com', 'Acme', 'SAVE20'],
    ['Bob', 'BOB@example.com', 'Beta', 'SAVE20'],
    ['Alice Dup', 'alice@example.com', 'Acme', 'SAVE20'],
    ['Bad Row', 'not-an-email', 'Gamma', 'NONE'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Leads');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'leads.xlsx',
    suppressedEmails: new Set(['bob@example.com']),
  });

  assert.equal(res.preview.detectedEmailColumn, 'Email Address');
  assert.equal(res.preview.detectedNameColumn, 'Customer Name');
  assert.equal(res.preview.duplicateCount, 1);
  assert.equal(res.preview.suppressedCount, 1);
  assert.equal(res.preview.totalRows, 3);
  assert.equal(res.preview.validCount, 2);
  assert.equal(res.rows[0].variables.company, 'Acme');
  assert.equal(res.rows[0].variables.promo, 'SAVE20');
});

test('skips merged title banner rows above Excel header row automatically', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['SCHOOLS IN JUNAGADH (GOVT. AIDED + SELF-FINANCED)'],
    ['Sr. No.', 'School', 'Address', 'Email', 'Phone', 'Medium', 'Type'],
    [1, 'A.P.Patel Secondary\nSchool,Padariya', 'Bilkha Road', 'tapovan_jnd@yahoo.com', '9825478541', 'Gujarati', 'Self - Financed'],
    [2, 'Adarsh High School', 'Tal Bhesan', '365adarsh@gmail.com', '9879874901', 'Gujarati', 'Grant-in-Aided'],
  ]);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } }];
  XLSX.utils.book_append_sheet(wb, ws, 'Schools');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'junagadh-schools.xlsx',
  });

  assert.equal(res.preview.detectedEmailColumn, 'Email');
  assert.deepEqual(res.preview.columns, [
    'Sr. No.',
    'School',
    'Address',
    'Email',
    'Phone',
    'Medium',
    'Type',
  ]);
  assert.equal(res.preview.totalRows, 2);
  assert.equal(res.preview.validCount, 2);
  assert.equal(res.rows[0].email, 'tapovan_jnd@yahoo.com');
  assert.equal(res.rows[0].variables.school, 'A.P.Patel Secondary\nSchool,Padariya');
  assert.equal(res.rows[0].variables.medium, 'Gujarati');
  assert.equal(res.rows[1].email, '365adarsh@gmail.com');
});

test('auto-cleans safe PDF-to-Excel OCR spacing in emails while keeping true invalids flagged', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['School', 'Email'],
    ['School 1', 'bansidharvidhyalay.junagadh@gm ail.com'],
    ['School 2', 'contact . desk @ yahoo. co. in,'],
    ['School 3', 'wrapped\nline@gmail.com'],
    ['School 4', 'Email: office@school.org'],
    ['School 5', 'needs manual fix@gmail.com'],
    ['School 6', '-'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'OCR');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'ocr-schools.xlsx',
  });

  assert.equal(res.rows[0].email, 'bansidharvidhyalay.junagadh@gmail.com');
  assert.equal(res.rows[0].isValid, true);
  assert.equal(res.rows[1].email, 'contact.desk@yahoo.co.in');
  assert.equal(res.rows[1].isValid, true);
  assert.equal(res.rows[2].email, 'wrappedline@gmail.com');
  assert.equal(res.rows[2].isValid, true);
  assert.equal(res.rows[3].email, 'office@school.org');
  assert.equal(res.rows[3].isValid, true);
  assert.equal(res.rows[4].isValid, false);
  assert.equal(res.rows[5].isValid, false);
  assert.equal(res.preview.validCount, 4);
  assert.equal(res.preview.totalRows, 6);
});

test('extracts embedded emails and unglues concatenated phone numbers from combined Address & contact Excel cells', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Sr. no.', 'Institution', 'Address & contact', 'District', 'University', 'Type', 'AISHE code'],
    [
      1,
      'Government Arts and Commerce College, Mandal',
      'Govt. arts college, mandal, b/o, government higher secondary school building, rampura road, ta: mandal dist : ahmedabad- 382130 9898284478 gacmandal@gmail.com',
      'Ahmedabad',
      'Gujarat University, Ahmedabad',
      'GOVT-Higher',
      'C-53096',
    ],
    [
      2,
      'Government Law College, Maninagar',
      'K K SHASTRI EDUCATIONAL CAMPUS, KHOKHRA, MANINAGAR (EAST),AHMEDABAD\n9426415129glcabd@gmail.com',
      'Ahmedabad',
      'Gujarat University, Ahmedabad',
      'GOVT-Higher',
      'C-6088',
    ],
    [
      3,
      'Gujarat Arts and Commerce College (Evening), Ellisbridge',
      'EllisBridge,Ahmedabad 9427177118info@gacc.org.in',
      'Ahmedabad',
      'Gujarat University, Ahmedabad',
      'GOVT-Higher',
      'C-5857',
    ],
    [
      4,
      'Government Arts, Commerce and Science College, Nikol',
      '',
      'Ahmedabad',
      'Gujarat University, Ahmedabad',
      'GOVT-Higher',
      '',
    ],
    [
      5,
      'Some OCR Broken Campus',
      'Some Address 9898000000 office@gm ail.com',
      'Ahmedabad',
      'Gujarat University, Ahmedabad',
      'GOVT-Higher',
      'C-9999',
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Colleges');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'colleges-ahmedabad.xlsx',
  });

  assert.equal(res.preview.detectedEmailColumn, 'Address & contact');
  assert.equal(res.preview.detectedNameColumn, 'Institution');
  assert.equal(res.preview.totalRows, 4);
  assert.equal(res.preview.validCount, 4);
  assert.equal(res.rows[0].email, 'gacmandal@gmail.com');
  assert.equal(res.rows[0].name, 'Government Arts and Commerce College, Mandal');
  assert.equal(res.rows[0].variables.district, 'Ahmedabad');
  assert.ok(res.rows[0].variables.address_contact.includes('9898284478'));
  assert.equal(res.rows[1].email, 'glcabd@gmail.com');
  assert.equal(res.rows[2].email, 'info@gacc.org.in');
  assert.equal(res.rows[3].email, 'office@gmail.com');
});

test('enforces RFC email dot/hyphen rules, cleans HTML/newline noise in names, joins First/Last names, and flags provider typos non-destructively', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Institution', 'Address & contact', 'Extra'],
    [
      'Shree Vivekanand Arts &Amp Science\nCollege, Talaja&Nbsp&Quot,',
      'mailto:info@college.org',
      'Tag 1',
    ],
    [
      'SHANKERSINH INSTITUTE OF LAW',
      'Gandhinagar 7923976170 www.@bapugkv.ac.in',
      'Tag 2',
    ],
    [
      'Govt College Limdi',
      'Zalod Road 9879879863 gacclimdi@gmil.com',
      'Tag 3',
    ],
    [
      'Bad Domain Label',
      'Address bad@-domain..com',
      'Tag 4',
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Quality');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'quality-check.xlsx',
  });

  assert.equal(res.rows[0].email, 'info@college.org');
  assert.equal(res.rows[0].isValid, true);
  assert.equal(res.rows[0].name, 'Shree Vivekanand Arts & Science College, Talaja');
  assert.equal(res.rows[0].variables.name, 'Shree Vivekanand Arts & Science College, Talaja');
  // Raw spreadsheet column value stays preserved verbatim
  assert.equal(
    res.rows[0].variables.institution,
    'Shree Vivekanand Arts &Amp Science\nCollege, Talaja&Nbsp&Quot,'
  );

  // Trailing dot before '@' is caught as invalid with exact isolated token for inline fixing
  assert.equal(res.rows[1].email, 'www.@bapugkv.ac.in');
  assert.equal(res.rows[1].isValid, false);

  // Domain typo stays non-destructive (preserved) with warning + suggested fix
  assert.equal(res.rows[2].email, 'gacclimdi@gmil.com');
  assert.equal(res.rows[2].isValid, true);
  assert.equal(res.rows[2].suggestedEmail, 'gacclimdi@gmail.com');
  assert.ok(res.rows[2].qualityWarning?.includes('gmail.com'));
  assert.equal(res.preview.warningCount, 1);

  assert.equal(res.rows[3].isValid, false);

  // First Name + Last Name joining while keeping original first_name/last_name variables intact
  const splitRes = parseRecipientListInput({
    rawText: 'First Name,Last Name,Email\nPriya,Shah,priya@example.org',
    filename: 'people.csv',
  });
  assert.equal(splitRes.rows[0].name, 'Priya Shah');
  assert.equal(splitRes.rows[0].variables.name, 'Priya Shah');
  assert.equal(splitRes.rows[0].variables.first_name, 'Priya');
  assert.equal(splitRes.rows[0].variables.last_name, 'Shah');
});

test('parses headerless txt list and Name <email> lines', () => {
  const res = parseRecipientListInput({
    rawText: 'first@example.com\nJane Doe <jane@example.org>',
    filename: 'contacts.txt',
  });
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].email, 'first@example.com');
  assert.equal(res.rows[1].email, 'jane@example.org');
  assert.equal(res.rows[1].name, 'Jane Doe');
});

test('parses .txt, .md, and .html email body files and strips dangerous scripts', async () => {
  const txtParsed = await parseEmailBodyFile(
    Buffer.from('Subject: Flash Sale {{name}}\n\nHello {{name}},\nSave 20% today!'),
    'promo.txt'
  );
  assert.equal(txtParsed.suggestedSubject, 'Flash Sale {{name}}');
  assert.equal(txtParsed.sourceType, 'txt');
  assert.ok(txtParsed.bodyHtml.includes('Save 20% today!'));
  assert.deepEqual(txtParsed.detectedVariables, ['name']);

  const mdParsed = await parseEmailBodyFile(
    Buffer.from('# Spring Announcement\n\nHi **{{name}}**, visit [our shop](https://example.com).'),
    'announcement.md'
  );
  assert.equal(mdParsed.suggestedSubject, 'Spring Announcement');
  assert.equal(mdParsed.sourceType, 'md');
  assert.ok(mdParsed.bodyHtml.includes('<strong>{{name}}</strong>'));
  assert.ok(mdParsed.bodyHtml.includes('https://example.com'));

  const htmlParsed = await parseEmailBodyFile(
    Buffer.from(
      '<html><head><title>VIP Offer</title></head><body><p>Hello</p><script>alert(1)</script></body></html>'
    ),
    'offer.html'
  );
  assert.equal(htmlParsed.suggestedSubject, 'VIP Offer');
  assert.ok(!htmlParsed.bodyHtml.includes('<script>'));
  assert.ok(htmlParsed.bodyHtml.includes('<p>Hello</p>'));
});
