// OCR helper for case documents (spec §24). When the user picks a JPG/PNG,
// Tesseract.js reads the text in the browser; the readable lines are put in a
// box the user checks and corrects before uploading. Nothing is sent to an
// external AI service.
//
// Lebanese documents are photographed with a phone, so the picture is prepared
// first (tested on real Lebanese ID cards and passports):
// - turned upright (phones store the picture sideways plus an "orientation" tag),
// - resized to about 1600 px (bigger photos made Tesseract skip whole lines),
// - the brightest colour channel is kept: black text stays black while the pink,
//   green and beige security backgrounds become almost white,
// - contrast stretched.
// If the picture still reads badly it is tried turned left and right, and lines
// Tesseract is unsure about are dropped instead of shown as gibberish.
(function () {
    "use strict";
    if (typeof Tesseract === "undefined") return;

    const LANGS = "ara+eng";     // Lebanese documents: Arabic, often with English
    const LONG_SIDE = 1600;
    const MIN_CONFIDENCE = 55;   // per line, 0-100

    // Load the picture the right way up (the browser applies the orientation tag).
    async function loadUpright(file) {
        try {
            return await createImageBitmap(file, { imageOrientation: "from-image" });
        } catch (e) {
            const url = URL.createObjectURL(file);
            try {
                return await new Promise(function (ok, fail) {
                    const img = new Image();
                    img.onload = function () { ok(img); };
                    img.onerror = fail;
                    img.src = url;
                });
            } finally { URL.revokeObjectURL(url); }
        }
    }

    // Prepared copy of the picture, turned clockwise by `turns` quarter turns.
    function prepare(src, turns) {
        const scale = Math.min(LONG_SIDE / Math.max(src.width, src.height), 3);
        const w = Math.round(src.width * scale), h = Math.round(src.height * scale);
        const side = turns % 2 === 1;
        const canvas = document.createElement("canvas");
        canvas.width = side ? h : w;
        canvas.height = side ? w : h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.imageSmoothingQuality = "high";
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(turns * Math.PI / 2);
        ctx.drawImage(src, -w / 2, -h / 2, w, h);

        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = image.data;
        const hist = new Uint32Array(256);
        for (let i = 0; i < d.length; i += 4) {
            const v = Math.max(d[i], d[i + 1], d[i + 2]); // brightest channel
            d[i] = v;
            hist[v]++;
        }
        // Stretch so the darkest 1% become black and the lightest 1% white.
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

    // Keep the lines Tesseract is confident about and that are mostly letters/digits.
    function goodLines(data) {
        return (data.lines || [])
            .filter(function (l) { return l.confidence >= MIN_CONFIDENCE; })
            .map(function (l) { return l.text.replace(/[‎‏]/g, "").replace(/\s+/g, " ").trim(); })
            .filter(function (t) {
                const solid = (t.match(/[\p{L}\p{N}]/gu) || []).length;
                if (solid < 2 || solid / t.length < 0.5) return false;
                // Specks read as letters come out as lone characters ("ا ا ل ا"): drop
                // lines where most words are a single letter.
                const words = t.split(" ").filter(function (w) { return /\p{L}/u.test(w); });
                const single = words.filter(function (w) { return w.replace(/[^\p{L}]/gu, "").length === 1; });
                return words.length === 0 || single.length * 2 <= words.length;
            });
    }

    let workerPromise = null; // one worker, created on first use
    function getWorker() {
        if (!workerPromise) workerPromise = Tesseract.createWorker(LANGS).then(async function (w) {
            // Find the text blocks on the page (Tesseract.js otherwise treats the
            // whole picture as one block, which loses lines on ID cards).
            await w.setParameters({ tessedit_pageseg_mode: "3" });
            return w;
        });
        return workerPromise;
    }

    async function read(file, progress) {
        const worker = await getWorker();
        const src = await loadUpright(file);
        async function attempt(turns) {
            const { data } = await worker.recognize(prepare(src, turns));
            const lines = goodLines(data);
            return { lines: lines, confidence: data.confidence, score: lines.join("").length };
        }
        let best = await attempt(0);
        // Read badly: the picture may be sideways without an orientation tag.
        if (best.confidence < 70) {
            progress("Trying the picture turned…");
            for (const turns of [3, 1]) {
                const next = await attempt(turns);
                if (next.score > best.score) best = next;
                if (next.confidence >= 70) break;
            }
        }
        if (src.close) src.close();
        return best.lines;
    }

    document.querySelectorAll(".doc-upload-form").forEach(function (form) {
        const input = form.querySelector(".doc-file");
        const box = form.querySelector(".doc-ocr");
        const status = form.querySelector(".doc-ocr-status");
        const text = form.querySelector(".doc-ocr-text");
        const check = form.querySelector(".doc-ocr-check");
        const submit = form.querySelector("button[type=submit]");
        if (!input || !box) return;
        text.dir = "auto"; // Arabic lines read right to left

        // The details are only saved once the user ticks "I checked these details".
        function needCheck() { if (check) check.required = text.value.trim() !== ""; }
        text.addEventListener("input", needCheck);

        let run = 0; // only the latest file choice may fill the box
        input.addEventListener("change", async function () {
            const mine = ++run;
            const file = input.files && input.files[0];
            text.value = "";
            if (check) check.checked = false;
            needCheck();
            submit.disabled = false;
            if (!file || !/^image\/(png|jpe?g)$/i.test(file.type)) {
                box.classList.add("d-none");
                return;
            }
            box.classList.remove("d-none");
            status.textContent = "Reading the text in the image… (this stays on your computer)";
            submit.disabled = true;
            try {
                const lines = await read(file, function (msg) { if (mine === run) status.textContent = msg; });
                if (mine !== run) return; // another file was picked meanwhile
                text.value = lines.slice(0, 25).join("\n").slice(0, 2000);
                needCheck();
                status.textContent = text.value
                    ? "Text found. Check every line, correct mistakes, then tick the box below."
                    : "No clear text was found. Try a sharper, well-lit photo taken straight on, or type the key details yourself.";
            } catch (e) {
                if (mine !== run) return;
                status.textContent = "The text could not be read. You can still upload the file.";
            } finally {
                if (mine === run) submit.disabled = false;
            }
        });
    });
})();
