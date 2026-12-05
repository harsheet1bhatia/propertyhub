/* PropertyHub backup -> Google Drive + Google Sheet
   Setup: script.google.com -> New project -> paste this -> change SECRET -> Deploy > New deployment >
   Web app (Execute as: Me, Who has access: Anyone) -> copy the /exec URL. */
const SECRET = 'CHANGE_THIS_SECRET';
const ROOT_NAME = 'PropertyHub Backup';
const SHEET_NAME = 'PropertyHub Data';
const TIME_LIMIT_MS = 4.5 * 60 * 1000;

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.key !== SECRET) return out_('forbidden');
    lock.waitLock(120000);
    const t0 = Date.now();
    const root = folder_(DriveApp.getRootFolder(), ROOT_NAME);
    const company = folder_(root, clean_(d.company || 'Company'));
    const ss = sheet_(root);
    (d.properties || []).forEach(p => {
      if (d.action === 'tour') saveTour_(company, ss, d, p, t0);
      else saveProperty_(company, ss, d, p, t0);
    });
    return out_('ok');
  } catch (err) {
    return out_('error ' + err);
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function saveProperty_(company, ss, d, p, t0) {
  const tab = tab_(ss, clean_(d.company || 'Company'), ['Updated', 'Property No', 'Sector', 'Location', 'Types & Rent', 'Caretaker Name', 'Caretaker Phone', 'Map Link', 'Details', 'Files', 'Drive Folder', 'Status', 'By']);
  const pf = folder_(company, 'Property ' + clean_(p.id) + ' - ' + clean_(p.sector || ''));
  let copied = 0;
  if (d.action !== 'delete') {
    for (const m of (p.media || [])) {
      if (Date.now() - t0 > TIME_LIMIT_MS) break;       // press Backup again to continue
      if (copyFile_(folder_(pf, clean_(m.folder || 'Other')), m)) copied++;
    }
  }
  const types = (p.units || []).map(u => u.type + ' ₹' + u.rent).join(' + ');
  const row = [new Date(), String(p.id), p.sector || '', p.location || '', types, p.caretaker || '', p.phone || '', p.map || '', p.details || '',
    (p.media || []).length, pf.getUrl(), d.action === 'delete' ? 'Deleted' : 'Active', d.admin || ''];
  upsert_(tab, String(p.id), 2, row);
}

function saveTour_(company, ss, d, p, t0) {
  const tab = tab_(ss, clean_(d.company || 'Company') + ' - Tours', ['Updated', 'Property No', 'Sector', 'Videos', 'Drive Folder', 'By']);
  const pf = folder_(folder_(company, 'Tours'), 'Property ' + clean_(p.id) + ' - ' + clean_(p.sector || ''));
  for (const m of (p.media || [])) {
    if (Date.now() - t0 > TIME_LIMIT_MS) break;
    copyFile_(pf, m);
  }
  tab.appendRow([new Date(), String(p.id), p.sector || '', (p.media || []).length, pf.getUrl(), d.admin || '']);
}

function copyFile_(folder, m) {
  try {
    const name = decodeURIComponent(String(m.url).split('?')[0].split('/').pop());
    if (folder.getFilesByName(name).hasNext()) return false;   // already saved
    const res = UrlFetchApp.fetch(m.url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return false;
    folder.createFile(res.getBlob().setName(name));
    return true;
  } catch (err) { return false; }   // e.g. file > 50 MB: link stays in the app / Cloudinary
}

function upsert_(tab, id, col, row) {
  const last = tab.getLastRow();
  if (last > 1) {
    const ids = tab.getRange(2, col, last - 1, 1).getValues().map(r => String(r[0]));
    const i = ids.indexOf(id);
    if (i >= 0) { tab.getRange(i + 2, 1, 1, row.length).setValues([row]); return; }
  }
  tab.appendRow(row);
}
function tab_(ss, name, header) {
  let t = ss.getSheetByName(name.slice(0, 90));
  if (!t) { t = ss.insertSheet(name.slice(0, 90)); t.appendRow(header); t.setFrozenRows(1); t.getRange(1, 1, 1, header.length).setFontWeight('bold'); }
  return t;
}
function sheet_(root) {
  const it = root.getFilesByName(SHEET_NAME);
  if (it.hasNext()) return SpreadsheetApp.open(it.next());
  const ss = SpreadsheetApp.create(SHEET_NAME);
  DriveApp.getFileById(ss.getId()).moveTo(root);
  return ss;
}
function folder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
const clean_ = s => String(s).replace(/[\\\/:*?"<>|#]/g, '-').trim() || 'x';
const out_ = t => ContentService.createTextOutput(t);
