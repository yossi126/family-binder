/**
 * Pet.gs — the pet's treatment log.
 *
 * Two pieces:
 *  - the profile, one JSON document in the meta tab: the pet's name and the
 *    treatment catalog (name, usual price, how many months until it is due
 *    again). The name lives here, never in the code.
 *  - the visits, one row each in pet_visits. A visit holds several treatments,
 *    stored as JSON in `items`: [{id, name, note}]. The catalog id ties a
 *    treatment to its interval; the name is kept too, so a visit still reads
 *    right after its catalog entry is renamed or removed.
 */

function petItem_(c) {
  c = c || {};
  var months = Math.round(Number(c.months) || 0);
  var price = Number(c.price);
  return {
    id: str_(c.id).slice(0, 60) || uuid_(),
    name: str_(c.name).slice(0, 80),
    price: isFinite(price) && price > 0 ? Math.round(price) : 0,
    months: months > 0 && months <= 120 ? months : 0
  };
}

function petProfile_() {
  var doc = metaJson_('pet_profile') || {};
  var catalog = (Array.isArray(doc.catalog) ? doc.catalog : []).map(petItem_)
    .filter(function (c) { return c.name; });
  return { name: str_(doc.name).slice(0, 40), catalog: catalog };
}

function petVisitOut_(row) {
  var items = [];
  try { items = JSON.parse(row.items || '[]'); } catch (e) { items = []; }
  return {
    id: row.id, date: row.date, items: Array.isArray(items) ? items : [],
    cost: row.cost, note: row.note, created_at: row.created_at, updated_at: row.updated_at
  };
}

function petVisits_() {
  return readAll_(TAB_PET).map(petVisitOut_).sort(function (a, b) {
    return str_(b.date).localeCompare(str_(a.date));
  });
}

function petForClient_() {
  return { profile: petProfile_(), visits: petVisits_() };
}

function actPetProfileSave_(req) {
  if (!Array.isArray(req.catalog) || req.catalog.length > 40) throw new Error('bad_request');
  var doc = {
    name: str_(req.name).slice(0, 40),
    catalog: req.catalog.map(petItem_).filter(function (c) { return c.name; }),
    updated_at: nowIso_()
  };
  metaSet_('pet_profile', JSON.stringify(doc));
  return { profile: petProfile_() };
}

/** Creates a visit, or updates it when an id is given. */
function actPetVisitSave_(req) {
  var date = normDate_(req.date);
  if (!date) throw new Error('חסר תאריך');
  var raw = Array.isArray(req.items) ? req.items : [];
  if (raw.length > 20) throw new Error('bad_request');
  var items = raw.map(function (it) {
    return { id: str_(it && it.id).slice(0, 60), name: str_(it && it.name).slice(0, 80),
             note: str_(it && it.note).slice(0, 120) };
  }).filter(function (it) { return it.name; });
  var note = str_(req.note).slice(0, 1000);
  if (!items.length && !note) throw new Error('סמן לפחות טיפול אחד או כתוב הערה');
  var cost = str_(req.cost).replace(/[^\d.]/g, '');
  var fields = { date: date, items: JSON.stringify(items), cost: cost, note: note, updated_at: nowIso_() };

  var id = str_(req.id);
  var row;
  if (id) {
    if (!getRow_(TAB_PET, id)) throw new Error('הביקור לא נמצא');
    row = updateRow_(TAB_PET, id, fields);
  } else {
    fields.id = uuid_();
    fields.created_at = fields.updated_at;
    row = insertRow_(TAB_PET, fields);
  }
  return { visit: petVisitOut_(row) };
}

function actPetVisitDelete_(req) {
  var id = str_(req.id);
  if (!deleteRow_(TAB_PET, id)) throw new Error('הביקור לא נמצא');
  return { id: id };
}

/** The documents tab predates its `topic` and `ref_id` columns; write their headers once. */
function ensureDocsHeader_() {
  var sh = tab_(TAB_DOCS);
  var cols = COLS[TAB_DOCS];
  var header = sh.getRange(1, 1, 1, cols.length);
  if (header.getDisplayValues()[0].join('|') !== cols.join('|')) {
    header.setValues([cols]).setFontWeight('bold');
  }
}
