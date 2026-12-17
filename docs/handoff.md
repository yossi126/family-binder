# handoff — family-binder

עודכן: 2026-12-17, סשן 5 (ביקורת UI, עמוד חיית מחמד, לשונית "עוד", בלי סרגל עליון בטלפון).

## איפה אנחנו

| Phase | מצב |
|---|---|
| 0 שלד | ✅ |
| 1 Backend (Apps Script) | ✅ אומת חי, 32/32 ב-`backend/test-api.sh` |
| 2 Frontend | ✅ אומת חי ב-390/1280 (Playwright) |
| 3 מיגרציה מהבוט | ✅ 13 תורים · 13 תיקיות · 11 מסמכים `missing` · 7 הערות · 13→13 אירועים ביומן (0 כפולים) |
| 4 GitHub Pages | ✅ חי, CORS אומת מה-origin האמיתי |
| עיצוב | ✅ חי (`b61e294`, `68e6cfd`). iOS 26: גופן מערכת (SF) במכשירי Apple ו-Heebo כגיבוי, גוף 17px, כותרות 34px, סרגל לשוניות צף מזכוכית שמתכווץ בגלילה, "+" בסרגל העליון. בהיר בלבד; הצבעים טוקנים, כך שמצב כהה הוא בלוק אחד. 🟡 לא נבדק באייפון |
| S5 בדיקה באייפון | 🟡 ראשוני תקין (המשתמש). מצלמה/HEIC/מסך-הבית עדיין אצלו |
| תיעוד למשתמש | ✅ `docs/user-guide.md` |
| צפייה/שיתוף של הקובץ עצמו | ✅ `documents.fetch`, backend `@8` |
| שיתוף באייפון (2 לחיצות) | 🟡 תוקן ואומת מול סימולציית activation — ממתין לאישור באייפון |
| Phase 5 גיבוי DB | ✅ בוצע; העותק המקומי נמחק ב-2026-12-03 לבקשת המשתמש |
| **S6 כיבוי הבוט** | ✅ שירות + טיימר גיבוי כבויים ומנוטרלים |
| תצוגת חודש + לוח | ✅ חי. דפדוף חודשים, לוח קומפקטי בטלפון ולוח מלא במחשב |
| רשימת תחומים סגורה + צבע לתחום | ✅ חי. 29 תורים, כולם עם תחום מהרשימה |
| ציר זמן (`#/timeline`) | ✅ חי. מיון, סינון רב-תחומי, הדפסה. 🟡 פס אשפוז/שיקום מוכן בקוד, **בלי נתונים** |
| תרופות (`#/meds`) | ✅ חי, backend `@10`. 14 תרופות, כמה שעות לתרופה, תמונות בדרייב, הדפסה עם/בלי תמונות |
| הדפסה מאייפון | ✅ המשתמש אישר (Safari + מסך הבית דרך תפריט השיתוף). ציר הזמן ממסך הבית: לא טופל |
| חיית מחמד (`#/pet`) | ✅ backend `@11` חי, 16 ביקורים יובאו (2022–2026) + מחירון 4 טיפולים. 🟡 ה-UI נבדק רק על עותק דמה; לא נבדק מול הנתונים האמיתיים / באייפון |
| לשונית "עוד" (`#/more`) | ✅ מחליפה את "מסמכים" בטלפון כשה-backend מחזיר `pet`; מובילה למסמכים כלליים ולחיית המחמד |
| מסמכים לפי נושא | ✅ עמודה `topic` ב-documents (`pet` / `insurance`), תיקייה לכל נושא נוצרת בשימוש הראשון. אומת חי (העלאה, דחיית נושא לא חוקי, מחיקה) |
| ביטוחים | ⬜ **הבא.** פוליסות + מסמכים (`topic=insurance` כבר נתמך בשרת) |
| רכב | ⬜ אחרי ביטוחים |
| רשימת משימות (to-do) | ⬜ ממתין להחלטות עיצוב (ראה progress) |

## מזהים תפעוליים (לא סודות)

| מה | ערך |
|---|---|
| אתר (Pages) | https://yossi126.github.io/family-binder/ |
| repo | https://github.com/yossi126/family-binder |
| Apps Script scriptId | `1PLyZP7Vl-dtaOPodtCE3oeC1q5-76oY0QMmVtcNCa95Tk2dCuh2Mn4Hj` |
| deployment id | `AKfycbwohxgzwAZOILyiA2GnO6WY35nK1hZU-bHx0txYKnOfrVhIGp5zE_ePL2kSViIM4WHj` |
| `/exec` URL | ב-`site/config.js` וב-`backend/.exec-url` |
| deployment version חי | `@11` ("pet treatment log + document topics") |
| PIN | **רק** ב-Script Properties + `backend/.pin` (git-ignored). לא בצ'אט. |

## פקודות

```bash
# backend (clasp 3.x — לא clasp deploy)
cd backend && clasp push --force && clasp create-deployment -i AKfycbwohxgzwAZOILyiA2GnO6WY35nK1hZU-bHx0txYKnOfrVhIGp5zE_ePL2kSViIM4WHj --description "v1"

# בדיקת backend מלאה (יוצרת ומוחקת תור בדיקה; קוראת PIN מ-backend/.pin)
bash backend/test-api.sh

# ספירות חיות (יומן / שורות / תיקיות) בלי לכתוב כלום
# POST {pin, action:"diagnose"} ל-/exec — ראה דוגמה ב-progress.md Phase 3

# אתר: פשוט
git push origin main       # .github/workflows/pages.yml מפרסם את site/
```

## מה אומת חי ומה לא

**אומת:** כל פעולות ה-API מול `/exec`; האתר ב-localhost מול ה-backend האמיתי (יצירה/עריכה/מחיקה/הערות/העלאת PDF דרך בורר קבצים); CORS מ-`https://yossi126.github.io`; טוקני העיצוב החיים ב-Pages.

**לא אומת (זה S5):** כניסה עם ה-PIN האמיתי מול כתובת ה-Pages (נמנעתי כדי לא להעביר PIN דרך הצ'אט); "הוסף למסך הבית" באייפון; העלאת **תמונה מהמצלמה** (הכיווץ ב-canvas ב-`api.js` לא נבדק על קובץ אמיתי מאייפון); HEIC.

## הבא — בדיוק

1. **רשימת משימות (to-do / action items)** — פיצ'ר חדש, עוד לא התחיל. המלצה שניתנה
   למשתמש: רשימה משלנו באתר (לשונית בגיליון, כמו הערות), עם קישור אופציונלי של
   משימה לתור, ולא Google Tasks. **שאלה פתוחה שהמשתמש לא ענה עליה:** האם צריך
   התראה בטלפון (אז משימה עם תאריך יעד נכנסת גם ליומן כאירוע) או שמספיק לראות
   באתר. לפי כללי המשתמש: להציג 2–3 אפשרויות UI ולחכות לאישור לפני קוד.
2. **תאריכי אשפוז ושיקום לציר הזמן** — הלקוח והשרת מוכנים (`meta.timeline_periods`,
   JSON של `[{from,to,label}]`), אבל אין פעולת כתיבה ואין נתונים. צריך מהמשתמש
   תאריכים מדויקים, ואז להזין ללשונית `meta` (ידנית או פעולת API חדשה).
3. **הדפסת ציר הזמן ממסך הבית באייפון** — תוקן (canvas + שיתוף), ממתין לבדיקה באייפון אחרי push.
   הפתרון קיים בתרופות (`shareMedsPages`: ציור על canvas → `navigator.share`).
4. **המשתמש:** לעבור על רשימת התרופות שורה-שורה מול ה-PDF המקורי (הוזנה מקריאת
   PDF), ולשתף את היומן עם האחות.
5. **מחיקת ה-VM** מקונסולת Oracle — כשהמשתמש מרוצה. **לא בסקופ**, צעד ידני.
   הגיבוי המקומי נמחק (2026-12-03) — מחיקת ה-VM תמחק גם את העותק האחרון של ה-DB.

## דברים לדעת

- **תיקיות בדיקה** נשארו תחת `ארכיון/` בדרייב (מ-`test-api.sh` ומבדיקות ה-fetch). לא מזיקות; אפשר למחוק ידנית.
- `documents.fetch` מוגבל ל-8MB (`MAX_FETCH_BYTES`). נמדד: 7MB עובר (תשובה 9.79MB), 9MB נדחה עם קישור.
- מחיקת תור מוחקת עכשיו גם את שורות המסמכים שלו. הקבצים **לא** נמחקים — הם נוסעים עם התיקייה לארכיון.
- **iOS מרשה `navigator.share` רק בתוך הלחיצה עצמה.** כל `await` לפניו הורג גם את השיתוף וגם את ה-fallback, בשקט. לכן השיתוף הוא בשתי לחיצות (הראשונה מורידה, השנייה משתפת), ואחרי "פתח" מספיקה אחת.
- דטקטור impeccable רץ במצב degraded (בלי htmlparser2) — ממצאיו הם undercount.
- `clasp create-script` דורס את `appsscript.json` — אחרי create תמיד `git checkout appsscript.json` לפני push.
- `curl -L` נכשל מול Apps Script (411). ההארנס עושה POST → קורא `redirect_url` → GET.
- הקאש של Safari עקשן: אחרי deploy עיצובי, לרענן חזק / לסגור ולפתוח מהמסך הבית.
- **SSH ל-VM:** `ssh -i ~/.ssh/oci-family-agent.key ubuntu@82.70.218.161`
  (המפתח לא בפרויקט). האפליקציה ב-`/opt/family-agent`, רצה כמשתמש `famagent`.
- הבוט כבוי ומנוטרל. להחזרה: `sudo systemctl enable --now family-agent`.
- **`migration/family_agent.db` נמחק ב-2026-12-03** (המשתמש: אין בו צורך). 19 התרופות
  ו-8 ההפניות מהבוט — שמעולם לא היו בסקופ האתר — קיימות עכשיו **רק על ה-VM**
  (`/opt/family-agent/data/family_agent.db`), כל עוד הוא לא נמחק.
- **לפני אימות מקומי:** לסגור את *כל* מופעי `http.server` דרך PowerShell — מופעים
  יתומים מסשנים קודמים מגישים קבצים ישנים.
- **"השינוי ב-CSS לא נתפס" — הסיבה האמיתית:** הקאש של הדפדפן על תגית ה-`<link>`.
  `fetch` מחזיר את הקובץ החדש בזמן שהגיליון שנפרסר ישן. רענון רגיל לא מספיק —
  צריך להחליף את תגית ה-link ב-`href` עם `?bust=<timestamp>` ולחכות ל-`onload`.
- **`clasp` לא ב-PATH של המשתמש.** הוא מותקן בסביבת ה-npm הפרטית של אפליקציית
  Claude; מהטרמינל של המשתמש הפקודה לא נמצאת. להריץ מכלי ה-Bash של הסשן. `clasp
  login` הופעל כך ב-2026-12-12 והמשתמש אישר את הקישור בדפדפן; ההתחברות נשמרת.
- **`gh` מותקן** (`C:\Program Files\GitHub CLI\gh.exe`, מחובר כ-yossi126) אבל לא ב-PATH
  של סשן שנפתח לפני ההתקנה. ב-PowerShell: לטעון את ה-PATH מחדש מ-Machine+User.
- **פריסת Pages שנכשלה ב-"No artifacts named github-pages"** היא תקלה זמנית אצל GitHub.
  לא לשנות קוד: `gh run rerun <run-id> --repo yossi126/family-binder`.
- **תצוגה מקומית עם נתונים בדויים:** עותק של `site/` בתיקיית scratch, עם `config.js` של
  stub (ראה למטה). `.claude/launch.json` נדרס מבחוץ (כנראה OneDrive) — רשומה שמוסיפים
  לו עלולה להיעלם; השרת שכבר רץ ממשיך לעבוד.
- **`git commit` נכשל ב-OneDrive** ("unable to append to .git/logs/HEAD"). עוקפים
  לפקודה בודדת: `git -c windows.appendAtomically=false commit ...` (וגם `push`).
- **מסמכי JSON בלשונית `meta`:** `medications` (`{items[], notes, updated_at}`;
  פריט: `id, name, generic, weekly, times[], amount, purpose, photos[{id,name}]`)
  ו-`timeline_periods`. נשמרים שלמים. `bootstrap` מחזיר אותם תחת `meta`, והלשונית
  "תרופות" מוצגת רק כשהמפתח `meta.medications` קיים.
- **תמונות תרופות** בתיקיית דרייב "תרופות" (`meta.meds_folder_id`, נוצרת בהעלאה
  ראשונה). מזהה תמונה נכנס למסמך רק דרך `medications.photo.upload`.
- **בדיקה מקומית בלי לגעת בנתונים האמיתיים:** עותק של `site/` בתיקיית scratch עם
  `stub.js` שמחליף את `fetch` ל-API בזיכרון, ו-`config.js` שמצביע אליו. `site-local`
  ב-`.claude/launch.json` מגיש את האתר האמיתי, שמחובר לנתונים האמיתיים.
- **הדפדפן המובנה של Claude לא מציג תצוגה מקדימה של הדפסה.** לבדוק ב-Chrome/Edge.
- **iOS יורה `afterprint` עם פתיחת חלון ההדפסה**, לפני פריסת הדף — לא לנקות שם מצב
  שההדפסה תלויה בו. ואתר שנפתח ממסך הבית מתעלם מ-`window.print()` לגמרי.
- ארטיפקט ההצעות (לוח, ציר זמן, תרופות; נתונים בדויים):
  https://claude.ai/artifact/NUuiQpNKRpNFe35Us132gC
