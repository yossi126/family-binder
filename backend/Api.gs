/**
 * Api.gs — the web app entry points.
 *
 * Transport notes that are easy to get wrong:
 *  - The client posts JSON as text/plain. Apps Script never answers OPTIONS,
 *    so any content-type that triggers a CORS preflight would fail outright.
 *  - /exec answers 302 to googleusercontent; clients must follow redirects.
 *  - Responses are always HTTP 200 with {ok:false,error} inside — an error
 *    status would surface to the browser as an opaque CORS failure.
 */

function doGet() {
  return json_({ ok: true, version: VERSION, time: nowIso_() });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (parseErr) {
    return json_({ ok: false, error: 'bad_request' });
  }

  try {
    if (str_(req.pin) !== requireProp_(PROP_PIN, 'הגדר Script Property בשם PIN')) {
      return json_({ ok: false, error: 'unauthorized' });
    }
  } catch (authErr) {
    logErr_('auth', authErr);
    return json_({ ok: false, error: 'server_not_configured' });
  }

  var action = str_(req.action);
  var handler = ACTIONS[action];
  if (!handler) return json_({ ok: false, error: 'unknown_action: ' + action });

  // Reads take no lock, so several photos can be fetched side by side.
  var needsLock = action !== 'bootstrap' && action !== 'medications.photo.fetch';
  var lock = null;
  try {
    if (needsLock) {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(25000)) return json_({ ok: false, error: 'busy' });
    }
    return json_({ ok: true, data: handler(req) });
  } catch (err) {
    logErr_('action ' + action, err);
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================== action table

var ACTIONS = {
  'bootstrap':           actBootstrap_,
  'appointments.create': actApptCreate_,
  'appointments.update': actApptUpdate_,
  'appointments.delete': actApptDelete_,
  'notes.add':           actNoteAdd_,
  'notes.delete':        actNoteDelete_,
  'documents.upload':    actDocUpload_,
  'documents.update':    actDocUpdate_,
  'documents.delete':    actDocDelete_,
  'documents.fetch':     actDocFetch_,
  'medications.save':    actMedsSave_,
  'pet.profile.save':    actPetProfileSave_,
  'pet.visit.save':      actPetVisitSave_,
  'pet.visit.delete':    actPetVisitDelete_,
  'insurance.save':      actInsSave_,
  'insurance.delete':    actInsDelete_,
  'medications.photo.upload': actMedPhotoUpload_,
  'medications.photo.delete': actMedPhotoDelete_,
  'medications.photo.fetch':  actMedPhotoFetch_,
  'migration.import':    actMigrationImport_,
  'migration.status':    actMigrationStatus_,
  'diagnose':            actDiagnose_
};

/** Read-only counts used to verify the migration. Writes nothing. */
function actDiagnose_() {
  return {
    calendar: countCalendarEvents(),
    rows: countBinderRows(),
    folders: countApptFolders()
  };
}

// ------------------------------------------------------------------ reading

function actBootstrap_() {
  var appts = readAll_(TAB_APPTS);
  var docs = readAll_(TAB_DOCS);
  var notes = readAll_(TAB_NOTES);

  appts.sort(function (a, b) {
    return (a.date + a.time).localeCompare(b.date + b.time);
  });
  notes.sort(function (a, b) {
    return str_(a.created_at).localeCompare(str_(b.created_at));
  });
  docs.sort(function (a, b) {
    return str_(b.uploaded_at).localeCompare(str_(a.uploaded_at));
  });

  return {
    appointments: appts,
    documents: docs,
    notes: notes,
    meta: {
      schema_version: metaGet_('schema_version'),
      server_time: nowIso_(),
      // Two small JSON documents kept in the meta tab, so they travel behind
      // the PIN with everything else and never live in the public site code.
      medications: medsForClient_(),
      timeline_periods: metaJson_('timeline_periods')
    },
    // Present only from this version on: the client shows the pet page when it is.
    pet: petForClient_(),
    insurance: insForClient_()
  };
}

/** A meta value holding JSON, parsed; null when absent or unreadable. */
function metaJson_(key) {
  var raw = str_(metaGet_(key));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

// -------------------------------------------------------------- medications

/**
 * The medication schedule is one document: the list as the user ordered it
 * plus the free-text notes printed under it. A medication is one entry however
 * many times a day it is taken, so its photos belong to it once. The list is
 * always saved whole — it is short, and a whole-document write cannot leave it
 * half-updated.
 */
function medItem_(m) {
  m = m || {};
  var cut = function (v, n) { return str_(v).slice(0, n); };
  // Entries saved before a medication could have several times carry `when`.
  var rawTimes = Array.isArray(m.times) ? m.times : (str_(m.when) ? [m.when] : []);
  var times = [];
  rawTimes.forEach(function (t) {
    t = cut(t, 20);
    if (t && times.indexOf(t) < 0 && times.length < 8) times.push(t);
  });
  var photos = (Array.isArray(m.photos) ? m.photos : []).map(function (p) {
    return { id: cut(p && p.id, 100), name: cut(p && p.name, 120) };
  }).filter(function (p) { return p.id; }).slice(0, 12);
  return {
    id: cut(m.id, 60) || uuid_(),
    name: cut(m.name, 120),
    generic: cut(m.generic, 160),
    weekly: m.weekly === true,
    times: times,
    // Read by site versions from before `times`; a cached old page must not
    // show a medication with no hour.
    when: times[0] || '',
    amount: cut(m.amount, 160),
    purpose: cut(m.purpose, 160),
    photos: photos
  };
}

/** The stored document in today's shape; an empty one when nothing is saved. */
function medsDoc_() {
  var doc = metaJson_('medications');
  if (!doc || !Array.isArray(doc.items)) return { items: [], notes: '', updated_at: '' };
  return { items: doc.items.map(medItem_), notes: str_(doc.notes), updated_at: str_(doc.updated_at) };
}

/** Always an object: its presence is how the client knows this backend has medications. */
function medsForClient_() {
  return medsDoc_();
}

function medsWrite_(items, notes) {
  var doc = { items: items, notes: notes, updated_at: nowIso_() };
  metaSet_('medications', JSON.stringify(doc));
  return doc;
}

function medPhotoIds_(items) {
  var ids = [];
  items.forEach(function (m) { m.photos.forEach(function (p) { ids.push(p.id); }); });
  return ids;
}

function actMedsSave_(req) {
  if (!Array.isArray(req.items)) throw new Error('bad_request');
  if (req.items.length > 100) throw new Error('too_many_items');
  var before = medsDoc_();
  var known = medPhotoIds_(before.items);
  var items = req.items.map(medItem_).filter(function (m) { return m.name; });
  // A save may drop photos but never introduce one: photo ids only enter the
  // document through an upload, so the client cannot point it at other files.
  items.forEach(function (m) {
    m.photos = m.photos.filter(function (p) { return known.indexOf(p.id) >= 0; });
  });
  var kept = medPhotoIds_(items);
  var doc = medsWrite_(items, str_(req.notes).slice(0, 3000));
  known.forEach(function (id) {
    if (kept.indexOf(id) < 0) { try { trashFile_(id); } catch (e) { logErr_('meds photo trash', e); } }
  });
  return { medications: doc };
}

function medFind_(doc, medId) {
  for (var i = 0; i < doc.items.length; i++) if (doc.items[i].id === medId) return doc.items[i];
  throw new Error('התרופה לא נמצאה');
}

function actMedPhotoUpload_(req) {
  var base64 = str_(req.base64);
  if (!base64) throw new Error('לא התקבלה תמונה');
  if (str_(req.mimeType).indexOf('image/') !== 0) throw new Error('אפשר להעלות רק תמונה');
  var doc = medsDoc_();
  var med = medFind_(doc, str_(req.medId));
  if (med.photos.length >= 12) throw new Error('יותר מדי תמונות לתרופה אחת');
  var saved = saveFile_(medsFolder_(), str_(req.fileName), str_(req.mimeType), base64);
  med.photos.push({ id: saved.file_id, name: saved.file_name });
  return { medications: medsWrite_(doc.items, doc.notes), photo: { id: saved.file_id } };
}

function actMedPhotoDelete_(req) {
  var doc = medsDoc_();
  var med = medFind_(doc, str_(req.medId));
  var photoId = str_(req.photoId);
  var had = med.photos.length;
  med.photos = med.photos.filter(function (p) { return p.id !== photoId; });
  if (med.photos.length === had) throw new Error('התמונה לא נמצאה');
  var out = medsWrite_(doc.items, doc.notes);
  try { trashFile_(photoId); } catch (e) { logErr_('meds photo trash', e); }
  return { medications: out };
}

/** Bytes of one photo — only a file the schedule itself lists. */
function actMedPhotoFetch_(req) {
  var photoId = str_(req.photoId);
  if (medPhotoIds_(medsDoc_().items).indexOf(photoId) < 0) throw new Error('התמונה לא נמצאה');
  var got = readFile_(photoId);
  return { id: photoId, mime: got.mime, base64: got.base64 };
}

// ------------------------------------------------------------- appointments

/** Picks only the fields a client is allowed to set on an appointment. */
function apptFields_(req) {
  return {
    doctor:    str_(req.doctor),
    specialty: str_(req.specialty),
    date:      normDate_(req.date),
    time:      normTime_(req.time),
    location:  str_(req.location),
    companion: str_(req.companion)
  };
}

/**
 * Order matters: folder → event → row. If the row write fails the projections
 * are rolled back, so a half-created appointment never survives.
 */
function actApptCreate_(req) {
  var f = apptFields_(req);
  if (!f.doctor) throw new Error('חסר שם רופא/מכון');
  if (!f.date) throw new Error('חסר תאריך');
  if (!f.time) throw new Error('חסרה שעה');

  var id = uuid_();
  var firstNote = str_(req.firstNote);
  var noteList = firstNote ? [{ text: firstNote }] : [];

  var folder = null, eventId = '';
  try {
    folder = createApptFolder_(f);
    var withFolder = {
      doctor: f.doctor, specialty: f.specialty, date: f.date, time: f.time,
      location: f.location, companion: f.companion, folder_id: folder.getId()
    };
    eventId = createEvent_(withFolder, noteList);

    var now = nowIso_();
    var row = {
      id: id, doctor: f.doctor, specialty: f.specialty, date: f.date, time: f.time,
      location: f.location, companion: f.companion,
      event_id: eventId, folder_id: folder.getId(),
      created_at: now, updated_at: now
    };
    insertRow_(TAB_APPTS, row);

    if (firstNote) {
      insertRow_(TAB_NOTES, {
        id: uuid_(), appointment_id: id, text: firstNote, created_at: now
      });
    }
    return { appointment: row, notes: notesFor_(id) };
  } catch (err) {
    // roll back the projections so no orphan event/folder is left behind
    if (eventId) { try { deleteEvent_(eventId); } catch (e2) { logErr_('rollback event', e2); } }
    if (folder) { try { folder.setTrashed(true); } catch (e3) { logErr_('rollback folder', e3); } }
    throw err;
  }
}

function actApptUpdate_(req) {
  var id = str_(req.id);
  var existing = getRow_(TAB_APPTS, id);
  if (!existing) throw new Error('התור לא נמצא');

  var patch = {};
  ['doctor', 'specialty', 'location', 'companion'].forEach(function (k) {
    if (Object.prototype.hasOwnProperty.call(req, k)) patch[k] = str_(req[k]);
  });
  if (Object.prototype.hasOwnProperty.call(req, 'date')) {
    patch.date = normDate_(req.date);
    if (!patch.date) throw new Error('תאריך לא תקין');
  }
  if (Object.prototype.hasOwnProperty.call(req, 'time')) {
    patch.time = normTime_(req.time);
    if (!patch.time) throw new Error('שעה לא תקינה');
  }
  patch.updated_at = nowIso_();

  var updated = updateRow_(TAB_APPTS, id, patch);
  var notes = notesFor_(id);

  renameApptFolder_(updated.folder_id, updated);
  var newEventId = updateEvent_(updated, notes);
  if (newEventId && newEventId !== updated.event_id) {
    updated = updateRow_(TAB_APPTS, id, { event_id: newEventId });
  }
  return { appointment: updated, notes: notes };
}

/**
 * Deleting an appointment removes the row and the calendar event, but the
 * documents survive: the folder moves to the archive and the document rows
 * keep pointing at the old appointment id as history.
 */
function actApptDelete_(req) {
  var id = str_(req.id);
  var existing = getRow_(TAB_APPTS, id);
  if (!existing) throw new Error('התור לא נמצא');

  var eventDeleted = deleteEvent_(existing.event_id);
  var archived = archiveApptFolder_(existing.folder_id);

  // The document rows go with the appointment, or they linger as orphans the
  // UI can never show while still counting towards "מסמכים בדרייב". The files
  // themselves are NOT trashed — they ride along inside the archived folder.
  var docsRemoved = 0;
  readAll_(TAB_DOCS).forEach(function (d) {
    if (String(d.appointment_id) === id) { deleteRow_(TAB_DOCS, d.id); docsRemoved++; }
  });

  deleteRow_(TAB_APPTS, id);

  return { id: id, event_deleted: eventDeleted, folder_archived: archived,
           documents_removed: docsRemoved };
}

// -------------------------------------------------------------------- notes

function notesFor_(apptId) {
  return readAll_(TAB_NOTES)
    .filter(function (n) { return n.appointment_id === String(apptId); })
    .sort(function (a, b) { return str_(a.created_at).localeCompare(str_(b.created_at)); });
}

function actNoteAdd_(req) {
  var apptId = str_(req.appointmentId);
  var text = str_(req.text);
  if (!text) throw new Error('הערה ריקה');
  var appt = getRow_(TAB_APPTS, apptId);
  if (!appt) throw new Error('התור לא נמצא');

  var note = { id: uuid_(), appointment_id: apptId, text: text, created_at: nowIso_() };
  insertRow_(TAB_NOTES, note);

  var notes = notesFor_(apptId);
  updateEvent_(appt, notes);   // keep the calendar description in sync
  return { note: note, notes: notes };
}

/**
 * Removes one note. The calendar description is rebuilt from what is left, so
 * a note deleted here also disappears from the event.
 */
function actNoteDelete_(req) {
  var id = str_(req.id);
  var note = getRow_(TAB_NOTES, id);
  if (!note) throw new Error('ההערה לא נמצאה');

  deleteRow_(TAB_NOTES, id);

  var apptId = str_(note.appointment_id);
  var notes = apptId ? notesFor_(apptId) : [];
  if (apptId) {
    var appt = getRow_(TAB_APPTS, apptId);
    if (appt) updateEvent_(appt, notes);
  }
  return { id: id, notes: notes };
}

// ---------------------------------------------------------------- documents

/**
 * Uploads one file. An empty appointmentId stores it under the general folder.
 * replaceId fills in a placeholder row left by the migration (status=missing).
 */
function actDocUpload_(req) {
  var apptId = str_(req.appointmentId);
  var base64 = str_(req.base64);
  if (!base64) throw new Error('לא התקבל קובץ');
  var topic = str_(req.topic);
  if (topic && DOC_TOPICS.indexOf(topic) < 0) throw new Error('bad_request');
  if (topic && apptId) throw new Error('bad_request');
  // an insurance document belongs to one period of one insurance
  var refId = str_(req.refId);
  if (topic === 'insurance' && (!refId || !getRow_(TAB_INS, refId))) throw new Error('תקופת הביטוח לא נמצאה');
  if (topic !== 'insurance') refId = '';

  var folder, appt = null;
  if (topic) {
    folder = topicFolder_(topic);
  } else if (apptId) {
    appt = getRow_(TAB_APPTS, apptId);
    if (!appt) throw new Error('התור לא נמצא');
    folder = str_(appt.folder_id) ? folderById_(appt.folder_id) : createApptFolder_(appt);
    if (!str_(appt.folder_id)) updateRow_(TAB_APPTS, apptId, { folder_id: folder.getId() });
  } else {
    folder = generalFolder_();
  }

  var saved = saveFile_(folder, str_(req.fileName), str_(req.mimeType), base64);
  var replaceId = str_(req.replaceId);

  if (replaceId) {
    var placeholder = getRow_(TAB_DOCS, replaceId);
    if (placeholder) {
      var merged = updateRow_(TAB_DOCS, replaceId, {
        file_id: saved.file_id, file_name: saved.file_name, mime: saved.mime,
        size: saved.size, web_view_link: saved.web_view_link,
        status: 'ok', uploaded_at: nowIso_(),
        description: Object.prototype.hasOwnProperty.call(req, 'description')
          ? str_(req.description) : placeholder.description
      });
      return { document: merged, replaced: replaceId };
    }
  }

  var row = {
    id: uuid_(), appointment_id: apptId, file_id: saved.file_id,
    file_name: saved.file_name, mime: saved.mime, size: saved.size,
    description: str_(req.description), web_view_link: saved.web_view_link,
    status: 'ok', uploaded_at: nowIso_(), topic: topic, ref_id: refId
  };
  if (topic) ensureDocsHeader_();
  insertRow_(TAB_DOCS, row);
  return { document: row };
}

function actDocUpdate_(req) {
  var id = str_(req.id);
  if (!getRow_(TAB_DOCS, id)) throw new Error('המסמך לא נמצא');
  return { document: updateRow_(TAB_DOCS, id, { description: str_(req.description) }) };
}

/**
 * Returns the file bytes themselves, so the site can view or share the real
 * document rather than a Drive link the recipient may not be able to open.
 * A file too large to inline answers ok:false/too_large and the caller falls
 * back to web_view_link.
 */
function actDocFetch_(req) {
  var id = str_(req.id);
  var doc = getRow_(TAB_DOCS, id);
  if (!doc) throw new Error('המסמך לא נמצא');
  if (!str_(doc.file_id)) throw new Error('המסמך עדיין לא הועלה');
  try {
    var got = readFile_(doc.file_id);
    return {
      id: id, file_name: got.file_name, mime: got.mime,
      size: got.size, base64: got.base64
    };
  } catch (e) {
    if (e && e.tooLarge) return { id: id, too_large: true, web_view_link: str_(doc.web_view_link) };
    throw e;
  }
}

/** Only for a file uploaded by mistake — it trashes the Drive file too. */
function actDocDelete_(req) {
  var id = str_(req.id);
  var doc = getRow_(TAB_DOCS, id);
  if (!doc) throw new Error('המסמך לא נמצא');
  var trashed = trashFile_(doc.file_id);
  deleteRow_(TAB_DOCS, id);
  return { id: id, file_trashed: trashed };
}
