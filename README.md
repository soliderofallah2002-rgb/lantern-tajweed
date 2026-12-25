# As-Suffa Tajweed

A website where students learn 26 tajweed rules, recite examples from the Qur'an, and send recordings to their teacher, who passes them or sends them back with ready-made feedback.

Until it is connected to Firebase it runs as a demo: open `index.html` and choose the student or teacher view.

**To put it online, follow SETUP.md.**

| File | What it is |
|---|---|
| `firebase-config.js` | Your Firebase project's details. The only file you need to edit. |
| `firestore.rules` | The security rules. Paste these into Firebase. |
| `lessons.js` | The lessons and examples from the Tajweed Practice booklet. |
| `responses.js` | The original ready-made responses. Teachers change them inside the site. |
| `verse.js` | The verse and its meaning on the banner. |
| `timings.js` | Al-Husary's sound wave for each example, with where each word and held sound falls. |
| `compare.js` | Lines up a student's recording with al-Husary's. Runs on the student's own device. |
| `img/` | The As-Suffa Tajweed logo and icons (the earlier Lantern Academy logo is kept as logo.png and emblem.png). |
| `audio/` | Al-Husary reciting each example, one file per lesson. |
| `app.js`, `audio.js`, `db.js`, `style.css`, `index.html` | The site itself. |
| `fonts/mushaf/` | The examples in the 15-line mushaf's lettering, one file per lesson. |
| `vendor/`, `fonts/` | Firebase and LAME (sound) libraries, and typefaces. |
