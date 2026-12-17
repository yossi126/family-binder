/**
 * Insurance.gs — insurances (and anything else that expires and is renewed).
 *
 * One row per period. Rows that share an item_id are the same insurance over
 * the years; the period with the latest start is the current one and the rest
 * are its history, so renewing never needs an explicit "archive" step. kind
 * and title describe the insurance and are kept in step on all its rows.
 * Documents of a period are rows in `documents` with topic='insurance' and
 * ref_id = the period id.
 */

var INS_KINDS = ['car', 'home', 'pet', 'care', 'license', 'other'];

function insForClient_() {
  return readAll_(TAB_INS).sort(function (a, b) {
    return str_(b.start).localeCompare(str_(a.start));
  });
}

/** Creates a period (a new insurance, or a renewal when item_id is given) or edits one. */
function actInsSave_(req) {
  var kind = str_(req.kind);
  if (INS_KINDS.indexOf(kind) < 0) throw new Error('bad_request');
  var start = normDate_(req.start);
  if (!start) throw new Error('חסר תאריך התחלה');
  var end = str_(req.end) ? normDate_(req.end) : '';
  if (str_(req.end) && !end) throw new Error('תאריך סיום לא תקין');
  if (end && end < start) throw new Error('תאריך הסיום לפני ההתחלה');
  var fields = {
    kind: kind,
    title: str_(req.title).slice(0, 60),
    company: str_(req.company).slice(0, 80),
    start: start,
    end: end,
    cost: str_(req.cost).replace(/[^\d.]/g, ''),
    updated_at: nowIso_()
  };

  var id = str_(req.id);
  var row;
  if (id) {
    var existing = getRow_(TAB_INS, id);
    if (!existing) throw new Error('התקופה לא נמצאה');
    fields.item_id = existing.item_id;
    row = updateRow_(TAB_INS, id, fields);
  } else {
    var itemId = str_(req.itemId);
    if (itemId && !readAll_(TAB_INS).some(function (r) { return r.item_id === itemId; })) {
      throw new Error('הביטוח לא נמצא');
    }
    fields.id = uuid_();
    fields.item_id = itemId || uuid_();
    fields.created_at = fields.updated_at;
    row = insertRow_(TAB_INS, fields);
  }
  // kind and title belong to the insurance, not to one year of it
  readAll_(TAB_INS).forEach(function (r) {
    if (r.item_id === row.item_id && r.id !== row.id && (r.kind !== row.kind || r.title !== row.title)) {
      updateRow_(TAB_INS, r.id, { kind: row.kind, title: row.title });
    }
  });
  return { insurance: insForClient_() };
}

/**
 * Removes one period. Its document rows go with it; the files stay in the
 * Drive folder, as with a deleted appointment.
 */
function actInsDelete_(req) {
  var id = str_(req.id);
  if (!getRow_(TAB_INS, id)) throw new Error('התקופה לא נמצאה');
  readAll_(TAB_DOCS).forEach(function (d) {
    if (d.topic === 'insurance' && d.ref_id === id) deleteRow_(TAB_DOCS, d.id);
  });
  deleteRow_(TAB_INS, id);
  return { insurance: insForClient_(), id: id };
}
