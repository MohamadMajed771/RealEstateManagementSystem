// Reads the holder's name from a Lebanese ID card or passport photo with
// Tesseract.js (free, open source, runs entirely in the browser).
// 1) Passport: the Machine Readable Zone (P<LBNSURNAME<<FIRST<<<), read again
//    on its own strip when the whole-page read misses it.
// 2) Otherwise the labels: Arabic "الاسم" (first name) / "الشهرة" (surname) on the
//    ID card, "First name" / "Name" on the passport, or Surname / Given names.
// The user always reviews and can edit the filled fields.
(function () {
    const input = document.getElementById('idScan');
    if (!input) return;

    const status = document.getElementById('ocrStatus');
    const first = document.getElementById('Input_FirstName');
    const last = document.getElementById('Input_LastName');

    const LONG_SIDE = 1600; // bigger photos made Tesseract skip whole lines

    // Load the picture the right way up (the browser applies the orientation tag).
    async function loadUpright(file) {
        try {
            return await createImageBitmap(file, { imageOrientation: 'from-image' });
        } catch (e) {
            const url = URL.createObjectURL(file);
            try {
                return await new Promise((ok, fail) => {
                    const img = new Image();
                    img.onload = () => ok(img);
                    img.onerror = fail;
                    img.src = url;
                });
            } finally { URL.revokeObjectURL(url); }
        }
    }

    // Prepared copy turned clockwise by `turns` quarter turns. The brightest colour
    // channel is kept: black text stays black while the pink / green / beige security
    // background becomes almost white. `bottom` keeps only that lower part (the MRZ).
    function prepare(src, turns, bottom) {
        const scale = Math.min(LONG_SIDE / Math.max(src.width, src.height), 3);
        const w = Math.round(src.width * scale), h = Math.round(src.height * scale);
        const side = turns % 2 === 1;
        const full = document.createElement('canvas');
        full.width = side ? h : w;
        full.height = side ? w : h;
        let ctx = full.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingQuality = 'high';
        ctx.translate(full.width / 2, full.height / 2);
        ctx.rotate(turns * Math.PI / 2);
        ctx.drawImage(src, -w / 2, -h / 2, w, h);

        let canvas = full;
        if (bottom) {
            canvas = document.createElement('canvas');
            canvas.width = full.width;
            canvas.height = Math.round(full.height * bottom);
            ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(full, 0, full.height - canvas.height, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        }

        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = image.data;
        const hist = new Uint32Array(256);
        for (let i = 0; i < d.length; i += 4) {
            const v = Math.max(d[i], d[i + 1], d[i + 2]);
            d[i] = v;
            hist[v]++;
        }
        // Darkest 1% become black, lightest 1% white.
        const cut = (d.length / 4) * 0.01;
        let lo = 0, hi = 255, acc = 0;
        for (; lo < 254; lo++) { acc += hist[lo]; if (acc > cut) break; }
        for (acc = 0; hi > lo + 1; hi--) { acc += hist[hi]; if (acc > cut) break; }
        const k = 255 / (hi - lo);
        for (let i = 0; i < d.length; i += 4) {
            const v = Math.max(0, Math.min(255, (d[i] - lo) * k));
            d[i] = d[i + 1] = d[i + 2] = v;
        }
        ctx.putImageData(image, 0, 0);
        return canvas;
    }

    function say(text, cls) {
        status.className = 'small mt-2 ' + (cls || 'text-muted');
        status.textContent = text;
    }

    function titleCase(s) {
        return s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, m => m.toUpperCase()).trim();
    }

    function clean(s) {
        return (s || '').replace(/[‎‏\p{M}]/gu, '').replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
    }

    function latinWords(s) {
        return clean(s).split(' ').filter(w => /^[A-Za-z][A-Za-z'-]*$/.test(w));
    }

    function fromMrz(lines) {
        // Stray marks before the line (such as "| ") are dropped; an MRZ line has
        // only A-Z, 0-9 and "<", with several "<" fillers.
        const mrz = lines.map(l => l.toUpperCase().replace(/[«‹]/g, '<').replace(/^[^A-Z0-9<]+/, '').replace(/\s/g, ''))
                         .filter(l => l.length >= 25 && /^[A-Z0-9<]+$/.test(l) && (l.match(/</g) || []).length >= 5);
        for (const line of mrz) {
            // Passport (TD3): P<CCCSURNAME<<GIVEN<NAMES<<<
            let m = line.match(/^P[A-Z<][A-Z<]{3}([A-Z<]+)$/);
            let namePart = m ? m[1] : null;
            // ID card (TD1) 3rd line: SURNAME<<GIVEN<NAMES<<<
            if (!namePart && /^[A-Z]+<<[A-Z<]+$/.test(line)) namePart = line;
            if (!namePart || namePart.indexOf('<<') < 0) continue;
            // The filler "<<<<" is often read as "LLLL" or "KKKK" at the end.
            namePart = namePart.replace(/[<LK]{4,}$/, '');

            const [sur, given] = namePart.split('<<');
            const surname = clean(sur.replace(/</g, ' '));
            const givenNames = clean((given || '').replace(/</g, ' '));
            if (surname.length >= 2 && givenNames.length >= 2)
                return { first: givenNames, last: surname };
        }
        return null;
    }

    // A "<" right after a name is often read as a letter ("HASSANS"). If the page
    // text has the name without its last one or two letters, use that.
    function fixWithText(found, lines) {
        const seen = new Set(lines.filter(l => l.indexOf('<') < 0)   // not the MRZ itself
                                  .flatMap(l => latinWords(l).map(w => w.toUpperCase())));
        const fix = name => name.split(' ').map(w => {
            if (seen.has(w)) return w;
            for (let cut = 1; cut <= 2 && w.length - cut >= 2; cut++)
                if (seen.has(w.slice(0, -cut))) return w.slice(0, -cut);
            return w;
        }).join(' ');
        return { first: fix(found.first), last: fix(found.last) };
    }

    const LABEL_WORDS = /\b(surname|last|family|given|first|fore|names?|nom|prénoms?|prenoms?)\b|ا?ل\s?[اأإ]\s?سم|الشهر[ةه]/giu;
    const HAS_LABEL = /\b(surname|last\s*name|family\s*name|given\s*names?|first\s*names?|forenames?|name|nom|prénoms?|prenoms?)\b|ا?ل\s?[اأإ]\s?سم|الشهر[ةه]/iu;
    const ENGLISH_LABEL = /\b(surname|last\s*name|family\s*name|given\s*names?|first\s*names?|forenames?|name)\b/i;

    function fromLabels(lines) {
        const result = {};
        lines = lines.map(l => l.replace(/[‎‏\p{M}]/gu, ''));
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Father's / mother's name lines on Lebanese documents are not the holder's name.
            if (/father|mother|اسم\s*ال[اأ]ب|اسم\s*ال[اأ]م/i.test(line)) continue;

            let key = null;
            if (/given\s*names?|first\s*names?|forenames?|prénoms?|prenoms?|ا?ل\s?[اأإ]\s?سم/iu.test(line)) key = 'first';
            else if (/surname|last\s*name|family\s*name|\bnom\b|الشهر[ةه]/iu.test(line)) key = 'last';
            else if (/^\W*name\b/i.test(line)) key = 'name'; // Lebanese passport: "Name / الشهرة" is the surname
            if (!key || result[key]) continue;

            // On a line with an English label the value is in Latin letters (the Arabic
            // there is the label again); with only an Arabic label take what follows it.
            const rest = line.replace(LABEL_WORDS, ' ');
            let value = ENGLISH_LABEL.test(line) ? latinWords(rest).join(' ') : clean(rest);
            if (value.replace(/\s/g, '').length < 2 && i + 1 < lines.length && !HAS_LABEL.test(lines[i + 1])) {
                const next = lines[i + 1];
                const latin = latinWords(next).join(' ');
                value = latin.length >= 2 ? latin : clean(next);
            }
            if (value.replace(/\s/g, '').length >= 2) result[key] = value;
        }
        if (result.name && !result.last) {
            if (result.first) result.last = result.name;
            else {
                const parts = result.name.split(' ');
                if (parts.length >= 2) { result.first = parts.slice(0, -1).join(' '); result.last = parts[parts.length - 1]; }
            }
        }
        return (result.first || result.last) ? { first: result.first || '', last: result.last || '' } : null;
    }

    let mainWorker = null, mrzWorker = null;
    function getMainWorker() {
        if (!mainWorker) mainWorker = Tesseract.createWorker('ara+eng').then(async w => {
            // Find the text blocks on the page (Tesseract.js otherwise treats the
            // whole picture as one block, which loses lines on ID cards).
            await w.setParameters({ tessedit_pageseg_mode: '3' });
            return w;
        });
        return mainWorker;
    }
    function getMrzWorker() {
        if (!mrzWorker) mrzWorker = Tesseract.createWorker('eng').then(async w => {
            await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<', tessedit_pageseg_mode: '6' });
            return w;
        });
        return mrzWorker;
    }

    function linesOf(data) {
        // Rebuild each line from the words Tesseract is fairly sure about: specks in the
        // background otherwise turn into junk words like "Se CHAALAN".
        const sure = (data.lines || [])
            .map(l => (l.words || []).filter(w => w.confidence >= 50).map(w => w.text).join(' ').trim())
            .filter(l => l.length);
        return sure.length ? sure : (data.text || '').split(/\r?\n/).filter(l => l.trim());
    }

    async function readName(file) {
        const worker = await getMainWorker();
        const src = await loadUpright(file);
        try {
            const attempts = [];
            async function attempt(turns) {
                const { data } = await worker.recognize(prepare(src, turns));
                const a = { turns, data, lines: linesOf(data), confidence: data.confidence };
                attempts.push(a);
                return a;
            }
            let best = await attempt(0);
            if (best.confidence < 70) {
                // Read badly: the photo may be sideways without an orientation tag.
                say('Reading the document… trying it turned');
                for (const turns of [3, 1]) {
                    const next = await attempt(turns);
                    if (next.confidence > best.confidence) best = next;
                    if (next.confidence >= 70) break;
                }
            }
            const allLines = attempts.flatMap(a => (a.data.text || '').split(/\r?\n/));

            let found = fromMrz(allLines);
            if (!found) {
                // ID card: the labels give both names.
                attempts.sort((a, b) => b.confidence - a.confidence);
                let labels = null;
                for (const a of attempts) {
                    labels = fromLabels(a.lines);
                    if (labels && labels.first && labels.last) break;
                }
                if (labels && labels.first && labels.last) return { first: titleCase(labels.first), last: titleCase(labels.last) };

                // Probably a passport whose MRZ was not read cleanly: read just the bottom strip.
                say('Reading the passport code…');
                const { data } = await (await getMrzWorker()).recognize(prepare(src, best.turns, 0.4));
                found = fromMrz((data.text || '').split(/\r?\n/));
                if (!found) return labels && { first: titleCase(labels.first), last: titleCase(labels.last) };
            }
            found = fixWithText(found, allLines);
            return { first: titleCase(found.first), last: titleCase(found.last) };
        } finally {
            if (src.close) src.close();
        }
    }

    input.addEventListener('change', async function () {
        const file = input.files && input.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) { say('Please choose an image file.', 'text-danger'); return; }
        if (typeof Tesseract === 'undefined') { say('The text reader could not load. Please type your name.', 'text-danger'); return; }

        say('Reading the document… this can take a few seconds.');
        try {
            const found = await readName(file);
            if (!found || (!found.first && !found.last)) {
                say('We could not read a name from this picture. Please type it below, or try a sharper, well-lit photo taken straight on.', 'text-warning');
                return;
            }
            if (found.first) first.value = found.first;
            if (found.last) last.value = found.last;
            [first, last].forEach(el => { el.classList.add('border-success'); el.dispatchEvent(new Event('change')); });
            say('Name filled in from your document. Please check it and correct it if needed.', 'text-success');
        } catch (e) {
            say('Reading failed. Please type your name below.', 'text-danger');
        } finally {
            input.value = ''; // drop the reference to the picture
        }
    });
})();
