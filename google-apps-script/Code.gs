/**
 * STEM4Girls registration backend (Google Sheets + Apps Script).
 *
 * SETUP (about 5 minutes)
 * 1. In the Google account that will own the data, create a blank Google Sheet
 *    (sheets.new). Name it e.g. "STEM4Health Registrations 2026".
 * 2. In that Sheet: Extensions -> Apps Script. Delete the sample code, paste this
 *    whole file, and click Save.
 * 3. Proposal template: upload "S4HM05 - STEM4Health Proposal.docx" to Drive, open it,
 *    File -> Save as Google Docs, and paste that Google Doc's ID (the part between
 *    /d/ and /edit in its URL) into PROPOSAL_TEMPLATE_ID below. Each team gets a copy.
 *    Then edit the rest of CONFIG if needed (program name, deadline, emails).
 * 4. Optional but recommended: left sidebar -> Services (+) -> "Drive API" -> Add.
 *    This lets the script share team folders WITHOUT Google's extra
 *    "X shared a folder with you" email. Without it, sharing still works.
 * 5. In the toolbar, choose the function "setup" and click Run. Approve the
 *    permissions Google asks for (it says "unverified app" because it is your own
 *    script: Advanced -> Go to project). This creates the "Registrations" tab
 *    with all column headers, and the Drive folder "2026-2027 STEM4Health Submissions"
 *    with its Elementary / Middle / High School folders (link printed in the log).
 * 6. Deploy -> New deployment -> type "Web app".
 *      Execute as:     Me
 *      Who has access: Anyone
 *    Click Deploy and copy the Web app URL (ends in /exec).
 * 7. Paste that URL into REGISTRATION_ENDPOINT at the top of js/script.js.
 *
 * If you change this code later: Deploy -> Manage deployments -> edit (pencil) ->
 * Version: New version -> Deploy. The URL stays the same.
 *
 * Registration IDs: one counter per category.
 *   Elementary -> S4HE01, S4HE02, ...
 *   Middle     -> S4HM01, S4HM02, ...
 *   High       -> S4HH01, S4HH02, ...
 * After 99 the numbers simply keep growing (S4HE100). Deleted rows never free up
 * an ID, so IDs are never reused.
 *
 * Team folders, one per registration:
 *   2026-2027 STEM4Health Submissions / Elementary School / S4HE01 /
 *     S4HE01 - STEM4Health Proposal   (copy of the template Google Doc)
 * Only the registrant's email (and you, the owner) can access the team folder; they
 * can edit and upload but cannot share it with others.
 */

const CONFIG = {
  SHEET_NAME: 'Registrations',
  ID_PREFIX: { Elementary: 'S4HE', Middle: 'S4HM', High: 'S4HH' },
  CATEGORY_LABEL: {
    Elementary: 'Elementary School (1st-5th grade)',
    Middle: 'Middle School (6th-8th grade)',
    High: 'High School (9th-12th grade)',
  },
  PROGRAM_NAME: 'STEM4Health 26/27',
  PROPOSAL_DEADLINE: 'January 15, 2027',
  WEBSITE_URL: 'https://stem4girls.org',
  LOGO_URL: 'https://stem4girls.org/images/logo-inverse.png',

  CREATE_TEAM_FOLDER: true,
  // Leave '' and setup() creates a folder with this name in your Drive.
  // Or paste the ID of an existing folder (the part after /folders/ in its URL).
  TEAM_FOLDERS_PARENT_ID: '',
  TEAM_FOLDERS_PARENT_NAME: '2026-2027 STEM4Health Submissions',
  CATEGORY_FOLDER: {
    Elementary: 'Elementary School',
    Middle: 'Middle School',
    High: 'High School',
  },
  // Google Doc copied into every team folder as "<ID> - STEM4Health Proposal".
  // '' = no document, the folder stays empty.
  PROPOSAL_TEMPLATE_ID: '1G__h1CEZs55_MDE_dDNBmz8VsikgMsFF0IFvYf6fhgQ',
  PROPOSAL_DOC_SUFFIX: ' - STEM4Health Proposal',
  // Writes the Registration ID, team leader and category at the top of each copy.
  STAMP_PROPOSAL_DOC: true,

  SEND_CONFIRMATION_EMAIL: true,
  EMAIL_SENDER_NAME: 'STEM4Girls',
  REPLY_TO: 'stem4challenge@gmail.com',
  // Email(s) to notify on every new registration, comma separated. '' = off.
  ORGANIZER_EMAIL: '',
};

const HEADERS = [
  'Registration ID', 'Submitted At', 'Team Leader Name', 'Email', 'Phone',
  'Country', 'Category', 'Team Size', 'Project Area', 'Message',
  'How Did You Hear', 'Team Folder', 'Confirmation Email',
];
const COL_FOLDER = HEADERS.indexOf('Team Folder') + 1;
const COL_EMAIL_STATUS = HEADERS.indexOf('Confirmation Email') + 1;

/** Run once from the editor to create the tab and headers. Safe to run again. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = ss.getSheets().length === 1 && ss.getSheets()[0].getLastRow() === 0
      ? ss.getSheets()[0].setName(CONFIG.SHEET_NAME)
      : ss.insertSheet(CONFIG.SHEET_NAME);
  }
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
    .setFontWeight('bold').setBackground('#9c27b0').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  // Store everything as plain text so phone numbers like "+1 555..." stay as typed.
  sheet.getRange(2, 1, sheet.getMaxRows() - 1, HEADERS.length).setNumberFormat('@');
  sheet.getRange(2, 2, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sheet.autoResizeColumns(1, HEADERS.length);

  if (CONFIG.CREATE_TEAM_FOLDER) {
    const parent = getTeamFoldersParent_();
    Object.keys(CONFIG.CATEGORY_FOLDER).forEach(getCategoryFolder_);
    console.log('Team folders will be created in: ' + parent.getUrl());
    if (CONFIG.PROPOSAL_TEMPLATE_ID) {
      const template = DriveApp.getFileById(CONFIG.PROPOSAL_TEMPLATE_ID); // throws if wrong ID
      if (template.getMimeType() !== MimeType.GOOGLE_DOCS) {
        throw new Error('PROPOSAL_TEMPLATE_ID must be a Google Doc, not a .docx. ' +
          'Open the file in Drive and use File -> Save as Google Docs.');
      }
      console.log('Proposal template: ' + template.getName());
    } else {
      console.warn('PROPOSAL_TEMPLATE_ID is empty: team folders will be created without the proposal doc.');
    }
  }
}

/** The folder that holds every team folder. Created on first use if not configured. */
function getTeamFoldersParent_() {
  if (CONFIG.TEAM_FOLDERS_PARENT_ID) return DriveApp.getFolderById(CONFIG.TEAM_FOLDERS_PARENT_ID);
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('TEAM_FOLDERS_PARENT_ID');
  if (savedId) {
    try { return DriveApp.getFolderById(savedId); } catch (err) { /* deleted: recreate */ }
  }
  const folder = DriveApp.createFolder(CONFIG.TEAM_FOLDERS_PARENT_NAME);
  props.setProperty('TEAM_FOLDERS_PARENT_ID', folder.getId());
  return folder;
}

/**
 * "Elementary School" / "Middle School" / "High School" inside the main folder.
 * Reuses a folder with that name if one exists, otherwise creates it. Runs under a lock
 * so two registrations arriving together cannot create the same folder twice.
 */
function getCategoryFolder_(category) {
  const name = CONFIG.CATEGORY_FOLDER[category];
  const key = 'CATEGORY_FOLDER_' + category;
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const parent = getTeamFoldersParent_();
    const savedId = props.getProperty(key);
    if (savedId) {
      try {
        const saved = DriveApp.getFolderById(savedId);
        if (!saved.isTrashed()) return saved;
      } catch (err) { /* deleted: find or recreate */ }
    }
    const existing = parent.getFoldersByName(name);
    const folder = existing.hasNext() ? existing.next() : parent.createFolder(name);
    props.setProperty(key, folder.getId());
    return folder;
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  try {
    const p = (e && e.parameter) || {};

    // Honeypot: humans never fill this hidden field. Pretend success for bots.
    if (p.website) return json_({ ok: true, id: 'S4H00' });

    const data = {
      name: clean_(p.teamLeaderName, 200),
      email: clean_(p.email, 254).toLowerCase(),
      phone: clean_(p.phone, 40),
      country: clean_(p.country, 100),
      category: clean_(p.category, 20),
      teamSize: parseInt(p.teamSize, 10),
      projectArea: clean_(p.projectArea, 100),
      message: clean_(p.message, 5000),
      howDidYouHear: clean_(p.howDidYouHear, 100),
      terms: p.terms === 'on' || p.terms === 'true',
    };

    const error = validate_(data);
    if (error) return json_({ ok: false, error: error });

    const id = saveRegistration_(data);

    let folderUrl = '';
    if (CONFIG.CREATE_TEAM_FOLDER) {
      folderUrl = createTeamFolder_(id, data);
      setCell_(id, COL_FOLDER, folderUrl || 'Failed - create manually');
    }

    if (CONFIG.SEND_CONFIRMATION_EMAIL) {
      setCell_(id, COL_EMAIL_STATUS, sendConfirmation_(id, data, folderUrl));
    }
    notifyOrganizers_(id, data);

    return json_({ ok: true, id: id });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'Server error. Please try again.' });
  }
}

/** Lets you open the /exec URL in a browser to check the deployment is live. */
function doGet() {
  return json_({ ok: true, service: 'STEM4Girls registration' });
}

function validate_(d) {
  if (!d.name) return 'Team leader name is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return 'A valid email is required.';
  if (!/^[\d\s\-+()]{5,}$/.test(d.phone)) return 'A valid phone number is required.';
  if (!d.country) return 'Country is required.';
  if (!CONFIG.ID_PREFIX[d.category]) return 'Please choose an age category.';
  if (!(d.teamSize >= 4 && d.teamSize <= 10)) return 'Team size must be between 4 and 10.';
  if (!d.terms) return 'You must accept the Privacy Policy.';
  return null;
}

/** Assigns the next ID for the category and appends the row, under a lock. */
function saveRegistration_(d) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000); // waits if other teams are submitting at the same moment
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) throw new Error('Run setup() first.');

    const prefix = CONFIG.ID_PREFIX[d.category];
    const id = prefix + String(nextNumber_(sheet, prefix)).padStart(2, '0');

    sheet.appendRow([
      id, new Date(), safe_(d.name), safe_(d.email), safe_(d.phone), safe_(d.country),
      CONFIG.CATEGORY_LABEL[d.category], String(d.teamSize), safe_(d.projectArea),
      safe_(d.message), safe_(d.howDidYouHear), 'Pending', 'Pending',
    ]);
    SpreadsheetApp.flush();
    return id;
  } finally {
    lock.releaseLock();
  }
}

function nextNumber_(sheet, prefix) {
  const last = sheet.getLastRow();
  if (last < 2) return 1;
  const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  let max = 0;
  ids.forEach(function (row) {
    const v = String(row[0]);
    if (v.indexOf(prefix) === 0) {
      const n = parseInt(v.slice(prefix.length), 10);
      if (n > max) max = n;
    }
  });
  return max + 1;
}

/**
 * Creates <category folder>/S4HE01 with a copy of the proposal doc inside, shared only
 * with the registrant (the doc inherits the folder's sharing).
 */
function createTeamFolder_(id, d) {
  try {
    const folder = getCategoryFolder_(d.category).createFolder(id);
    folder.setShareableByEditors(false); // the team cannot share it onwards
    copyProposalDoc_(folder, id, d);
    shareFolder_(folder, d.email);
    return folder.getUrl();
  } catch (err) {
    console.error('Team folder failed for ' + id, err);
    return '';
  }
}

/** Puts "<ID> - STEM4Health Proposal" in the team folder. A failure here keeps the folder. */
function copyProposalDoc_(folder, id, d) {
  if (!CONFIG.PROPOSAL_TEMPLATE_ID) return;
  try {
    const copy = DriveApp.getFileById(CONFIG.PROPOSAL_TEMPLATE_ID)
      .makeCopy(id + CONFIG.PROPOSAL_DOC_SUFFIX, folder);
    copy.setShareableByEditors(false);
    if (CONFIG.STAMP_PROPOSAL_DOC) {
      const body = DocumentApp.openById(copy.getId()).getBody();
      const stamp = body.insertParagraph(0,
        'Registration ID: ' + id + '   |   Team Leader: ' + d.name +
        '   |   ' + CONFIG.CATEGORY_LABEL[d.category]);
      stamp.setHeading(DocumentApp.ParagraphHeading.NORMAL).editAsText().setBold(true);
    }
  } catch (err) {
    console.error('Proposal doc failed for ' + id, err);
  }
}

/** Gives the registrant edit access, without Google's own share email when possible. */
function shareFolder_(folder, email) {
  try {
    if (typeof Drive !== 'undefined') { // "Drive API" advanced service enabled
      if (Drive.Permissions.create) { // Drive API v3
        Drive.Permissions.create({ role: 'writer', type: 'user', emailAddress: email },
          folder.getId(), { sendNotificationEmail: false, supportsAllDrives: true });
      } else { // Drive API v2
        Drive.Permissions.insert({ role: 'writer', type: 'user', value: email },
          folder.getId(), { sendNotificationEmails: false, supportsAllDrives: true });
      }
      return;
    }
  } catch (err) {
    // e.g. the email is not a Google account: Google then requires an invite email.
    console.warn('Silent share failed, falling back to normal share', err);
  }
  folder.addEditor(email);
}

function sendConfirmation_(id, d, folderUrl) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return 'Quota reached - send manually';

    const folderHtml = folderUrl
      ? '<p style="margin:0 0 16px">Note: Only this email will have access to this folder.</p>' +
        '<p style="margin:0 0 8px;text-align:center">' +
        '<a href="' + folderUrl + '" style="display:inline-block;background:#9c27b0;color:#ffffff;' +
        'text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:6px">Open your project folder</a></p>' +
        '<p style="margin:0 0 16px;font-size:13px;color:#64748b;word-break:break-all">Folder Link: ' +
        '<a href="' + folderUrl + '" style="color:#9c27b0">' + folderUrl + '</a></p>'
      : '<p style="margin:0 0 16px">Your project folder link will be sent to you separately.</p>';

    const html =
      '<div style="background:#f6f3fa;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">' +
      '<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;overflow:hidden;' +
      'border-top:5px solid #ff6b9d;color:#1e293b;font-size:15px;line-height:1.6">' +
      '<div style="text-align:center;padding:24px 24px 8px">' +
      '<a href="' + CONFIG.WEBSITE_URL + '"><img src="' + CONFIG.LOGO_URL + '" alt="STEM4Girls" width="180" ' +
      'style="width:180px;max-width:60%;height:auto;border:0"></a></div>' +
      '<div style="padding:8px 28px 28px">' +
      '<h2 style="margin:0 0 16px;font-size:20px;color:#9c27b0;text-align:center">' +
      CONFIG.PROGRAM_NAME.split(' ')[0] + ' Registration ID</h2>' +
      '<p style="text-align:center;margin:0 0 20px"><span style="display:inline-block;font-size:26px;' +
      'font-weight:bold;letter-spacing:2px;color:#ff6b9d;border:2px dashed #ff6b9d;border-radius:8px;' +
      'padding:6px 20px">' + id + '</span></p>' +
      '<p style="margin:0 0 16px">Thank you for registering for ' + esc_(CONFIG.PROGRAM_NAME) +
      '! We have assigned you an ID (<strong>' + id + '</strong>), please upload your project materials ' +
      'into this folder when complete. Reminder that the deadline to submit your project proposal is <strong>' +
      esc_(CONFIG.PROPOSAL_DEADLINE) + '</strong>. For more information, please refer to the ' +
      '<a href="' + CONFIG.WEBSITE_URL + '" style="color:#9c27b0">stem4girls.org</a> website.</p>' +
      folderHtml +
      '<p style="margin:16px 0 0">Thank you,<br><strong>STEM4Girls</strong></p>' +
      '</div></div>' +
      '<p style="text-align:center;font-size:12px;color:#94a3b8;margin:16px 0 0">' +
      'Questions? Reply to this email or write to ' + CONFIG.REPLY_TO + '</p></div>';

    const text =
      'Thank you for registering for ' + CONFIG.PROGRAM_NAME + '! We have assigned you an ID (' + id +
      '), please upload your project materials into this folder when complete. Reminder that the deadline ' +
      'to submit your project proposal is ' + CONFIG.PROPOSAL_DEADLINE + '. For more information, please ' +
      'refer to the stem4girls.org website.\n\n' +
      (folderUrl ? 'Note: Only this email will have access to this folder.\n\nFolder Link: ' + folderUrl + '\n\n'
                 : 'Your project folder link will be sent to you separately.\n\n') +
      'Thank you,\nSTEM4Girls';

    MailApp.sendEmail({
      to: d.email,
      subject: CONFIG.PROGRAM_NAME.split(' ')[0] + ' Registration ID - ' + id,
      body: text,
      htmlBody: html,
      name: CONFIG.EMAIL_SENDER_NAME,
      replyTo: CONFIG.REPLY_TO,
    });
    return 'Sent';
  } catch (err) {
    console.error('Confirmation email failed', err);
    return 'Failed - send manually';
  }
}

function notifyOrganizers_(id, d) {
  if (!CONFIG.ORGANIZER_EMAIL) return;
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return;
    MailApp.sendEmail({
      to: CONFIG.ORGANIZER_EMAIL,
      subject: 'New registration ' + id + ' - ' + d.name,
      body: [
        'ID: ' + id, 'Team leader: ' + d.name, 'Email: ' + d.email,
        'Phone: ' + d.phone, 'Country: ' + d.country,
        'Category: ' + CONFIG.CATEGORY_LABEL[d.category],
        'Team size: ' + d.teamSize, 'Project area: ' + d.projectArea,
        'Heard via: ' + d.howDidYouHear, '', d.message,
      ].join('\n'),
      name: CONFIG.EMAIL_SENDER_NAME,
    });
  } catch (err) {
    console.error('Organizer email failed', err);
  }
}

function setCell_(id, col, value) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_NAME);
  const found = sheet.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext();
  if (found) sheet.getRange(found.getRow(), col).setValue(value);
}

// ---- helpers ----

function clean_(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

/** Stops spreadsheet formula injection: text starting with = + - @ is stored as plain text. */
function safe_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function esc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
